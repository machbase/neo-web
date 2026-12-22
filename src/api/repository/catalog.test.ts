import { fetchQuery } from './database';
import {
    fileRowsSql,
    listTags,
    readExtent,
    readFileBins,
    readFileExtent,
    readFileHead,
    readLatestRows,
    rowsSql,
    type CatalogSchema,
    type CatalogTable,
} from './catalog';

jest.mock('./database', () => ({ fetchQuery: jest.fn(), fetchTqlWithoutConsole: jest.fn() }));
const mockAsk = fetchQuery as jest.Mock;
const asked = () => mockAsk.mock.calls.map(([aSql]) => aSql as string);
const answer = (...aAnswers: unknown[][][]) =>
    aAnswers.forEach((rows) => mockAsk.mockResolvedValueOnce({ svrState: true, svrData: { columns: ['NAME', 'TIME'], types: ['string', 'datetime'], rows } }));

const TABLE: CatalogTable = { database: 'MACHBASEDB', databaseId: '-1', user: 'SYS', name: 'VIB', id: '7', kind: 'TAG', readable: true };
const SCHEMA: CatalogSchema = { columns: [], indexes: [], listed: [], tag: 'NAME', axis: { column: 'TIME', kind: 'time' } };

beforeEach(() => mockAsk.mockReset());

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
