import { clearQueryHistory, getQueryHistory, HISTORY_TABLE, toQueryRun } from './queryHistory';

const mockFetch = jest.fn();
const mockUser = jest.fn();
jest.mock('../core', () => ({ __esModule: true, default: (aConfig: unknown) => mockFetch(aConfig) }));
jest.mock('@/utils', () => ({ getUserName: () => mockUser() }));
const mockHidden: string[] = [];
jest.mock('@/features/tabs/core/screens', () => ({
    ...jest.requireActual('@/features/tabs/core/screens'),
    get HIDDEN_SCREENS() {
        return mockHidden;
    },
}));

const FROM = 1765206000000;
const ROW = ['a', 1766370000000000000, 'Completed', 'sql', 'SELECT ?', 1, null, 'MACHBASEDB', 'trend.sql', 'Asia/Seoul', 38.2, 24, 1, 1800];
const PLAN = ['b', 1766370000000000000, 'Completed', 'plan', 'EXPLAIN SELECT A', 0, null, null, null, null, 8, null, 0, null];
const good = (rows: unknown[][]) => ({ success: true, data: { rows } });
const bad = (svrReason: string) => ({ status: 500, data: { success: false, reason: svrReason } });

const sqlOf = ({ url, data }: any): string => data?.q ?? decodeURIComponent(url.split('?q=')[1]);

/** Answers each statement by what it reads. */
const answer = ({ table = good([[7]]), history = good([]) }: Record<string, unknown> = {}) =>
    mockFetch.mockImplementation(async (aConfig: any) => ((aSql: string) => (aSql.includes('M$SYS_TABLES') ? table : history))(sqlOf(aConfig)));
const statements = () => mockFetch.mock.calls.map(([aConfig]) => sqlOf(aConfig));

beforeEach(() => {
    mockFetch.mockReset();
    mockUser.mockReset().mockReturnValue('sys');
});

describe('a row of the table', () => {
    it('becomes a run', () => {
        expect(toQueryRun(ROW)).toEqual({
            id: 'a',
            sql: 'SELECT ?',
            masked: true,
            status: 'completed',
            error: '',
            plan: false,
            at: 1766370000000,
            elapsedMs: 38.2,
            file: 'trend.sql',
            database: 'MACHBASEDB',
            zone: 'Asia/Seoul',
            rows: 24,
            partial: true,
            bytes: 1800,
        });
    });

    it('keeps apart no result set and no rows, and leaves out what is NULL', () => {
        expect(toQueryRun(PLAN)).toMatchObject({ plan: true, file: '', zone: '', rows: undefined, bytes: undefined, partial: false });
        expect(toQueryRun(ROW.map((aValue, i) => (i === 11 ? 0 : aValue)))?.rows).toBe(0);
    });

    it('has the phases that were read and measured, 0 among them, and none when it was kept without', () => {
        const sColumns = ['PARSE_MS', 'EXECUTE_MS', 'RECEIVE_MS', 'RENDER_MS'];
        expect(toQueryRun([...ROW, null, 5.5, 0, 2], sColumns)?.phases).toEqual({ execute: 5.5, receive: 0, render: 2 });
        expect(toQueryRun([...ROW, null, null, null, null], sColumns)?.phases).toBeUndefined();
        expect(toQueryRun([...ROW, 7], ['RENDER_MS'])?.phases).toEqual({ render: 7 });
    });

    it('is dropped when its status, time or id is not one', () => {
        [0, 1, 2].forEach((aIndex) => expect(toQueryRun(ROW.map((aValue, i) => (i === aIndex ? null : aValue)))).toBeNull());
        expect(toQueryRun(ROW.map((aValue, i) => (i === 2 ? 'Running' : aValue)))).toBeNull();
        // a test record left behind
        expect(toQueryRun(ROW.map((aValue, i) => (i === 2 ? 'Test' : aValue)))).toBeNull();
    });
});

describe('reading the history', () => {
    it('looks for the table, then reads it since the given time', async () => {
        answer({ history: good([ROW, PLAN]) });
        await expect(getQueryHistory(FROM)).resolves.toMatchObject({ status: 'ok', runs: [{ id: 'a' }, { id: 'b' }] });
        const [sTable, , sHistory] = statements();
        expect(sTable).toContain("MU.NAME = 'SYS' AND MT.NAME = '_NEO_QUERY_HISTORY'");
        expect(sHistory).toContain('FROM MACHBASEDB.SYS._NEO_QUERY_HISTORY WHERE STARTED_AT >= FROM_TIMESTAMP(1765206000000000000) ORDER BY STARTED_AT DESC LIMIT 1000');
    });

    it('is off, which is no error, when the catalog has no such table, and reads no further', async () => {
        answer({ table: good([]) });
        await expect(getQueryHistory(FROM)).resolves.toEqual({ status: 'off' });
        expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('takes a failure for a failure whatever it says', async () => {
        answer({ history: bad('Table _NEO_QUERY_HISTORY does not exist.') });
        await expect(getQueryHistory(FROM)).resolves.toEqual({ status: 'error', reason: 'Table _NEO_QUERY_HISTORY does not exist.' });
        answer({ table: bad('Session closed') });
        await expect(getQueryHistory(FROM)).resolves.toEqual({ status: 'error', reason: 'Session closed' });
        mockFetch.mockRejectedValue(new Error('canceled'));
        await expect(getQueryHistory(FROM)).resolves.toEqual({ status: 'error', reason: 'canceled' });
    });
});

describe('the account', () => {
    it('is SYS when the login has no name; another reads and deletes in its own table', async () => {
        answer();
        mockUser.mockReturnValue(undefined);
        await getQueryHistory(FROM);
        expect(statements()[0]).toContain("MU.NAME = 'SYS'");
        mockFetch.mockClear();
        mockUser.mockReturnValue('amy');
        await getQueryHistory(FROM);
        await expect(clearQueryHistory()).resolves.toBeNull();
        expect(statements()[0]).toContain("MU.NAME = 'AMY'");
        expect(statements().at(-2)).toContain('FROM MACHBASEDB.AMY._NEO_QUERY_HISTORY WHERE');
        expect(statements().at(-1)).toBe('DELETE FROM MACHBASEDB.AMY._NEO_QUERY_HISTORY');
    });

    it("does not give the browser's words for a cut connection as the server's reason", async () => {
        for (const sAnswer of [{ message: 'Network Error' }, { success: false }]) {
            answer({ history: sAnswer });
            await expect(getQueryHistory(FROM)).resolves.toEqual({ status: 'error', reason: { code: 'no-response' } });
            await expect(clearQueryHistory()).resolves.toEqual({ code: 'no-response' });
        }
    });
});

it('says why the runs could not be deleted', async () => {
    answer({ history: bad('No privilege') });
    await expect(clearQueryHistory()).resolves.toBe('No privilege');
});

describe('recording a run of the SQL editor', () => {
    const RUN = { sql: "SELECT * FROM T WHERE N = 'kim'", status: 'completed' as const, at: FROM, elapsedMs: 1.5, file: 'a/trend.sql', database: 'MACHBASEDB', zone: 'LOCAL', timeFormat: 'ns', rows: 200, partial: true, bytes: 90 };
    /** A fresh page: nothing is known of the table yet. */
    const page = async () => {
        let sModule!: typeof import('./queryHistory');
        await jest.isolateModulesAsync(async () => {
            sModule = await import('./queryHistory');
        });
        return { record: sModule.recordQueryRun, failure: sModule.getRecordFailure, start: sModule.startRecording };
    };
    const inserts = () => statements().filter((aSql) => aSql.startsWith('INSERT'));

    beforeEach(() => {
        globalThis.crypto ??= {} as Crypto;
        (globalThis.crypto as any).getRandomValues ??= (aBytes: Uint8Array) => aBytes.map((_, i) => i);
    });

    it('asks the server nothing while the screen is hidden', async () => {
        answer();
        mockHidden.push('history');
        const { record } = await page();
        await record(RUN);
        mockHidden.length = 0;
        expect(mockFetch).not.toHaveBeenCalled();
    });

    it('makes no table: without one nothing is kept, and nothing is said', async () => {
        answer({ table: good([]) });
        const { record, failure } = await page();
        await record(RUN);
        expect(statements()).toHaveLength(1);
        expect(failure()).toBeNull();
        // made from another window meanwhile
        answer();
        await record(RUN);
        expect(inserts()).toHaveLength(1);
    });

    it('starts anew for another account on the same page, and writes in its table', async () => {
        answer({ history: bad('disk is full') });
        const { record, failure } = await page();
        await record(RUN);
        expect(failure()).toMatchObject({ reason: 'disk is full' });
        mockUser.mockReturnValue('amy');
        expect(failure()).toBeNull();
        mockFetch.mockClear();
        answer();
        await record(RUN);
        expect(statements()[0]).toContain("MU.NAME = 'AMY'");
        expect(inserts()).toEqual([expect.stringContaining('INSERT INTO MACHBASEDB.AMY._NEO_QUERY_HISTORY ')]);
    });

    it('does not keep a run in the table of the account that signed in while the table was looked for', async () => {
        answer();
        const { record } = await page();
        const sRecorded = record(RUN);
        mockUser.mockReturnValue('amy');
        await sRecorded;
        expect(inserts()).toEqual([]);
    });

    it('writes a row for each run, looking for the table once', async () => {
        answer();
        const { record } = await page();
        await record(RUN);
        await record({ ...RUN, status: 'failed', error: "ERR-2, near 'kim'", rows: undefined, partial: undefined, bytes: undefined, file: '' });
        expect(statements().filter((aSql) => aSql.includes('M$SYS_TABLES'))).toHaveLength(1);
        expect(inserts()[0]).toContain(
            `, FROM_TIMESTAMP(${FROM}000000), 'Completed', 'sql', 'SELECT * FROM T WHERE N = ?', 1, NULL, 'MACHBASEDB', 'a/trend.sql', 'LOCAL', 'ns', 1.5, 200, 1, 90)`
        );
        expect(inserts()[1]).toContain(`'Failed', 'sql', 'SELECT * FROM T WHERE N = ?', 1, 'ERR-2, near ?', 'MACHBASEDB', NULL, 'LOCAL', 'ns', 1.5, NULL, 0, NULL)`);
    });

    describe('with what its time went to', () => {
        const TYPES: Record<string, number> = { VARCHAR: 5, INTEGER: 8, DATETIME: 6, SHORT: 4, DOUBLE: 20, LONG: 12 };
        /** The table as its first version made it; `adds` says whether it takes new columns. */
        const olderTable = (adds: boolean) => {
            const sColumns = HISTORY_TABLE.columns.filter((aColumn) => !aColumn.optional).map(({ name, type }) => [name, TYPES[/^\w+/.exec(type)![0]], Number(/\d+/.exec(type)?.[0] ?? 8)]);
            mockFetch.mockImplementation(async (aConfig: any) => {
                const sSql = sqlOf(aConfig);
                const sAdded = /ADD COLUMN \((\w+) DOUBLE\)/.exec(sSql)?.[1];
                if (sAdded && !adds) return bad('no privilege');
                if (sAdded) sColumns.push([sAdded, 20, 8]);
                return good(sSql.includes('M$SYS_TABLES') ? [[7, 1]] : sSql.includes('M$SYS_COLUMNS') ? sColumns : [[1]]);
            });
        };
        const sPhased = { ...RUN, phases: { parse: 3, execute: 4, receive: 0 } };

        it('adds the columns once, one at a time, and leaves empty what was not measured', async () => {
            olderTable(true);
            const { record } = await page();
            await record(sPhased);
            await record(sPhased);
            expect(statements().filter((aSql) => aSql.startsWith('ALTER'))).toHaveLength(4);
            expect(inserts()).toHaveLength(2);
            expect(inserts()[0]).toMatch(/RESPONSE_BYTES, PARSE_MS, EXECUTE_MS, RECEIVE_MS, RENDER_MS\) .*, 90, 3, 4, 0, NULL\)$/);
        });

        it('goes on without them when they cannot be added', async () => {
            olderTable(false);
            const { record, failure } = await page();
            await record(sPhased);
            expect(inserts()[0]).toMatch(/RESPONSE_BYTES\) .*, 90\)$/);
            expect(failure()).toBeNull();
        });
    });

    it('keeps neither the text nor the reason of a statement with a secret', async () => {
        answer();
        const { record } = await page();
        await record({ ...RUN, sql: 'ALTER USER kim IDENTIFIED BY lee', status: 'failed', error: 'near lee' });
        expect(inserts()[0]).toContain("'Failed', 'sql', NULL, 1, 'Statement details not retained.'");
        expect(inserts()[0]).not.toContain('lee');
    });

    it('marks a cut statement as changed and an EXPLAIN as a plan', async () => {
        answer();
        const { record } = await page();
        await record({ ...RUN, sql: `EXPLAIN SELECT ${'가'.repeat(4000)}` });
        expect(inserts()[0]).toMatch(/'plan', 'EXPLAIN SELECT 가+…', 1,/);
    });

    it("takes the splitter's word for what an EXPLAIN is, and the text's when it has none", async () => {
        answer();
        const { record } = await page();
        await record({ ...RUN, sql: 'EXPLAIN SELECT A', stmtType: 'explain' });
        await record({ ...RUN, sql: 'EXPLAIN SELECT A', stmtType: 'select' });
        await record({ ...RUN, sql: '/* why */ explain select A' });
        expect(inserts().map((aSql) => /'Completed', '(\w+)'/.exec(aSql)?.[1])).toEqual(['plan', 'sql', 'plan']);
    });

    it('tells since when and why runs are not kept, until one is', async () => {
        answer();
        const { record, failure } = await page();
        await record(RUN);
        const fails = (aReason: string, aTable = good([[7]])) =>
            mockFetch.mockImplementation(async (aConfig: any) => (sqlOf(aConfig).startsWith('INSERT') ? bad(aReason) : sqlOf(aConfig).includes('M$SYS_TABLES') ? aTable : good([[1]])));
        fails('disk is full');
        await expect(record(RUN)).resolves.toBeUndefined();
        const sSince = failure()!.since;
        expect(failure()).toEqual({ since: expect.any(Number), reason: 'disk is full', gone: false });
        fails('still full');
        await record(RUN);
        expect(failure()).toEqual({ since: sSince, reason: 'still full', gone: false });
        answer();
        await record(RUN);
        expect(failure()).toBeNull();
        // dropped: the catalog says so, and it is not made again
        fails('whatever', good([]));
        await record(RUN);
        await record(RUN);
        expect(failure()).toMatchObject({ reason: 'whatever', gone: true });
        expect(statements().some((aSql) => aSql.startsWith('CREATE'))).toBe(false);
    });

    it('says nothing of a request cancelled with its session', async () => {
        mockFetch.mockRejectedValue(new Error('canceled'));
        const { record, failure } = await page();
        await expect(record(RUN)).resolves.toBeUndefined();
        expect(failure()).toBeNull();
    });

    describe('is started', () => {
        const TYPES: Record<string, number> = { VARCHAR: 5, INTEGER: 8, DATETIME: 6, SHORT: 4, DOUBLE: 20, LONG: 12 };
        /** A server with the table; a test record is there from its INSERT to its DELETE. */
        const server = (aAnswers: Record<string, unknown> = {}) => {
            let sHas = false;
            mockFetch.mockImplementation(async (aConfig: any) => {
                const sSql = sqlOf(aConfig);
                const sKey = Object.keys(aAnswers).find((aStart) => sSql.startsWith(aStart));
                if (sKey) return aAnswers[sKey];
                if (sSql.includes('M$SYS_TABLES')) return good([[7, 1]]);
                if (sSql.includes('M$SYS_COLUMNS')) return good(HISTORY_TABLE.columns.map(({ name, type }) => [name, TYPES[/^\w+/.exec(type)![0]], Number(/\d+/.exec(type)?.[0] ?? 8)]));
                if (sSql.includes('M$SYS_INDEXES')) return good(HISTORY_TABLE.indexes.flatMap(({ name, columns }) => columns.map((aColumn) => [name, aColumn])));
                if (sSql.startsWith('INSERT')) sHas = true;
                if (sSql.startsWith('DELETE')) sHas = false;
                return good(sSql.startsWith('SELECT ID') && !sHas ? [] : [[1]]);
            });
        };

        it('with a test record that is in nobody\'s history and is taken away', async () => {
            server();
            const { start } = await page();
            await expect(start()).resolves.toMatchObject({ ok: true });
            expect(inserts()).toHaveLength(1);
            expect(inserts()[0]).toMatch(/VALUES \('[^']+', FROM_TIMESTAMP\(\d+\), 'Test', /);
            const sId = /VALUES \('([^']+)'/.exec(inserts()[0])![1];
            expect(statements()).toContain(`DELETE FROM MACHBASEDB.SYS._NEO_QUERY_HISTORY WHERE ID = '${sId}'`);
        });

        it('not at all when the test record cannot be written, or cannot be taken away', async () => {
            const { start } = await page();
            server({ INSERT: bad('disk is full') });
            await expect(start()).resolves.toMatchObject({ ok: false, failure: { at: 4, reason: 'disk is full' } });
            server({ DELETE: bad('no privilege') });
            await expect(start()).resolves.toMatchObject({ ok: false, failure: { at: 4, reason: 'no privilege' } });
            server({ DELETE: good([]) });
            await expect(start()).resolves.toMatchObject({ ok: false, failure: { at: 4 } });
        });

        it('and what had stopped it is forgotten', async () => {
            const { record, failure, start } = await page();
            server({ INSERT: bad('disk is full') });
            await record(RUN);
            expect(failure()).not.toBeNull();
            server();
            await start();
            expect(failure()).toBeNull();
        });
    });

    it('deletes what is past 14 days and past 1,000 runs, at most once a minute', async () => {
        const sPast = 1766370000000;
        mockFetch.mockImplementation(async (aConfig: any) => good([[sqlOf(aConfig).includes('LIMIT 1000, 1') ? sPast * 1e6 : 1]]));
        const { record } = await page();
        await record(RUN);
        await record(RUN);
        const sDeletes = statements().filter((aSql) => aSql.startsWith('DELETE'));
        expect(sDeletes).toHaveLength(2);
        expect(sDeletes[1]).toContain(`_NEO_QUERY_HISTORY WHERE STARTED_AT < FROM_TIMESTAMP(${sPast + 1}000000)`);
    });
});
