import { clearQueryHistory, getQueryHistory, toQueryRun } from './queryHistory';

const mockFetch = jest.fn();
const mockUser = jest.fn();
const mockAdmin = jest.fn();
jest.mock('../core', () => ({ __esModule: true, default: (aConfig: unknown) => mockFetch(aConfig) }));
jest.mock('@/utils', () => ({ getUserName: () => mockUser(), isCurUserEqualAdmin: () => mockAdmin() }));

const FROM = 1765206000000;
const ROW = ['a', 1766370000000000000, 'Completed', 'sql', 'SELECT ?', 1, null, 'MACHBASEDB', 'trend.sql', 'Asia/Seoul', 38.2, 24, 1, 1800];
const PLAN = ['b', 1766370000000000000, 'Completed', 'plan', 'EXPLAIN SELECT A', 0, null, null, null, null, 8, null, 0, null];
const good = (rows: unknown[][]) => ({ success: true, data: { rows } });
const bad = (svrReason: string) => ({ status: 500, data: { success: false, reason: svrReason } });

const sqlOf = ({ url, data }: any): string => data?.q ?? decodeURIComponent(url.split('?q=')[1]);

/** Answers each statement by what it reads. */
const answer = ({ table = good([[7]]), account = good([[1]]), history = good([]) }: Record<string, unknown> = {}) =>
    mockFetch.mockImplementation(async (aConfig: any) => ((aSql: string) => (aSql.includes('M$SYS_TABLES') ? table : aSql.includes('M$SYS_USERS') ? account : history))(sqlOf(aConfig)));
const statements = () => mockFetch.mock.calls.map(([aConfig]) => sqlOf(aConfig));

beforeEach(() => {
    mockFetch.mockReset();
    mockUser.mockReset().mockReturnValue('sys');
    mockAdmin.mockReset().mockReturnValue(true);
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

    it('is dropped when its status, time or id is not one', () => {
        [0, 1, 2].forEach((aIndex) => expect(toQueryRun(ROW.map((aValue, i) => (i === aIndex ? null : aValue)))).toBeNull());
        expect(toQueryRun(ROW.map((aValue, i) => (i === 2 ? 'Running' : aValue)))).toBeNull();
    });
});

describe('reading the history', () => {
    it('looks for the table, then reads this account since the given time', async () => {
        answer({ history: good([ROW, PLAN]) });
        await expect(getQueryHistory(FROM)).resolves.toMatchObject({ status: 'ok', runs: [{ id: 'a' }, { id: 'b' }] });
        const [sTable, sAccount, sHistory] = statements();
        expect(sTable).toContain("MT.NAME = '_NEO_QUERY_HISTORY'");
        expect(sAccount).toBe("SELECT USER_ID FROM M$SYS_USERS WHERE NAME = 'SYS'");
        expect(sHistory).toContain(
            'FROM MACHBASEDB.SYS._NEO_QUERY_HISTORY WHERE ACCOUNT_ID = 1 AND STARTED_AT >= FROM_TIMESTAMP(1765206000000000000) ORDER BY STARTED_AT DESC LIMIT 1000',
        );
    });

    it('has no runs, which is no error, when the catalog has no such table, and reads no further', async () => {
        answer({ table: good([]) });
        await expect(getQueryHistory(FROM)).resolves.toEqual({ status: 'ok', runs: [] });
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
    it('is SYS when the login has no name, and a quote in a name is doubled', async () => {
        answer();
        mockUser.mockReturnValue(undefined);
        await getQueryHistory(FROM);
        expect(statements()[1]).toContain("NAME = 'SYS'");
        mockFetch.mockClear();
        mockUser.mockReturnValue("o'neil");
        await getQueryHistory(FROM);
        expect(statements()[1]).toContain("NAME = 'O''NEIL'");
    });

    it('does not mistake a server message for a missing account or missing response', async () => {
        const reason = 'The account SYS was not found.';
        answer({ account: bad(reason) });
        await expect(getQueryHistory(FROM)).resolves.toEqual({ status: 'error', reason });
        await expect(clearQueryHistory()).resolves.toBe(reason);
        answer({ account: { success: false } });
        await expect(getQueryHistory(FROM)).resolves.toEqual({ status: 'error', reason: { code: 'no-response' } });
        await expect(clearQueryHistory()).resolves.toEqual({ code: 'no-response' });
        expect(statements().some((aSql) => aSql.includes('MACHBASEDB.SYS.'))).toBe(false);
    });

    it('that is not there reads and deletes nothing', async () => {
        answer({ account: good([]) });
        const reason = { code: 'account-missing', account: 'SYS' };
        await expect(getQueryHistory(FROM)).resolves.toEqual({ status: 'error', reason });
        await expect(clearQueryHistory()).resolves.toEqual(reason);
        expect(statements().some((aSql) => aSql.includes('MACHBASEDB.SYS.'))).toBe(false);
    });
});

it('deletes the runs of this account only, or says why not', async () => {
    answer({ account: good([[12]]) });
    await expect(clearQueryHistory()).resolves.toBeNull();
    expect(statements().at(-1)).toBe('DELETE FROM MACHBASEDB.SYS._NEO_QUERY_HISTORY WHERE ACCOUNT_ID = 12');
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
        return { record: sModule.recordQueryRun, failure: sModule.getRecordFailure };
    };
    const inserts = () => statements().filter((aSql) => aSql.startsWith('INSERT'));

    beforeEach(() => {
        globalThis.crypto ??= {} as Crypto;
        (globalThis.crypto as any).getRandomValues ??= (aBytes: Uint8Array) => aBytes.map((_, i) => i);
    });

    it('makes the table once, then writes a row for each run', async () => {
        answer({ table: good([]) });
        const { record } = await page();
        await record(RUN);
        await record({ ...RUN, status: 'failed', error: "ERR-2, near 'kim'", rows: undefined, partial: undefined, bytes: undefined, file: '' });
        expect(statements().filter((aSql) => aSql.startsWith('CREATE'))).toHaveLength(3);
        expect(inserts()[0]).toContain(
            `, 1, FROM_TIMESTAMP(${FROM}000000), 'Completed', 'sql', 'SELECT * FROM T WHERE N = ?', 1, NULL, 'MACHBASEDB', 'a/trend.sql', 'LOCAL', 'ns', 1.5, 200, 1, 90)`
        );
        expect(inserts()[1]).toContain(`'Failed', 'sql', 'SELECT * FROM T WHERE N = ?', 1, 'ERR-2, near ?', 'MACHBASEDB', NULL, 'LOCAL', 'ns', 1.5, NULL, 0, NULL)`);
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

    it('looks for the table again when a write fails, and never rejects', async () => {
        mockFetch.mockImplementation(async (aConfig: any) => {
            const sSql = sqlOf(aConfig);
            return sSql.startsWith('INSERT') ? bad('no table') : good([[1]]);
        });
        const { record, failure } = await page();
        await expect(record(RUN)).resolves.toBeUndefined();
        expect(failure()).toBe('no table');
        expect(inserts()).toHaveLength(2);
        expect(inserts()[0]).toBe(inserts()[1]);
        expect(statements().filter((aSql) => aSql.includes('M$SYS_TABLES'))).toHaveLength(2);
        answer();
        await record(RUN);
        expect(failure()).toBe('');
    });

    it('deletes what is past 14 days and past 1,000 runs, at most once a minute', async () => {
        const sPast = 1766370000000;
        mockFetch.mockImplementation(async (aConfig: any) => good([[sqlOf(aConfig).includes('LIMIT 1000, 1') ? sPast * 1e6 : 1]]));
        const { record } = await page();
        await record(RUN);
        await record(RUN);
        const sDeletes = statements().filter((aSql) => aSql.startsWith('DELETE'));
        expect(sDeletes).toHaveLength(2);
        expect(sDeletes[0]).not.toContain('ACCOUNT_ID');
        expect(sDeletes[1]).toContain(`ACCOUNT_ID = 1 AND STARTED_AT < FROM_TIMESTAMP(${sPast + 1}000000)`);
    });

    it('is left out for an account other than SYS', async () => {
        answer();
        mockAdmin.mockReturnValue(false);
        const { record } = await page();
        await record(RUN);
        expect(mockFetch).not.toHaveBeenCalled();
    });
});
