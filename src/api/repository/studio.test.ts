import { alignedSql, clockSql, columnNames, describeSource, differenceSql, readAligned, readSourceStats, type AlignQuery, type SourceSql } from './studio';

const mockRequest = jest.fn();
jest.mock('../core', () => ({ __esModule: true, default: (aConfig: unknown) => mockRequest(aConfig) }));

const sqlOf = ({ url, data }: any): string => data?.q ?? decodeURIComponent(url.split('?q=')[1]);
const table = (columns: string[], types: string[], ...rows: unknown[][]) => ({ success: true, data: { columns, types, rows } });
const rows = (...aRows: unknown[][]) => ({ success: true, data: { rows: aRows } });
const refused = (reason: string) => ({ status: 500, data: { success: false, reason } });
let sSent: string[];
/** The answer of the first pattern the statement has in it. */
const answers = (...aAnswers: [string | RegExp, unknown][]) =>
    mockRequest.mockImplementation(async (aConfig) => {
        const sSql = sqlOf(aConfig);
        sSent.push(sSql);
        return aAnswers.find(([aPart]) => (typeof aPart === 'string' ? sSql.includes(aPart) : aPart.test(sSql)))?.[1] ?? refused(`not expected: ${sSql}`);
    });
beforeEach(() => {
    mockRequest.mockReset();
    sSent = [];
});

const TEN = Date.UTC(2026, 0, 15, 10);
const ELEVEN = TEN + 3_600_000;
const csv = { stage: 'SYS.PLC', path: 'a.csv' };

describe('a file', () => {
    it('is read by its first time and number columns, and its times without a zone as the zone given', async () => {
        answers(
            [/^SELECT \* .*all_varchar/, table(['n', 'ts', 'val'], ['string', 'string', 'string'], ['1', '2026-01-15 10:00:00', '1.5'])],
            [/^SELECT \* /, table(['n', 'ts', 'val'], ['int64', 'datetime', 'double'], [1, 1_768_471_200_000_000_000, 1.5])],
            ['COUNT(*)', rows([20, '2026-01-15 10:00:00', '2026-01-15 11:00:00'])],
        );
        const sInfo = await describeSource(csv, 'Asia/Seoul');
        // a fraction before a whole number
        expect(sInfo).toMatchObject({ values: ['val', 'n'], times: ['ts'], value: 'val', time: 'ts', rows: 20, zone: 'Asia/Seoul' });
        expect(sInfo.range).toEqual([TEN - 9 * 3_600_000, ELEVEN - 9 * 3_600_000]);
        expect(sInfo.sql.t).toBe("((ts AT TIME ZONE 'UTC') AT TIME ZONE '+09:00')");
        expect(sInfo.unit).toBeUndefined();
        // the server refuses the option when its quotes are escaped
        expect(sInfo.sql.from).toBe(`READ('@SYS.PLC/a.csv', 'null_values=""')`);
    });

    it('says no zone when its times name one, and takes the columns asked for', async () => {
        answers(
            [/^SELECT \* .*all_varchar/, table(['ts', 'a', 'b'], ['string', 'string', 'string'], ['2026-01-15T10:00:00Z', '1', '2'])],
            [/^SELECT \* /, table(['ts', 'a', 'b'], ['datetime', 'double', 'double'], [TEN * 1e6, 1, 2])],
            ['COUNT(*)', rows([2, TEN * 1e6, ELEVEN * 1e6])],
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

    it.each([
        [table(['v'], ['double'], [1]), 'This file has no time column to compare by.'],
        [table(['ts', 'v'], ['datetime', 'string'], [TEN * 1e6, 'x']), 'This source has no number column.'],
        [refused('cannot access local file'), 'cannot access local file'],
    ])('says why it cannot be compared', async (aHead, aReason) => {
        answers([/^SELECT \* /, aHead]);
        await expect(describeSource({ stage: 'SYS.PLC', path: 'a.parquet' }, 'UTC')).rejects.toThrow(aReason);
    });
});

describe('a clock without a zone', () => {
    it('is read with one offset where there is one', () => {
        expect(clockSql('ts', 'Asia/Seoul', [TEN, ELEVEN])).toBe("(ts AT TIME ZONE '+09:00')");
        expect(clockSql('ts', 'America/St_Johns', [TEN, ELEVEN])).toBe("(ts AT TIME ZONE '-03:30')");
    });

    it('changes the offset where summer time starts and ends', () => {
        const sYear = clockSql('ts', 'America/New_York', [Date.UTC(2026, 0, 1), Date.UTC(2026, 11, 31)]);
        // at two o'clock the clocks go to three, and in autumn the hour from one comes twice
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
    expect(columnNames(['a-1', 'a 1', 'time', '온도', '--', 'x', 'x_MIN'])).toEqual(['a_1', 'a_1_2', 'time_2', '온도', 'source', 'x', 'x_MIN_2']);
});

it('cuts each source into the same intervals by itself, then joins them', () => {
    const sSql = alignedSql(query());
    expect(sSql.match(/DATE_BIN\('second', 60, TIME, 0\) AS T, AVG\(VALUE\) AS V, MIN\(VALUE\) AS LO, MAX\(VALUE\) AS HI/g)).toHaveLength(2);
    expect(sSql.match(/VALUE IS NOT NULL/g)).toHaveLength(2);
    expect(sSql).toContain('A.V - B.V AS DIFFERENCE');
    expect(sSql).toMatch(/\) A\nJOIN \(/);
    expect(alignedSql(query({ keepsBase: true }))).toMatch(/\) A\nLEFT OUTER JOIN \(/);
    expect(alignedSql(query({ sources: query().sources.slice(0, 1) }))).not.toMatch(/JOIN|DIFFERENCE/);
    expect(alignedSql(query({ step: 100, origin: TEN }))).toContain(`DATE_BIN('msec', 100, TIME, ${TEN}000000)`);
    expect(differenceSql(query())).not.toMatch(/MIN|MAX/);
    // up to the end, and a source over its own part of it
    expect(sSql.match(new RegExp(`TIME >= FROM_TIMESTAMP\\(${TEN}000000\\) AND TIME < FROM_TIMESTAMP\\(${ELEVEN}000000\\)`, 'g'))).toHaveLength(2);
    const [sFirst, ...sRest] = query().sources;
    expect(alignedSql(query({ sources: [{ ...sFirst, range: [TEN + 60_000, ELEVEN] }, ...sRest] }))).toContain(`TIME >= FROM_TIMESTAMP(${TEN + 60_000}000000)`);
});

it('leaves a source out of the times it has nothing at', async () => {
    answers(['DIFFERENCE', rows([TEN * 1e6, 2, 1, 3, null, null, null, null])]);
    expect((await readAligned(query({ keepsBase: true }))).rows).toEqual([{ at: TEN, values: [{ average: 2, min: 1, max: 3 }, undefined] }]);
});

it('takes the numbers of a period from the values themselves', async () => {
    answers(['AVG(VALUE)', rows([3, 2, 1, 3, TEN * 1e6, ELEVEN * 1e6])]);
    expect(await readSourceStats(source('T1'), [TEN, ELEVEN])).toEqual({ count: 3, average: 2, min: 1, max: 3, first: TEN, last: ELEVEN });
    expect(sSent[0]).not.toContain('DATE_BIN');
    expect(sSent[0]).toContain("WHERE NAME = 'a' AND TIME BETWEEN");
});
