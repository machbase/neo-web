import { setDatabases, type DatabaseEntry } from '@/utils/currentDatabaseState';
import { getColumnIndexInfo, getTableInfo } from './api';
import { fetchQuery } from './database';
import {
    fileRowsSql,
    listTags,
    newestRowsSql,
    readExtent,
    readFileBins,
    readFileExtent,
    readFileHead,
    readFileLastValue,
    readLastValue,
    readLatestRows,
    readSchema,
    readStorage,
    rowsSql,
    type CatalogSchema,
    type CatalogTable,
} from './catalog';

jest.mock('./database', () => ({ fetchQuery: jest.fn(), fetchTqlWithoutConsole: jest.fn() }));
jest.mock('./api', () => ({ ...jest.requireActual('./api'), getTableInfo: jest.fn(), getColumnIndexInfo: jest.fn() }));
const mockAsk = fetchQuery as jest.Mock;
const asked = () => mockAsk.mock.calls.map(([aSql]) => aSql as string);
const answer = (...aAnswers: unknown[][][]) =>
    aAnswers.forEach((rows) => mockAsk.mockResolvedValueOnce({ svrState: true, svrData: { columns: ['NAME', 'TIME'], types: ['string', 'datetime'], rows } }));

const TABLE: CatalogTable = { database: 'MACHBASEDB', databaseId: '-1', user: 'SYS', name: 'VIB', id: '7', kind: 'TAG', readable: true };
const SCHEMA: CatalogSchema = { columns: [], indexes: [], listed: [], tag: 'NAME', axis: { column: 'TIME', kind: 'time' } };

const database = (name: string, kind: string): DatabaseEntry => ({ id: name, name, kind, accessMode: 'READ_WRITE', isDefault: false });

beforeEach(() => {
    mockAsk.mockReset();
    setDatabases([database('FACTORY_B', 'ACTIVE'), database('BACKUP1', 'MOUNTED')]);
});

describe('schema column sizes', () => {
    const listed = (...rows: unknown[][]) => {
        (getTableInfo as jest.Mock).mockResolvedValueOnce({ success: true, data: { rows } });
        (getColumnIndexInfo as jest.Mock).mockResolvedValueOnce({ success: true, data: { rows: [] } });
    };
    const decimals = (rows: unknown[][]) =>
        mockAsk.mockResolvedValueOnce({ svrState: true, svrData: { columns: ['NAME', 'PRECISION', 'SCALE'], types: ['string', 'int32', 'int32'], rows } });

    it('reads DECIMAL precision and scale by name, keeping the original listed bytes and column order', async () => {
        const sRows = [
            ['AMOUNT', 132, 5, 0, 0],
            ['LABEL', 5, 40, 1, 0],
            ['TOTAL', 132, 9, 2, 0],
            ['WHOLE', 132, 5, 3, 0],
        ];
        listed(...sRows.map((aRow) => [...aRow]));
        decimals([
            ['TOTAL', 20, 4],
            ['LABEL', 0, 0],
            ['WHOLE', 10, 0],
            ['AMOUNT', 10, 2],
        ]);
        const sSchema = await readSchema(TABLE);
        expect(asked()).toEqual(['SELECT NAME, PRECISION, SCALE FROM M$SYS_COLUMNS WHERE TABLE_ID = 7 AND DATABASE_ID = -1']);
        expect(sSchema.columns.map(({ type }) => type)).toEqual(['DECIMAL(10, 2)', 'VARCHAR(40)', 'DECIMAL(20, 4)', 'DECIMAL(10, 0)']);
        expect(sSchema.listed).toEqual(sRows);
    });

    it('does not query precision when no DECIMAL exists', async () => {
        listed(['LABEL', 5, 80, 0, 0]);
        expect((await readSchema(TABLE)).columns[0].type).toBe('VARCHAR(80)');
        expect(asked()).toEqual([]);
    });

    it('reports a failed DECIMAL metadata query', async () => {
        listed(['AMOUNT', 132, 5, 0, 0]);
        mockAsk.mockResolvedValueOnce({ svrState: false, svrReason: 'unknown column PRECISION' });
        await expect(readSchema(TABLE)).rejects.toThrow('unknown column PRECISION');
    });

    it.each([{ rows: [] }, { rows: [['AMOUNT', 10, null]] }, { rows: [['AMOUNT', 0, 0]] }])('rejects incomplete DECIMAL metadata (%#)', async ({ rows }) => {
        listed(['AMOUNT', 132, 5, 0, 0]);
        decimals(rows);
        await expect(readSchema(TABLE)).rejects.toThrow(/AMOUNT/);
    });
});

it('reads only the picked tags and period, with odd names quoted', () => {
    const sql = rowsSql({
        table: { ...TABLE, name: 'ORDER' },
        schema: { ...SCHEMA, axis: { column: 'INTERVAL', kind: 'time' } },
        columns: ['NAME', 'my value'],
        tags: ["it's"],
        range: [1, 2],
    });
    expect(sql).toBe(
        `SELECT NAME, "my value"\nFROM MACHBASEDB.SYS."ORDER"\nWHERE NAME = 'it''s'\n  AND "INTERVAL" BETWEEN FROM_TIMESTAMP(1000000) AND FROM_TIMESTAMP(2000000)`,
    );
});

it('gives the rows of a tagged table as the grid shows them, and any other in the order of the table', () => {
    const end = (aSchema: CatalogSchema, tags: string[]) => newestRowsSql({ table: TABLE, schema: aSchema, columns: ['NAME'], tags }, 200).split('\n').slice(2).join(' ');
    expect(end(SCHEMA, ['a', 'b'])).toBe("WHERE NAME IN ('a', 'b') ORDER BY TIME DESC, NAME LIMIT 200;");
    expect(end(SCHEMA, ['a'])).toBe("WHERE NAME = 'a' ORDER BY TIME DESC LIMIT 200;");
    expect(end({ ...SCHEMA, tag: undefined }, [])).toBe('LIMIT 200;');
});

it('puts tags and their statistics together, and keeps a tag the statistics leave out', async () => {
    answer([['a'], ['very long']], [['a', 10, 1_500_000, 2_500_000]]);
    expect(await listTags(TABLE, SCHEMA)).toEqual([
        { name: 'a', unit: undefined, rows: 10, range: [1, 3] },
        { name: 'very long', unit: undefined },
    ]);
    // one statement with both brought the 8.7.3 server down
    expect(asked()).toHaveLength(2);
    expect(asked().some((aSql) => /_META/.test(aSql) && /_STAT/.test(aSql))).toBe(false);
});

it('does not ask a mounted database for statistics it does not have', async () => {
    answer([['a']]);
    await listTags({ ...TABLE, database: 'BACKUP1' }, SCHEMA);
    expect(asked()).toHaveLength(1);
});

it("asks another database for its own statistics, and lists its tags without them when it can't", async () => {
    const sTable = { ...TABLE, database: 'FACTORY_B' };
    answer([['a']], [['a', 10, 1_500_000, 2_500_000]]);
    expect(await listTags(sTable, SCHEMA)).toEqual([{ name: 'a', unit: undefined, rows: 10, range: [1, 3] }]);
    expect(asked()[1]).toContain('FROM FACTORY_B.SYS."V$VIB_STAT"');

    answer([['a']]);
    mockAsk.mockResolvedValueOnce({ svrState: false, svrReason: 'no such table' });
    expect(await listTags(sTable, SCHEMA)).toEqual([{ name: 'a', unit: undefined }]);
});

describe('what a table takes on disk', () => {
    it('is its own files, in another database too', async () => {
        answer([[240, '_VIB_DATA_0'], [241, '_VIB_META'], [165, '_VIB_ROLLUP_SEC']], [[3_162_112]]);
        expect(await readStorage({ ...TABLE, database: 'FACTORY_B' })).toBe(3_162_112);
        expect(asked()[1]).toContain('ID IN (7, 240, 241)');
    });

    it('is not told where the server measures none, or its ids are not of this one', async () => {
        answer([[0]]);
        expect(await readStorage({ ...TABLE, kind: 'LOG' })).toBeUndefined();
        answer([[null]]);
        expect(await readStorage({ ...TABLE, kind: 'TRANSACTION' })).toBeUndefined();
        mockAsk.mockClear();
        expect(await readStorage({ ...TABLE, database: 'BACKUP1' })).toBeUndefined();
        expect(asked()).toHaveLength(0);
    });
});

it('writes a type with the length it was made with', async () => {
    const types = [
        ['NAME', 5, 80],
        ['EMBEDDING', 173, 8],
        ['BANDS', 165, 8],
        ['VALUE', 20, 8],
    ].map(([aName, aType, aLength], i) => [aName, aType, aLength, i, 0]);
    (getTableInfo as jest.Mock).mockResolvedValue({ success: true, data: { rows: types } });
    (getColumnIndexInfo as jest.Mock).mockResolvedValue({ success: true, data: { rows: [] } });
    const { columns } = await readSchema({ ...TABLE, kind: 'TRANSACTION' });
    expect(columns.map(({ type }) => type)).toEqual(['VARCHAR(80)', 'VECTOR(8)', 'DOUBLE[8]', 'DOUBLE']);
});

it('mixes the newest rows of each tag in time order', async () => {
    answer(
        [
            ['a', 30],
            ['a', 10],
        ],
        [['b', 20]],
    );
    const { rows } = await readLatestRows({ table: TABLE, schema: SCHEMA, columns: ['NAME', 'TIME'], tags: ['a', 'b'] }, 2);
    expect(rows).toEqual([
        ['a', 30],
        ['b', 20],
    ]);
});

it('has no range for an empty table, and passes on what the server says when it fails', async () => {
    answer([[0, null, null]]);
    expect(await readExtent(TABLE, SCHEMA.axis)).toEqual({ rows: 0, range: undefined });
    mockAsk.mockResolvedValueOnce({ svrState: false, svrReason: 'no such table' });
    await expect(readExtent(TABLE, SCHEMA.axis)).rejects.toThrow('no such table');
});

describe('a file of a stage', () => {
    const FILE = { stage: 'SYS.PLC', path: "a/o'k.csv" };
    const reply = (...aRows: unknown[][]) => mockAsk.mockResolvedValueOnce({ svrState: true, svrData: { columns: [], types: [], rows: aRows } });

    it('is read by its period only when there is one', () => {
        expect(fileRowsSql({ file: FILE })).toMatch(/^SELECT \*\nFROM READ\(.*o''k\.csv'.*\)$/);
        expect(fileRowsSql({ file: FILE, time: { name: 'my time', type: 'datetime' }, range: [1, 2] })).toContain(
            '\nWHERE "my time" BETWEEN FROM_TIMESTAMP(1000000) AND FROM_TIMESTAMP(2000000)',
        );
    });

    it("shows a time without a zone by the file's clock, and asks for it by the server's", async () => {
        const sTime = { name: 'at', type: 'timestamp without time zone' };
        const sShown = new Date(2026, 11, 22, 9).getTime();
        // the server's zone is three hours off this one's
        const sServer = sShown - 3 * 3_600_000;
        reply([10, sServer * 1e6, (sServer + 5000) * 1e6, '2026-12-22 09:00:00.000000']);
        const sExtent = await readFileExtent(FILE, sTime);
        expect(sExtent).toEqual({ rows: 10, range: [sShown, sShown + 5000], shift: 3 * 3_600_000 });

        reply([sServer * 1e6, 2, 6, '1.5', '4.5', sServer * 1e6, (sServer + 900) * 1e6]);
        const [sBin] = await readFileBins({ file: FILE, time: sTime, value: 'v', range: sExtent.range!, shift: sExtent.shift }, 1000);
        expect(asked()[1]).toContain(`CAST(AT AS DATETIME) BETWEEN FROM_TIMESTAMP(${sServer}000000)`.replace('CAST(AT', 'CAST(at'));
        expect(sBin).toEqual({ at: sShown, count: 2, average: 3, min: 1.5, max: 4.5, first: sShown, last: sShown + 900 });
    });
});

describe('the times of a text file', () => {
    const reply = (types: string[], ...rows: unknown[][]) => mockAsk.mockResolvedValueOnce({ svrState: true, svrData: { columns: ['at', 'v'], types, rows } });

    it('are read as the file writes them when they name no zone, and so is every query after', async () => {
        reply(['datetime', 'double'], [1, 2]);
        reply(['string', 'string'], ['2026-12-20 21:40:00', '2']);
        reply(['TIMESTAMP WITHOUT TIME ZONE', 'double'], ['2026-12-20 21:40:00.000000000', 2]);
        const sHead = await readFileHead({ stage: 'SYS.PLC', path: 'a.csv' }, 200);
        expect(sHead.clocks).toEqual(['at']);
        expect(sHead.rows[0][0]).toBe('2026-12-20 21:40:00.000000000');
        expect(asked()[2]).toContain(`READ('@SYS.PLC/a.csv', 'type.at=TIMESTAMP WITHOUT TIME ZONE')`);
        expect(fileRowsSql({ file: { stage: 'SYS.PLC', path: 'a.csv', clocks: sHead.clocks } })).toContain(`'type.at=TIMESTAMP WITHOUT TIME ZONE'`);
    });

    it.each(['2026-12-20T21:40:00Z', '2026-12-20 21:40:00+09:00'])('are instants when they name one: %s', async (aText) => {
        reply(['datetime', 'double'], [1, 2]);
        reply(['string', 'string'], [aText, '2']);
        const sHead = await readFileHead({ stage: 'SYS.PLC', path: 'a.csv' }, 200);
        expect([sHead.clocks, sHead.rows, asked().length]).toEqual([undefined, [[1, 2]], 2]);
    });

    it('are told by a Parquet file itself', async () => {
        reply(['datetime', 'double'], [1, 2]);
        await readFileHead({ stage: 'SYS.PLC', path: 'a.parquet' }, 200);
        expect(asked()).toHaveLength(1);
    });
});

describe('the last value of a range', () => {
    it('is read backwards from its end, past rows without one', async () => {
        answer([[2.0863]]);
        expect(await readLastValue({ table: TABLE, schema: SCHEMA as never, tag: 'a', value: 'VALUE', range: [1000, 2000] })).toBe(2.0863);
        expect(asked()[0]).toMatch(/SCAN_BACKWARD\(VIB\).* VALUE FROM .*NAME = 'a' AND TIME BETWEEN .* AND VALUE IS NOT NULL LIMIT 1$/);
    });

    it('of a file is the one latest in time, a decimal as a number', async () => {
        answer([['4.5']], []);
        const sQuery = { file: { stage: 'SYS.PLC', path: 'a.parquet' }, time: { name: 'AT', type: 'datetime' }, value: 'V', range: [1000, 2000] as const, shift: 0 };
        expect(await readFileLastValue(sQuery)).toBe(4.5);
        expect(asked()[0]).toMatch(/V IS NOT NULL ORDER BY AT DESC LIMIT 1$/);
        expect(await readFileLastValue(sQuery)).toBeUndefined();
    });
});

it('leaves the words to the screen when no answer came back', async () => {
    mockAsk.mockResolvedValueOnce({ svrState: false, svrReason: undefined });
    await expect(readExtent(TABLE, SCHEMA.axis)).rejects.toMatchObject({ reason: undefined });
});
