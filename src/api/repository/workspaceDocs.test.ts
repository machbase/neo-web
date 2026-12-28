import { createWorkspaceDoc, deleteWorkspaceDoc, DOCUMENT_TABLE, getWorkspaceDoc, listWorkspaceDocs, renameWorkspaceDoc, restoreWorkspaceDoc, saveWorkspaceDoc } from './workspaceDocs';

const mockRequest = jest.fn();
jest.mock('../core', () => ({ __esModule: true, default: (aConfig: unknown) => mockRequest(aConfig) }));
jest.mock('@/utils', () => ({ generateUUID: () => 'new-id', getUserName: () => 'sys' }));

const DOC = { id: 'd1', name: 'daily.sql', kind: 'sql', version: 3, updated: 0 };
const rows = (...aRows: unknown[][]) => ({ success: true, data: { rows: aRows } });
const done = { success: true, reason: 'ok' };
const refused = (aReason: string) => ({ status: 500, data: { success: false, reason: aReason } });
const HISTORY = rows([4, 'daily.sql', 'sql', 'restore', 1, 'SYS', 2_000_000], [3, 'daily.sql', 'sql', 'save', null, 'SYS', 1_000_000]);

/** Answers each statement by what it says; `latest` is given one at a time, the last one again and again. */
const TYPES: Record<string, number> = { VARCHAR: 5, INTEGER: 8, DATETIME: 6, SHORT: 4, TEXT: 49 };
const COLUMNS = rows(...DOCUMENT_TABLE.columns.map(({ name, type }) => [name, TYPES[/^\w+/.exec(type)![0]], Number(/\d+/.exec(type)?.[0] ?? 8)]));
const INDEXES = rows(['_NEO_WS_REVISION_UX1', 'DOC_ID'], ['_NEO_WS_REVISION_UX1', 'REVISION']);
const server = ({ latest = [3], insert = done, table = rows([7]), list = rows(), history = HISTORY, content = rows(['SELECT 1;']), columns = COLUMNS, create = done }: Record<string, any> = {}) => {
    const sLatest = [...latest];
    let sMade = false;
    mockRequest.mockImplementation(async (aConfig: any) => {
        const sSql = sqlOf(aConfig);
        if (sSql.includes('IS_LATEST = 1 OR')) return list;
        // nothing is shared or published here: see workspaceShares.test
        if (sSql.includes('_NEO_WS_ACCESS')) return rows();
        if (sSql.includes("ACTION = 'publish'")) return rows([null]);
        if (sSql.startsWith('INSERT')) return insert;
        if (sSql.startsWith('CREATE TABLE')) {
            sMade = create === done;
            return create;
        }
        if (!sSql.startsWith('SELECT')) return done;
        if (sSql.includes('M$SYS_TABLES')) return sMade ? rows([7, 1]) : table;
        if (sSql.includes('M$SYS_COLUMNS')) return columns;
        if (sSql.includes('M$SYS_INDEXES')) return INDEXES;
        if (sSql.includes('MAX(')) return rows([sLatest.length > 1 ? sLatest.shift() : sLatest[0]]);
        if (sSql.startsWith('SELECT CONTENT')) return content;
        return history;
    });
};
const sqlOf = ({ url, data }: any): string => data?.q ?? decodeURIComponent(url.split('?q=')[1]);
const statements = () => mockRequest.mock.calls.map(([aConfig]) => sqlOf(aConfig));
const writes = () => statements().filter((aSql) => !aSql.startsWith('SELECT'));

beforeEach(() => mockRequest.mockReset());

describe('the list', () => {
    it('is empty, and makes no table, before the first document', async () => {
        server({ table: rows() });
        await expect(listWorkspaceDocs()).resolves.toEqual({ ok: true, data: [] });
        expect(statements()).toHaveLength(1);
    });

    it('is newest first and takes the higher of two rows marked latest', async () => {
        server({ list: rows(['a', 2, 'a.sql', 'sql', 5_000_000], ['b', 1, 'b.tql', 'tql', 9_000_000], ['a', 1, 'a.sql', 'sql', 1_000_000]) });
        const sResult = await listWorkspaceDocs();
        expect(sResult.ok && sResult.data.map(({ id, version, updated }) => [id, version, updated])).toEqual([
            ['b', 1, 9],
            ['a', 2, 5],
        ]);
    });

    it('tells the version published last, wherever it stands', async () => {
        server({
            list: rows(['now', 3, 'now.sql', 'sql', 3_000_000, 'publish'], ['then', 2, 'old.sql', 'sql', 1_000_000, 'publish'], ['then', 1, 'old.sql', 'sql', 500_000, 'publish'], ['then', 5, 'then.sql', 'sql', 2_000_000, 'save'], ['never', 1, 'never.sql', 'sql', 1_000_000, 'save']),
        });
        const sResult = await listWorkspaceDocs();
        expect(sResult.ok && sResult.data.map(({ name, version, published }) => [name, version, published])).toEqual([
            ['now.sql', 3, 3],
            ['then.sql', 5, 2],
            ['never.sql', 1, undefined],
        ]);
        expect(statements().filter((aSql) => aSql.includes('_NEO_WS_REVISION') && !aSql.includes('M$SYS'))).toHaveLength(1);
    });

    it('fails with the reason of the server or of the connection', async () => {
        server({ table: refused('Session closed') });
        await expect(listWorkspaceDocs()).resolves.toEqual({ ok: false, cause: 'failed', reason: 'Session closed' });
        mockRequest.mockResolvedValue(Object.assign(new Error('Network Error'), { name: 'AxiosError' }));
        await expect(listWorkspaceDocs()).resolves.toMatchObject({ cause: 'failed', reason: 'Network Error' });
    });

    it('leaves a cancelled request to the caller', async () => {
        mockRequest.mockRejectedValue(new Error('canceled'));
        await expect(listWorkspaceDocs()).rejects.toThrow('canceled');
    });
});

describe('a document', () => {
    it('comes with its versions and the content of the latest', async () => {
        server();
        await expect(getWorkspaceDoc('d1')).resolves.toMatchObject({
            ok: true,
            data: { version: 4, content: 'SELECT 1;', updated: 2, changes: [{ revision: 4, action: 'restore', source: 1 }, { revision: 3, source: undefined }] },
        });
    });

    it('is missing when the table is not there, and failed when that cannot be told', async () => {
        server({ table: rows(), history: refused('Table _NEO_WS_REVISION does not exist.') });
        await expect(getWorkspaceDoc('d1')).resolves.toMatchObject({ ok: false, cause: 'missing' });
        server({ history: refused('Out of memory.') });
        await expect(getWorkspaceDoc('d1')).resolves.toMatchObject({ ok: false, cause: 'failed', reason: 'Out of memory.' });
    });

    it('is missing without rows, and has an empty text for NULL', async () => {
        server({ history: rows() });
        await expect(getWorkspaceDoc('d1')).resolves.toMatchObject({ ok: false, cause: 'missing' });
        server({ content: rows([null]) });
        await expect(getWorkspaceDoc('d1')).resolves.toMatchObject({ ok: true, data: { content: '' } });
    });

    /** A fresh page: the table was not looked at yet. */
    const page = async () => {
        let sModule!: typeof import('./workspaceDocs');
        await jest.isolateModulesAsync(async () => {
            sModule = await import('./workspaceDocs');
        });
        return sModule.createWorkspaceDoc;
    };

    it('is made at v1 after the table and its index, its text sent in the body as it is', async () => {
        server({ table: rows() });
        const create = await page();
        await expect(create("it's.sql", 'sql', "SELECT 'C:\\temp';\n")).resolves.toMatchObject({ ok: true });
        const [sTable, sIndex, sInsert] = writes();
        expect(sTable).toMatch(/^CREATE TABLE IF NOT EXISTS MACHBASEDB\.SYS\._NEO_WS_REVISION /);
        expect(sIndex).toMatch(/^CREATE UNIQUE INDEX IF NOT EXISTS .*\(DOC_ID, REVISION\)$/);
        expect(sInsert).toContain("VALUES ('new-id', 1, 'it''s.sql', 'sql', 'save', NULL, 'SYS', SYSDATE, ");
        expect(mockRequest.mock.calls.filter(([aConfig]) => aConfig.method === 'POST')).toHaveLength(3);
        // the next one is only put in
        mockRequest.mockClear();
        await create('b.sql', 'sql', 'x');
        expect(statements()[0]).toMatch(/^INSERT/);
    });

    it('says at which step its table could not be made; a save that failed by itself has none', async () => {
        const create = await page();
        server({ table: rows(), create: refused('disk is full') });
        await expect(create('a.sql', 'sql', 'x')).resolves.toMatchObject({ cause: 'failed', reason: 'disk is full', setup: { failure: { at: 1, cause: 'refused' } } });
        server({ columns: rows(['DOC_ID', 5, 36]) });
        await expect(create('a.sql', 'sql', 'x')).resolves.toMatchObject({ cause: 'failed', setup: { failure: { at: 3, cause: 'shape' } } });
        expect(writes().some((aSql) => aSql.startsWith('INSERT'))).toBe(false);
        server({ insert: refused('disk is full') });
        await expect(create('a.sql', 'sql', 'x')).resolves.toEqual({ ok: false, cause: 'failed', reason: 'disk is full' });
    });

    it('over 512 KiB is not sent', async () => {
        server();
        const sBig = '가'.repeat(180_000);
        await expect(createWorkspaceDoc('a.sql', 'sql', sBig)).resolves.toMatchObject({ ok: false, cause: 'failed' });
        await expect(saveWorkspaceDoc(DOC, sBig)).resolves.toMatchObject({ ok: false, cause: 'failed' });
        expect(mockRequest).not.toHaveBeenCalled();
    });

    it('with a name the table would cut is not sent', async () => {
        server();
        const sLong = `${'가'.repeat(84)}.sql`;
        await expect(createWorkspaceDoc(sLong, 'sql', 'x')).resolves.toMatchObject({ ok: false, cause: 'failed', reason: 'This name is too long.' });
        await expect(renameWorkspaceDoc(DOC, sLong)).resolves.toMatchObject({ ok: false, cause: 'failed', reason: 'This name is too long.' });
        expect(mockRequest).not.toHaveBeenCalled();
        server({ latest: [3, 4] });
        await expect(renameWorkspaceDoc(DOC, `${'가'.repeat(83)}.sql`)).resolves.toMatchObject({ ok: true });
    });
});

describe('the next version', () => {
    it('is put in before the older one stops being the latest', async () => {
        server({ latest: [3, 4] });
        await expect(saveWorkspaceDoc(DOC, 'SELECT 2;')).resolves.toMatchObject({ ok: true });
        const [sInsert, sUpdate, ...sRest] = writes();
        expect(sInsert).toContain("VALUES ('d1', 4, 'daily.sql', 'sql', 'save', NULL, 'SYS', SYSDATE, 'SELECT 2;', 1)");
        expect(sUpdate).toBe("UPDATE MACHBASEDB.SYS._NEO_WS_REVISION SET IS_LATEST = 0 WHERE DOC_ID = 'd1' AND REVISION <= 3 AND IS_LATEST = 1");
        expect(sRest).toEqual([]);
    });

    it('of a restore is copied from the version asked for', async () => {
        server({ latest: [3, 4] });
        await restoreWorkspaceDoc(DOC, 1);
        expect(writes()[0]).toContain("SELECT DOC_ID, 4, 'daily.sql', KIND, 'restore', REVISION, 'SYS', SYSDATE, CONTENT, 1 FROM");
        expect(writes()[0]).toMatch(/REVISION = 1$/);
    });

    it('of a new name is copied from the latest, without a version it came from', async () => {
        server({ latest: [3, 4] });
        await renameWorkspaceDoc(DOC, "o'k.sql");
        // the server refuses a bare NULL in the SELECT that fills the row (MACHCLI-ERR-2042)
        expect(writes()[0]).toContain(
            "(DOC_ID, REVISION, NAME, KIND, ACTION, AUTHOR, CREATED_AT, CONTENT, IS_LATEST) SELECT DOC_ID, 4, 'o''k.sql', KIND, 'rename', 'SYS', SYSDATE, CONTENT, 1 FROM",
        );
        expect(writes()[0]).toMatch(/REVISION = 3$/);
    });

    it('drops what is past the 24 kept', async () => {
        server({ latest: [30, 31] });
        await saveWorkspaceDoc({ ...DOC, version: 30 }, 'x');
        expect(writes()[2]).toBe("DELETE FROM MACHBASEDB.SYS._NEO_WS_REVISION WHERE DOC_ID = 'd1' AND REVISION <= 7");
    });

    it('is a conflict, writing nothing, when a newer one is there; missing when the document is gone', async () => {
        server({ latest: [5] });
        await expect(saveWorkspaceDoc(DOC, 'x')).resolves.toMatchObject({ cause: 'conflict' });
        server({ latest: [null] });
        await expect(saveWorkspaceDoc(DOC, 'x')).resolves.toMatchObject({ cause: 'missing' });
        expect(writes()).toEqual([]);
    });

    it('refused is a conflict only when someone took its number, whatever the reason says', async () => {
        server({ latest: [3, 4], insert: refused('anything') });
        await expect(saveWorkspaceDoc(DOC, 'x')).resolves.toMatchObject({ cause: 'conflict' });
        server({ latest: [3], insert: refused('The key already exists in the unique index.') });
        await expect(saveWorkspaceDoc(DOC, 'x')).resolves.toMatchObject({ cause: 'failed' });
        expect(writes().every((aSql) => aSql.startsWith('INSERT'))).toBe(true);
    });

    it('that is in is not a failed save when what follows it fails', async () => {
        server({ latest: [3, 4], history: refused('Session closed') });
        await expect(saveWorkspaceDoc(DOC, 'x')).resolves.toEqual({ ok: false, cause: 'unread', reason: 'Session closed' });
        await expect(createWorkspaceDoc('a.sql', 'sql', 'x')).resolves.toMatchObject({ cause: 'unread' });
        server({ insert: refused('disk is full') });
        await expect(createWorkspaceDoc('a.sql', 'sql', 'x')).resolves.toMatchObject({ cause: 'failed' });
    });

    it('preserves code no-response on first create and save without probing completion via SELECT', async () => {
        const sNetworkDrop = Object.assign(new Error('Network Error'), { name: 'AxiosError' });
        let create!: typeof createWorkspaceDoc;
        await jest.isolateModulesAsync(async () => {
            create = (await import('./workspaceDocs')).createWorkspaceDoc;
        });
        server({ table: rows(), insert: sNetworkDrop });
        await expect(create('first.studio', 'analysis', '{}')).resolves.toMatchObject({
            ok: false,
            cause: 'failed',
            code: 'no-response',
        });

        mockRequest.mockClear();
        server({ latest: [3, 4], insert: sNetworkDrop });
        const sInsertDrop = await saveWorkspaceDoc(DOC, 'SELECT 2;');
        expect(sInsertDrop).toMatchObject({
            ok: false,
            cause: 'failed',
            code: 'no-response',
        });
        expect(!sInsertDrop.ok && sInsertDrop.beforeWrite).toBeUndefined();
        // Must only read latest once before INSERT, never probe MAX(REVISION) after an uncertain write
        expect(statements().filter((aSql) => aSql.includes('MAX('))).toHaveLength(1);

        // Pre-check SELECT MAX(REVISION) failure happens before any INSERT and marks beforeWrite: true
        mockRequest.mockClear();
        mockRequest.mockResolvedValueOnce(sNetworkDrop);
        await expect(saveWorkspaceDoc(DOC, 'SELECT 3;')).resolves.toMatchObject({
            ok: false,
            cause: 'failed',
            code: 'no-response',
            beforeWrite: true,
        });
        expect(writes()).toEqual([]);
    });

    it('of a restore copies nothing when that version is no longer kept', async () => {
        server({ latest: [3] });
        await expect(restoreWorkspaceDoc(DOC, 1)).resolves.toMatchObject({ cause: 'missing' });
        expect(writes()).toHaveLength(1);
    });
});

it('deletes a document only at the version the caller knows', async () => {
    server({ latest: [5] });
    await expect(deleteWorkspaceDoc('d1', 3)).resolves.toMatchObject({ cause: 'conflict' });
    expect(writes()).toEqual([]);
    server({ latest: [3, null] });
    await expect(deleteWorkspaceDoc('d1', 3)).resolves.toMatchObject({ ok: true });
    expect(writes().at(-1)).toMatch(/^DELETE FROM MACHBASEDB\.SYS\._NEO_WS_REVISION WHERE DOC_ID = 'd1'/);
    // a version saved in between keeps the document
    server({ latest: [3, 4] });
    await expect(deleteWorkspaceDoc('d1', 3)).resolves.toMatchObject({ cause: 'conflict' });
});
