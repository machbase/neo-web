import { ArrayValueError } from '@/utils/arrayValue';
import {
    alignedSql,
    baseSourceKey,
    bucketRowsSql,
    clockSql,
    columnNames,
    describeSource,
    differenceSql,
    listTimeTables,
    nsToMs,
    readAligned,
    readBucketRows,
    readDifferences,
    readSourceStats,
    sourceKey,
    type AlignQuery,
    type SourceSql,
} from './studio';
import * as catalog from './catalog';

const mockRequest = jest.fn();
jest.mock('../core', () => ({ __esModule: true, default: (aConfig: unknown) => mockRequest(aConfig) }));

const sqlOf = ({ url, data }: any): string => data?.q ?? decodeURIComponent(url.split('?q=')[1]);
const table = (columns: string[], types: string[], ...rows: unknown[][]) => ({ success: true, data: { columns, types, rows } });
const rows = (...aRows: unknown[][]) => ({ success: true, data: { rows: aRows } });
const objRows = (columns: string[], types: string[], ...aRows: Record<string, unknown>[]) => ({
    success: true,
    data: { columns, types, rows: aRows },
});
const refused = (reason: string) => ({ status: 500, data: { success: false, reason } });
let sSent: { sql: string; config: any }[];

const answers = (...aAnswers: [string | RegExp, unknown][]) =>
    mockRequest.mockImplementation(async (aConfig) => {
        const sSql = sqlOf(aConfig);
        sSent.push({ sql: sSql, config: aConfig });
        return aAnswers.find(([aPart]) => (typeof aPart === 'string' ? sSql.includes(aPart) : aPart.test(sSql)))?.[1] ?? refused(`not expected: ${sSql}`);
    });

beforeEach(() => {
    mockRequest.mockReset();
    sSent = [];
});

const TEN = Date.UTC(2026, 0, 15, 10);
const ELEVEN = TEN + 3_600_000;
const csv = { stage: 'SYS.PLC', path: 'a.csv' };

describe('source identity', () => {
    it('distinguishes different value columns of the same tag, table or file while sharing baseSourceKey', () => {
        const sTag1 = { database: 'MACHBASEDB', user: 'SYS', table: 'T', tag: 'm1', value: 'TEMP' };
        const sTag2 = { database: 'MACHBASEDB', user: 'SYS', table: 'T', tag: 'm1', value: 'VIB' };
        expect(baseSourceKey(sTag1)).toBe(baseSourceKey(sTag2));
        expect(sourceKey(sTag1)).not.toBe(sourceKey(sTag2));

        const sTbl1 = { database: 'MACHBASEDB', user: 'SYS', table: 'EVENTS', value: 'TEMP' };
        const sTbl2 = { database: 'MACHBASEDB', user: 'SYS', table: 'EVENTS', value: 'PRESSURE' };
        expect(baseSourceKey(sTbl1)).toBe(baseSourceKey(sTbl2));
        expect(sourceKey(sTbl1)).not.toBe(sourceKey(sTbl2));
        expect(baseSourceKey(sTbl1)).not.toBe(baseSourceKey(sTag1));

        const sFile1 = { ...csv, value: 'a' };
        const sFile2 = { ...csv, value: 'b' };
        expect(baseSourceKey(sFile1)).toBe(baseSourceKey(sFile2));
        expect(sourceKey(sFile1)).not.toBe(sourceKey(sFile2));
    });
});

describe('a file', () => {
    it('is read over POST with rowsArray + ns.str + preserveArrayNumbers, and reads unzoned times in the given zone', async () => {
        answers(
            [/^SELECT \* .*all_varchar/, table(['n', 'ts', 'val'], ['string', 'string', 'string'], ['1', '2026-01-15 10:00:00', '1.5'])],
            [/^SELECT \* /, table(['n', 'ts', 'val'], ['int64', 'datetime', 'double'], [1, `${TEN}000000`, '1.5'])],
            ['COUNT(*)', rows([20, '2026-01-15 10:00:00', '2026-01-15 11:00:00'])],
        );
        const sInfo = await describeSource(csv, 'Asia/Seoul');
        expect(sInfo).toMatchObject({ values: ['val', 'n'], times: ['ts'], value: 'val', time: 'ts', rows: 20, zone: 'Asia/Seoul' });
        expect(sInfo.range).toEqual([TEN - 9 * 3_600_000, ELEVEN - 9 * 3_600_000]);
        expect(sInfo.sql.t).toBe("((ts AT TIME ZONE 'UTC') AT TIME ZONE '+09:00')");
        expect(sInfo.unit).toBeUndefined();
        expect(sInfo.sql.from).toBe(`READ('@SYS.PLC/a.csv', 'null_values=""')`);
        // Verify precision POST config on studio query
        const sHeadCall = sSent.find(({ sql }) => sql.startsWith('SELECT * FROM READ') && !sql.includes('all_varchar'));
        expect(sHeadCall?.config).toMatchObject({
            method: 'POST',
            url: '/api/query',
            preserveArrayNumbers: true,
            data: { rowsArray: true, timeformat: 'ns.str' },
        });
    });

    it('says no zone when its times name one, and takes the columns asked for', async () => {
        answers(
            [/^SELECT \* .*all_varchar/, table(['ts', 'a', 'b'], ['string', 'string', 'string'], ['2026-01-15T10:00:00Z', '1', '2'])],
            [/^SELECT \* /, table(['ts', 'a', 'b'], ['datetime', 'double', 'double'], [`${TEN}000000`, '1', '2'])],
            ['COUNT(*)', rows([2, `${TEN}000000`, `${ELEVEN}000000`])],
        );
        const sInfo = await describeSource({ ...csv, value: 'b' }, 'Asia/Seoul');
        expect(sInfo).toMatchObject({ value: 'b', zone: undefined, range: [TEN, ELEVEN], sql: { t: 'ts', v: 'b' } });
        await expect(describeSource({ ...csv, value: 'gone' }, 'Asia/Seoul')).rejects.toMatchObject({ issue: 'number-missing', column: 'gone' });
        await expect(describeSource({ ...csv, time: 'gone' }, 'Asia/Seoul')).rejects.toMatchObject({ issue: 'time-missing', column: 'gone' });
    });

    it('has no period when it has no value', async () => {
        answers([/^SELECT \* /, table(['ts', 'v'], ['datetime', 'double'])], ['COUNT(*)', rows([0, null, null])]);
        expect((await describeSource({ stage: 'SYS.PLC', path: 'a.parquet' }, 'UTC')).range).toBeUndefined();
    });

    it('preserves sub-millisecond lower bounds for unzoned CSV times via BigInt', async () => {
        answers(
            [/^SELECT \* .*all_varchar/, table(['ts', 'val'], ['string', 'string'], ['2026-01-15 10:00:00.000999999', '1.5'])],
            [/^SELECT \* /, table(['ts', 'val'], ['datetime', 'double'], [`${TEN}000999999`, '1.5'])],
            ['COUNT(*)', rows([1, '2026-01-15 10:00:00.000999999', '2026-01-15 10:00:00.000999999'])],
        );
        const sInfo = await describeSource(csv, 'Asia/Seoul');
        expect(sInfo.range).toEqual([TEN - 9 * 3_600_000, TEN - 9 * 3_600_000 + 1]);
    });

    it('preserves HTTP 500 JSON string error reason and converts truncated JSON parse errors to StatementError', async () => {
        answers([/^SELECT \* /, { status: 500, data: JSON.stringify({ success: false, reason: 'cannot access local file' }) }]);
        await expect(describeSource({ stage: 'SYS.PLC', path: 'a.parquet' }, 'UTC')).rejects.toThrow('cannot access local file');

        mockRequest.mockRejectedValueOnce(new ArrayValueError('invalid-response', 'Unexpected end of JSON input'));
        await expect(describeSource({ stage: 'SYS.PLC', path: 'a.parquet' }, 'UTC')).rejects.toThrow('Unexpected end of JSON input');
    });

    it.each([
        [table(['v'], ['double'], [1]), 'This source has no time column to compare by.'],
        [table(['ts', 'v'], ['datetime', 'string'], [`${TEN}000000`, 'x']), 'This source has no number column.'],
        [refused('cannot access local file'), 'cannot access local file'],
    ])('says why it cannot be compared', async (aHead, aReason) => {
        answers([/^SELECT \* /, aHead]);
        await expect(describeSource({ stage: 'SYS.PLC', path: 'a.parquet' }, 'UTC')).rejects.toThrow(aReason);
    });
});

describe('a general time-ordered table', () => {
    it('describes a LOG or TRANSACTION table with its time and numeric columns', async () => {
        const sListSpy = jest.spyOn(catalog, 'listCatalogTables').mockResolvedValue([
            { database: 'MACHBASEDB', databaseId: '1', user: 'SYS', name: 'ALARMS', id: '22', kind: 'LOG', readable: true },
        ]);
        const sSchemaSpy = jest.spyOn(catalog, 'readSchema').mockResolvedValue({
            columns: [
                { name: 'EVENT_AT', type: 'DATETIME', flag: 0, role: '', numeric: false, meta: false },
                { name: 'TEMP', type: 'DOUBLE', flag: 0, role: '', numeric: true, meta: false },
                { name: 'PRESSURE', type: 'DOUBLE', flag: 0, role: '', numeric: true, meta: false },
            ],
            indexes: [],
            axis: { column: '_ARRIVAL_TIME', kind: 'time' },
            listed: [],
        });
        answers([
            'COUNT(*)',
            objRows(['ROW_COUNT', 'FIRST_AT', 'LAST_AT'], ['int64', 'datetime', 'datetime'], {
                ROW_COUNT: '15',
                FIRST_AT: `${TEN}000000`,
                LAST_AT: `${ELEVEN}000000`,
            }),
        ]);
        const sInfo = await describeSource({ database: 'MACHBASEDB', user: 'SYS', table: 'ALARMS', time: 'EVENT_AT', value: 'PRESSURE' }, 'UTC');
        expect(sInfo).toMatchObject({
            times: ['_ARRIVAL_TIME', 'EVENT_AT'],
            values: ['TEMP', 'PRESSURE'],
            time: 'EVENT_AT',
            value: 'PRESSURE',
            tableKind: 'LOG',
            rows: 15,
            range: [TEN, ELEVEN],
            sql: { from: 'MACHBASEDB.SYS.ALARMS', where: '', t: 'EVENT_AT', v: 'PRESSURE' },
        });
        sListSpy.mockRestore();
        sSchemaSpy.mockRestore();
    });

    it('rejects a TAG table opened as a general table without a tag name, and supports DECIMAL columns', async () => {
        const sListSpy = jest.spyOn(catalog, 'listCatalogTables').mockResolvedValue([
            { database: 'MACHBASEDB', databaseId: '1', user: 'SYS', name: 'REBUILT_TAG', id: '23', kind: 'TAG', readable: true },
            { database: 'MACHBASEDB', databaseId: '1', user: 'SYS', name: 'DEC_TABLE', id: '24', kind: 'TRANSACTION', readable: true },
        ]);
        const sSchemaSpy = jest.spyOn(catalog, 'readSchema').mockResolvedValue({
            columns: [
                { name: 'EVENT_AT', type: 'DATETIME', flag: 0, role: '', numeric: false, meta: false },
                { name: 'AMOUNT', type: 'DECIMAL(18,4)', flag: 0, role: '', numeric: false, meta: false },
            ],
            indexes: [],
            listed: [],
        });
        await expect(describeSource({ database: 'MACHBASEDB', user: 'SYS', table: 'REBUILT_TAG', time: 'TIME', value: 'V' }, 'UTC')).rejects.toMatchObject({
            issue: 'tag-missing',
        });
        answers([
            'COUNT(*)',
            objRows(['ROW_COUNT', 'FIRST_AT', 'LAST_AT'], ['int64', 'datetime', 'datetime'], {
                ROW_COUNT: '5',
                FIRST_AT: `${TEN}000000`,
                LAST_AT: `${ELEVEN}000000`,
            }),
        ]);
        const sDec = await describeSource({ database: 'MACHBASEDB', user: 'SYS', table: 'DEC_TABLE' }, 'UTC');
        expect(sDec).toMatchObject({ time: 'EVENT_AT', value: 'AMOUNT', values: ['AMOUNT'] });
        sListSpy.mockRestore();
        sSchemaSpy.mockRestore();
    });

    it('lists readable non-TAG tables that have both time and numeric columns including DECIMAL and excludes KV', async () => {
        const sListSpy = jest.spyOn(catalog, 'listCatalogTables').mockResolvedValue([
            { database: 'MACHBASEDB', databaseId: '1', user: 'SYS', name: 'TAG1', id: '1', kind: 'TAG', readable: true },
            { database: 'MACHBASEDB', databaseId: '1', user: 'SYS', name: 'LOG1', id: '2', kind: 'LOG', readable: true },
            { database: 'MACHBASEDB', databaseId: '1', user: 'SYS', name: 'VIEW1', id: '3', kind: 'VIEW', readable: true },
            { database: 'MACHBASEDB', databaseId: '1', user: 'SYS', name: 'LOOKUP1', id: '4', kind: 'LOOKUP', readable: true },
            { database: 'MACHBASEDB', databaseId: '1', user: 'SYS', name: 'DENIED1', id: '5', kind: 'LOG', readable: false },
            { database: 'MACHBASEDB', databaseId: '1', user: 'SYS', name: 'DEC1', id: '6', kind: 'TRANSACTION', readable: true },
            { database: 'MACHBASEDB', databaseId: '1', user: 'SYS', name: 'KV1', id: '7', kind: 'KV', readable: true },
        ]);
        answers([
            'M$SYS_COLUMNS',
            rows(
                ['1', '2', 'VAL', '20', '0'],
                ['1', '3', 'TS', '6', '0'],
                ['1', '3', 'METRIC', '20', '0'],
                ['1', '4', 'CODE', '5', '0'],
                ['1', '4', 'LIMIT_V', '20', '0'],
                ['1', '5', 'VAL', '20', '0'],
                ['1', '6', 'TS', '6', '0'],
                ['1', '6', 'PRICE', '132', '0'],
                ['1', '7', 'TS', '6', '0'],
                ['1', '7', 'VAL', '20', '0'],
            ),
        ]);
        const sTables = await listTimeTables();
        expect(sTables.map(({ table: aTable, times, values }) => [aTable.name, times, values])).toEqual([
            ['LOG1', ['_ARRIVAL_TIME'], ['VAL']],
            ['VIEW1', ['TS'], ['METRIC']],
            ['DEC1', ['TS'], ['PRICE']],
        ]);
        sListSpy.mockRestore();
    });
});

describe('a clock without a zone', () => {
    it('is read with one offset where there is one', () => {
        expect(clockSql('ts', 'Asia/Seoul', [TEN, ELEVEN])).toBe("(ts AT TIME ZONE '+09:00')");
        expect(clockSql('ts', 'America/St_Johns', [TEN, ELEVEN])).toBe("(ts AT TIME ZONE '-03:30')");
    });

    it('changes the offset where summer time starts and ends', () => {
        const sYear = clockSql('ts', 'America/New_York', [Date.UTC(2026, 0, 1), Date.UTC(2026, 11, 31)]);
        expect(sYear).toMatch(
            /^\(CASE WHEN ts < TIMESTAMP WITHOUT TIME ZONE '2026-03-08 0[23]:00:00' THEN ts AT TIME ZONE '-05:00' WHEN ts < TIMESTAMP WITHOUT TIME ZONE '2026-11-01 0[12]:00:00' THEN ts AT TIME ZONE '-04:00' ELSE ts AT TIME ZONE '-05:00' END\)$/,
        );
    });
});

const source = (aTable: string): SourceSql => ({ from: aTable, where: `NAME = 'a'`, t: 'TIME', v: 'VALUE' });
const query = (aOver: Partial<AlignQuery> = {}): AlignQuery => ({
    sources: [
        { name: 'a-1', sql: source('T1') },
        { name: 'a 1', sql: source('T2') },
    ],
    range: [TEN, ELEVEN],
    step: 60_000,
    origin: 0,
    keepsBase: false,
    ...aOver,
});

it('names columns apart, whatever the sources are called', () => {
    expect(columnNames(['a-1', 'a 1', 'time', '온도', '--', 'x', 'x_MIN', 'x_DIFF'])).toEqual(['a_1', 'a_1_2', 'time_2', '온도', 'source', 'x', 'x_MIN_2', 'x_DIFF_2']);
});

it('builds JOIN, LEFT OUTER JOIN, UNION ALL (all), and baseline diff SQL', () => {
    const sSql = alignedSql(query());
    expect(sSql.match(/DATE_BIN\('second', 60, TIME, 0\) AS T, AVG\(VALUE\) AS V, MIN\(VALUE\) AS LO, MAX\(VALUE\) AS HI, COUNT\(VALUE\) AS C/g)).toHaveLength(2);
    expect(sSql.match(/VALUE IS NOT NULL/g)).toHaveLength(2);
    expect(sSql).toContain('B.V - A.V AS a_1_2_DIFF');
    expect(sSql).toMatch(/\) A\nJOIN \(/);

    expect(alignedSql(query({ keepsBase: true }))).toMatch(/\) A\nLEFT OUTER JOIN \(/);

    const sAll = alignedSql(query({ missing: 'all', diff: { base: 0, targets: [1], metric: 'max' } }));
    expect(sAll).toContain('UNION ALL');
    expect(sAll).toContain('GROUP BY T');
    expect(sAll).toContain('MAX(CASE WHEN SRC = 1 THEN HI END) - MAX(CASE WHEN SRC = 0 THEN HI END) AS a_1_2_DIFF');

    expect(alignedSql(query({ sources: query().sources.slice(0, 1) }))).not.toMatch(/JOIN|UNION ALL|_DIFF/);
    expect(alignedSql(query({ diff: null }))).not.toContain('_DIFF');
    expect(alignedSql(query({ step: 100, origin: TEN }))).toContain(`DATE_BIN('msec', 100, TIME, ${TEN}000000)`);

    const sAvgDiff = differenceSql(query());
    expect(sAvgDiff).toContain('AVG(VALUE) AS V');
    expect(sAvgDiff).toContain('B.V - A.V AS a_1_2_DIFF');
    expect(sAvgDiff).not.toContain('LEFT OUTER JOIN');
    expect(sAvgDiff).not.toMatch(/\b(MIN|MAX|COUNT)\(/);
    const sMaxDiff = differenceSql(query({ diff: { base: 1, targets: [0], metric: 'max' } }));
    expect(sMaxDiff).toContain('MAX(VALUE) AS V');
    expect(sMaxDiff).toContain('B.V - A.V AS a_1_DIFF');
    expect(sMaxDiff).not.toMatch(/\b(AVG|MIN|COUNT)\(/);
    expect(sMaxDiff).toContain('FROM T2');

    // Multi-source baseline diff emits one _DIFF column per target and LEFT OUTER JOIN fine SQL
    const sThree = query({
        sources: [
            { name: 'm1', sql: source('T1') },
            { name: 'm2', sql: source('T2') },
            { name: 'm3', sql: source('T3') },
        ],
        missing: 'all',
        diff: { base: 0, targets: [1, 2], metric: 'max' },
    });
    const sBaseAligned = alignedSql(sThree);
    expect(sBaseAligned).toContain('MAX(CASE WHEN SRC = 1 THEN HI END) - MAX(CASE WHEN SRC = 0 THEN HI END) AS m2_DIFF');
    expect(sBaseAligned).toContain('MAX(CASE WHEN SRC = 2 THEN HI END) - MAX(CASE WHEN SRC = 0 THEN HI END) AS m3_DIFF');
    const sBaseFine = differenceSql(sThree);
    expect(sBaseFine).toContain('B.V - A.V AS m2_DIFF');
    expect(sBaseFine).toContain('C.V - A.V AS m3_DIFF');
    expect(sBaseFine).toContain('LEFT OUTER JOIN');
    expect(sBaseFine).toContain('WHERE B.V IS NOT NULL OR C.V IS NOT NULL');

    expect(sSql.match(new RegExp(`TIME >= FROM_TIMESTAMP\\(${TEN}000000\\) AND TIME < FROM_TIMESTAMP\\(${ELEVEN}000000\\)`, 'g'))).toHaveLength(2);
    const [sFirst, ...sRest] = query().sources;
    expect(alignedSql(query({ sources: [{ ...sFirst, range: [TEN + 60_000, ELEVEN] }, ...sRest] }))).toContain(`TIME >= FROM_TIMESTAMP(${TEN + 60_000}000000)`);
});

it('reads rowsArray=true object rows losslessly in column order, preserving tiny floats, big ints and counts', async () => {
    answers([
        'a_1_2_DIFF',
        objRows(
            ['TIME', 'a_1', 'a_1_MIN', 'a_1_MAX', 'a_1_COUNT', 'a_1_2', 'a_1_2_MIN', 'a_1_2_MAX', 'a_1_2_COUNT', 'a_1_2_DIFF'],
            ['datetime', 'double', 'double', 'double', 'int64', 'int64', 'int64', 'int64', 'int64', 'double'],
            {
                // Deliberately scrambled key order — must map by data.columns
                a_1_2_DIFF: '-1',
                a_1_2_COUNT: '2',
                a_1_2_MAX: '9007199254740993',
                a_1_2_MIN: '9007199254740992',
                a_1_2: '9007199254740992.5',
                a_1_COUNT: '10',
                a_1_MAX: '4e-7',
                a_1_MIN: '4e-7',
                a_1: '4e-7',
                TIME: `${TEN}000000`,
            },
            {
                TIME: `${TEN + 60_000}000000`,
                a_1: '2',
                a_1_MIN: '1',
                a_1_MAX: '3',
                a_1_COUNT: '5',
                a_1_2: null,
                a_1_2_MIN: null,
                a_1_2_MAX: null,
                a_1_2_COUNT: null,
                a_1_2_DIFF: null,
            },
        ),
    ]);
    const sAligned = await readAligned(query({ missing: 'all' }));
    expect(sAligned.rows).toEqual([
        {
            at: TEN,
            values: [
                { average: 4e-7, min: 4e-7, max: 4e-7, count: 10, rawAverage: '0.0000004', rawMin: '0.0000004', rawMax: '0.0000004' },
                {
                    average: 9007199254740992,
                    min: 9007199254740992,
                    max: Number('9007199254740993'),
                    count: 2,
                    rawAverage: '9007199254740992.5',
                    rawMin: '9007199254740992',
                    rawMax: '9007199254740993',
                },
            ],
        },
        {
            at: TEN + 60_000,
            values: [{ average: 2, min: 1, max: 3, count: 5, rawAverage: '2', rawMin: '1', rawMax: '3' }, undefined],
        },
    ]);
});

it('rejects duplicate columns, unexpected column counts, mismatched keys, and mixed row formats, and honors AbortSignal', async () => {
    answers(['a_1_2_DIFF', { success: true, data: { columns: ['TIME', 'TIME'], rows: [{ TIME: '1' }] } }]);
    await expect(readAligned(query())).rejects.toThrow('Duplicate column names');

    answers([
        'a_1_2_DIFF',
        objRows(
            ['TIME', 'a_1', 'a_1_MIN', 'a_1_MAX', 'a_1_2', 'a_1_2_MIN', 'a_1_2_MAX', 'a_1_2_COUNT', 'a_1_2_DIFF'],
            ['datetime', 'double', 'double', 'double', 'double', 'double', 'double', 'int64', 'double'],
            { TIME: `${TEN}000000`, a_1: '11', a_1_MIN: '10', a_1_MAX: '12', a_1_2: '20', a_1_2_MIN: '19', a_1_2_MAX: '21', a_1_2_COUNT: '6', a_1_2_DIFF: '-9' },
        ),
    ]);
    await expect(readAligned(query())).rejects.toThrow('Unexpected column count');

    answers(['a_1_2_DIFF', { success: true, data: { columns: ['TIME', 'a_1'], rows: [[`${TEN}000000`, '1'], { TIME: '2', a_1: '2' }] } }]);
    await expect(readAligned(query())).rejects.toThrow('Mixed row formats');

    const sController = new AbortController();
    sController.abort();
    await expect(readAligned(query(), sController.signal)).rejects.toMatchObject({ name: 'AbortError' });
});

it('reads stats over exact half-open [from, to) bounds without DATE_BIN and preserves raw text', async () => {
    answers([
        'AVG(VALUE)',
        objRows(
            ['ROW_COUNT', 'AVG_VALUE', 'MIN_VALUE', 'MAX_VALUE', 'FIRST_AT', 'LAST_AT'],
            ['int64', 'double', 'double', 'double', 'datetime', 'datetime'],
            {
                ROW_COUNT: '3',
                AVG_VALUE: '4e-7',
                MIN_VALUE: '4e-7',
                MAX_VALUE: '4e-7',
                FIRST_AT: `${TEN}000000`,
                LAST_AT: `${ELEVEN - 1000}000000`,
            },
        ),
    ]);
    expect(await readSourceStats(source('T1'), [TEN, ELEVEN])).toEqual({
        count: 3,
        average: 4e-7,
        min: 4e-7,
        max: 4e-7,
        rawAverage: '0.0000004',
        rawMin: '0.0000004',
        rawMax: '0.0000004',
        first: TEN,
        last: ELEVEN - 1000,
    });
    expect(sSent[0].sql).not.toContain('BETWEEN');
    expect(sSent[0].sql).not.toContain('DATE_BIN');
    expect(sSent[0].sql).toContain(`WHERE NAME = 'a' AND TIME >= FROM_TIMESTAMP(${TEN}000000) AND TIME < FROM_TIMESTAMP(${ELEVEN}000000) AND VALUE IS NOT NULL`);
});

it('reads fine differences and bucket raw rows with exact precision and truncation detection', async () => {
    answers(
        [
            'a_1_2_DIFF',
            objRows(['TIME', 'a_1_2_DIFF'], ['datetime', 'double'], { TIME: `${TEN}000000`, a_1_2_DIFF: '-0.0000004' }),
        ],
        [
            'm2_DIFF',
            objRows(
                ['TIME', 'm2_DIFF', 'm3_DIFF'],
                ['datetime', 'double', 'double'],
                { TIME: `${TEN}000000`, m2_DIFF: '0.25', m3_DIFF: null },
                { TIME: `${TEN + 60_000}000000`, m2_DIFF: null, m3_DIFF: '-1.5' },
            ),
        ],
        [
            'LIMIT 3',
            objRows(
                ['TIME', 'VALUE'],
                ['datetime', 'double'],
                { TIME: `${TEN}000000`, VALUE: '4e-7' },
                { TIME: `${TEN + 1000}000000`, VALUE: '9007199254740993' },
                { TIME: `${TEN + 2000}000000`, VALUE: '1.5' },
            ),
        ],
    );
    expect(await readDifferences(query())).toEqual([[[TEN, -0.0000004, '-0.0000004']]]);
    expect(
        await readDifferences(
            query({
                sources: [
                    { name: 'm1', sql: source('T1') },
                    { name: 'm2', sql: source('T2') },
                    { name: 'm3', sql: source('T3') },
                ],
                diff: { base: 0, targets: [1, 2], metric: 'avg' },
            }),
        ),
    ).toEqual([[[TEN, 0.25, '0.25']], [[TEN + 60_000, -1.5, '-1.5']]]);

    const sSql = bucketRowsSql(source('T1'), [TEN, TEN + 60_000], 2);
    expect(sSql).toContain(`TIME >= FROM_TIMESTAMP(${TEN}000000) AND TIME < FROM_TIMESTAMP(${TEN + 60_000}000000)`);
    expect(sSql).toContain('LIMIT 3');
    const sBucket = await readBucketRows(source('T1'), [TEN, TEN + 60_000], 2);
    expect(sBucket.truncated).toBe(true);
    expect(sBucket.rows).toEqual([
        { at: TEN, timeNs: `${TEN}000000`, value: 4e-7, raw: '0.0000004' },
        { at: TEN + 1000, timeNs: `${TEN + 1000}000000`, value: Number('9007199254740993'), raw: '9007199254740993' },
    ]);
    expect(nsToMs(`${TEN}000000`, 'floor')).toBe(TEN);
});

describe('a table that is not listed', () => {
    const sSource = { database: 'MACHBASEDB', user: 'SYS', table: 'NOT_LISTED', tag: 'm1' };
    const sByName = "MT.NAME = 'NOT_LISTED'";
    it.each([
        [rows([7]), { issue: 'denied', column: 'NOT_LISTED' }],
        [rows(), { issue: 'table-missing' }],
        // the account may not ask either
        [refused('no permission'), { issue: 'table-missing' }],
    ])('is asked for by name', async (aAnswer, aExpected) => {
        answers([sByName, aAnswer], [/./, rows()]);
        await expect(describeSource(sSource, 'UTC')).rejects.toMatchObject(aExpected);
        await expect(describeSource({ database: sSource.database, user: sSource.user, table: sSource.table }, 'UTC')).rejects.toMatchObject(aExpected);
    });
});
