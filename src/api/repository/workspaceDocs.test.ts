import { createWorkspace, createWorkspaceDoc, deleteWorkspace, deleteWorkspaceDoc, DOCUMENT_TABLE, getWorkspaceContents, getWorkspaceDoc, listWorkspaceDocs, moveWorkspace, moveWorkspaceDoc, renameWorkspace, renameWorkspaceDoc, restoreWorkspaceDoc, saveWorkspaceDoc } from './workspaceDocs';

const mockRequest = jest.fn();
let mockAccount = 'sys';
jest.mock('../core', () => ({ __esModule: true, default: (aConfig: unknown) => mockRequest(aConfig) }));
jest.mock('@/utils', () => ({ generateUUID: () => 'new-id', getUserName: () => mockAccount }));

const DOC = { id: 'd1', name: 'daily.sql', kind: 'sql', version: 3, updated: 0 };
const rows = (...aRows: unknown[][]) => ({ success: true, data: { rows: aRows } });
const done = { success: true, reason: 'ok' };
const refused = (aReason: string) => ({ status: 500, data: { success: false, reason: aReason } });
const HISTORY = rows([4, 'daily.sql', 'sql', 'restore', 1, 2_000_000], [3, 'daily.sql', 'sql', 'save', null, 1_000_000]);

/** Answers each statement by what it says; `latest` is given one at a time, the last one again and again. */
const TYPES: Record<string, number> = { VARCHAR: 5, INTEGER: 8, DATETIME: 6, SHORT: 4, TEXT: 49 };
const COLUMNS = rows(...DOCUMENT_TABLE.columns.map(({ name, type }) => [name, TYPES[/^\w+/.exec(type)![0]], Number(/\d+/.exec(type)?.[0] ?? 8)]));
const INDEXES = rows(['_NEO_WORKSPACE_UX1', 'DOC_ID'], ['_NEO_WORKSPACE_UX1', 'REVISION']);
const server = ({ latest = [3], insert = done, table = rows([7]), list = rows(), history = HISTORY, content = rows(['SELECT 1;']), columns = COLUMNS, create = done, workspace = 'w1', spaces = rows() }: Record<string, any> = {}) => {
    const sLatest = [...latest];
    let sMade = false;
    mockRequest.mockImplementation(async (aConfig: any) => {
        const sSql = sqlOf(aConfig);
        if (sSql.includes('WHERE IS_LATEST = 1')) return list;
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
        if (sSql.startsWith('SELECT COUNT(*)')) return rows([9]);
        if (sSql.endsWith("WHERE KIND = 'workspace'")) return spaces;
        if (sSql.startsWith('SELECT WORKSPACE_ID')) return rows([workspace]);
        return history;
    });
};
const sqlOf = ({ url, data }: any): string => data?.q ?? decodeURIComponent(url.split('?q=')[1]);
const statements = () => mockRequest.mock.calls.map(([aConfig]) => sqlOf(aConfig));
const writes = () => statements().filter((aSql) => !aSql.startsWith('SELECT'));

beforeEach(() => {
    mockRequest.mockReset();
    mockAccount = 'sys';
});

describe('the list', () => {
    it('is empty, and makes no table, before the first document', async () => {
        server({ table: rows() });
        await expect(listWorkspaceDocs()).resolves.toEqual({ ok: true, data: { docs: [], workspaces: [{ id: 'default' }] } });
        expect(statements()).toHaveLength(1);
    });

    it('is newest first and takes the higher of two rows marked latest', async () => {
        server({ list: rows(['a', 2, 'a.sql', 'sql', 5_000_000], ['b', 1, 'b.tql', 'tql', 9_000_000], ['a', 1, 'a.sql', 'sql', 1_000_000]) });
        const sResult = await listWorkspaceDocs();
        expect(sResult.ok && sResult.data.docs.map(({ id, version, updated }) => [id, version, updated])).toEqual([
            ['b', 1, 9],
            ['a', 2, 5],
        ]);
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
        server({ table: rows(), history: refused('Table _NEO_WORKSPACE does not exist.') });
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
        await expect(create("it's.sql", 'sql', "SELECT 'C:\\temp';\n", 'default')).resolves.toMatchObject({ ok: true });
        const [sTable, sIndex, sInsert] = writes();
        expect(sTable).toMatch(/^CREATE TABLE IF NOT EXISTS MACHBASEDB\.SYS\._NEO_WORKSPACE /);
        expect(sIndex).toMatch(/^CREATE UNIQUE INDEX IF NOT EXISTS .*\(DOC_ID, REVISION\)$/);
        expect(sInsert).toContain("VALUES ('new-id', 1, 'it''s.sql', 'sql', 'save', NULL, SYSDATE, ");
        expect(mockRequest.mock.calls.filter(([aConfig]) => aConfig.method === 'POST')).toHaveLength(3);
        // the next one is only put in
        mockRequest.mockClear();
        await create('b.sql', 'sql', 'x', 'default');
        expect(statements()[0]).toMatch(/^INSERT/);
    });

    it('is kept in the table of the account signed in, looked for again when another signs in on the same page', async () => {
        const create = await page();
        for (const sAccount of ['amy', 'bob']) {
            mockAccount = sAccount;
            mockRequest.mockClear();
            server({ table: rows() });
            await expect(create('a.sql', 'sql', 'x', 'default')).resolves.toMatchObject({ ok: true });
            const sOwn = `MACHBASEDB.${sAccount.toUpperCase()}._NEO_WORKSPACE`;
            expect(statements()[0]).toContain(`MU.NAME = '${sAccount.toUpperCase()}' AND MT.NAME = '_NEO_WORKSPACE'`);
            expect(writes()).toHaveLength(3);
            expect(writes().every((aSql) => aSql.includes(sOwn))).toBe(true);
        }
    });

    it('says at which step its table could not be made; a save that failed by itself has none', async () => {
        const create = await page();
        server({ table: rows(), create: refused('disk is full') });
        await expect(create('a.sql', 'sql', 'x', 'default')).resolves.toMatchObject({ cause: 'failed', reason: 'disk is full', setup: { failure: { at: 1, cause: 'refused' } } });
        server({ columns: rows(['DOC_ID', 5, 36]) });
        await expect(create('a.sql', 'sql', 'x', 'default')).resolves.toMatchObject({ cause: 'failed', setup: { failure: { at: 3, cause: 'shape' } } });
        expect(writes().some((aSql) => aSql.startsWith('INSERT'))).toBe(false);
        server({ insert: refused('disk is full') });
        await expect(create('a.sql', 'sql', 'x', 'default')).resolves.toEqual({ ok: false, cause: 'failed', reason: 'disk is full' });
    });

    it('over 512 KiB is not sent', async () => {
        server();
        const sBig = '가'.repeat(180_000);
        await expect(createWorkspaceDoc('a.sql', 'sql', sBig, 'default')).resolves.toMatchObject({ ok: false, cause: 'failed' });
        await expect(saveWorkspaceDoc(DOC, sBig)).resolves.toMatchObject({ ok: false, cause: 'failed' });
        expect(mockRequest).not.toHaveBeenCalled();
    });

    it('with a name the table would cut is not sent', async () => {
        server();
        const sLong = `${'가'.repeat(84)}.sql`;
        await expect(createWorkspaceDoc(sLong, 'sql', 'x', 'default')).resolves.toMatchObject({ ok: false, cause: 'failed', reason: 'This name is too long.' });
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
        expect(sInsert).toContain("VALUES ('d1', 4, 'daily.sql', 'sql', 'save', NULL, SYSDATE, 'SELECT 2;', 1, 'w1')");
        expect(sUpdate).toBe("UPDATE MACHBASEDB.SYS._NEO_WORKSPACE SET IS_LATEST = 0 WHERE DOC_ID = 'd1' AND REVISION <= 3 AND IS_LATEST = 1");
        expect(sRest).toEqual([]);
    });

    it('of a restore is copied from the version asked for', async () => {
        server({ latest: [3, 4] });
        await restoreWorkspaceDoc(DOC, 1);
        expect(writes()[0]).toContain("SELECT DOC_ID, 4, 'daily.sql', KIND, 'restore', REVISION, SYSDATE, CONTENT, 1, WORKSPACE_ID FROM");
        expect(writes()[0]).toMatch(/REVISION = 1$/);
    });

    it('of a new name is copied from the latest, without a version it came from', async () => {
        server({ latest: [3, 4] });
        await renameWorkspaceDoc(DOC, "o'k.sql");
        // the server refuses a bare NULL in the SELECT that fills the row (MACHCLI-ERR-2042)
        expect(writes()[0]).toContain(
            "(DOC_ID, REVISION, NAME, KIND, ACTION, CREATED_AT, CONTENT, IS_LATEST, WORKSPACE_ID) SELECT DOC_ID, 4, 'o''k.sql', KIND, 'rename', SYSDATE, CONTENT, 1, WORKSPACE_ID FROM",
        );
        expect(writes()[0]).toMatch(/REVISION = 3$/);
    });

    it('drops what is past the 24 kept', async () => {
        server({ latest: [30, 31] });
        await saveWorkspaceDoc({ ...DOC, version: 30 }, 'x');
        expect(writes()[2]).toBe("DELETE FROM MACHBASEDB.SYS._NEO_WORKSPACE WHERE DOC_ID = 'd1' AND REVISION <= 7");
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
        await expect(createWorkspaceDoc('a.sql', 'sql', 'x', 'default')).resolves.toMatchObject({ cause: 'unread' });
        server({ insert: refused('disk is full') });
        await expect(createWorkspaceDoc('a.sql', 'sql', 'x', 'default')).resolves.toMatchObject({ cause: 'failed' });
    });

    it('preserves code no-response on first create and save without probing completion via SELECT', async () => {
        const sNetworkDrop = Object.assign(new Error('Network Error'), { name: 'AxiosError' });
        let create!: typeof createWorkspaceDoc;
        await jest.isolateModulesAsync(async () => {
            create = (await import('./workspaceDocs')).createWorkspaceDoc;
        });
        server({ table: rows(), insert: sNetworkDrop });
        await expect(create('first.studio', 'analysis', '{}', 'default')).resolves.toMatchObject({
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
    expect(writes().at(-1)).toMatch(/^DELETE FROM MACHBASEDB\.SYS\._NEO_WORKSPACE WHERE DOC_ID = 'd1'/);
    // a version saved in between keeps the document
    server({ latest: [3, 4] });
    await expect(deleteWorkspaceDoc('d1', 3)).resolves.toMatchObject({ cause: 'conflict' });
});

describe('workspaces', () => {
    /** A page of its own: which columns the table has is remembered. */
    const page = async () => {
        let sModule!: typeof import('./workspaceDocs');
        await jest.isolateModulesAsync(async () => {
            sModule = await import('./workspaceDocs');
        });
        return sModule;
    };
    const OLD = rows(...COLUMNS.data.rows.filter(([aName]) => aName !== 'WORKSPACE_ID'));
    const space = (aId: string, aName: string, aAction = 'save', aAt = 1, aParent: string | null = null) => [aId, 1, aName, 'workspace', aAt, aAction, aParent];
    const folder = (aId: string, aName: string, aParent: string) => space(aId, aName, 'save', 1, aParent);
    const doc = (aId: string, aVersion: number, aWorkspace: string | null) => [aId, aVersion, `${aId}.sql`, 'sql', 5_000_000, 'save', aWorkspace];
    const listed = async () => {
        const sResult = await listWorkspaceDocs();
        if (!sResult.ok) throw new Error(sResult.reason);
        return { workspaces: sResult.data.workspaces, docs: sResult.data.docs.map(({ id, workspace }) => `${id}@${workspace}`) };
    };

    it('are the default one first and then the oldest; its name is its own only once it was renamed', async () => {
        server({ list: rows(space('w2', 'B', 'save', 9), space('w1', 'A', 'rename', 3), space('default', 'default'), doc('a', 1, 'w1'), doc('b', 1, null)) });
        await expect(listed()).resolves.toEqual({ workspaces: [{ id: 'default' }, { id: 'w1', name: 'A' }, { id: 'w2', name: 'B' }], docs: ['a@w1', 'b@default'] });
        server({ list: rows(space('default', 'Line A', 'rename')) });
        await expect(listed()).resolves.toMatchObject({ workspaces: [{ id: 'default', name: 'Line A' }] });
    });

    it('have the default one back for what is in one that is gone, and not without', async () => {
        server({ list: rows(space('w1', 'A'), doc('a', 1, 'gone')) });
        await expect(listed()).resolves.toEqual({ workspaces: [{ id: 'default' }, { id: 'w1', name: 'A' }], docs: ['a@default'] });
        server({ list: rows(space('w1', 'A'), doc('a', 1, 'w1')) });
        await expect(listed()).resolves.toMatchObject({ workspaces: [{ id: 'w1', name: 'A' }] });
    });

    it('are the default one alone in a table made before them, which is read, and saved to, as it is', async () => {
        const sPage = await page();
        server({ columns: OLD, list: rows(['a', 1, 'a.sql', 'sql', 1, 'save']), latest: [3, 4] });
        await expect(sPage.listWorkspaceDocs()).resolves.toMatchObject({ data: { workspaces: [{ id: 'default' }], docs: [{ id: 'a', workspace: 'default' }] } });
        await expect(sPage.saveWorkspaceDoc(DOC, 'x')).resolves.toMatchObject({ ok: true, data: { workspace: 'default' } });
        await sPage.restoreWorkspaceDoc(DOC, 1);
        expect(statements().some((aSql) => aSql.includes('WORKSPACE_ID'))).toBe(false);
    });

    it('add their column to such a table; refused, a document is saved without and no workspace is made', async () => {
        const sPage = await page();
        let sColumns = OLD;
        server({});
        const sAnswer = mockRequest.getMockImplementation()!;
        mockRequest.mockImplementation(async (aConfig: any) => {
            if (sqlOf(aConfig).startsWith('ALTER')) sColumns = COLUMNS;
            return sqlOf(aConfig).includes('M$SYS_COLUMNS') ? sColumns : sAnswer(aConfig);
        });
        await expect(sPage.createWorkspace('Line B')).resolves.toEqual({ ok: true, data: { id: 'new-id', name: 'Line B' } });
        const [sAlter, sDefault, sNew] = writes();
        expect(sAlter).toBe('ALTER TABLE MACHBASEDB.SYS._NEO_WORKSPACE ADD COLUMN (WORKSPACE_ID VARCHAR(36))');
        expect(sDefault).toContain("VALUES ('default', 1, 'default', 'workspace', 'save', SYSDATE, 1)");
        expect(sNew).toContain("VALUES ('new-id', 1, 'Line B', 'workspace', 'save', SYSDATE, 1)");

        const sRefused = await page();
        mockRequest.mockClear();
        server({ columns: OLD });
        await expect(sRefused.createWorkspace('Line B')).resolves.toMatchObject({ ok: false, code: 'no-workspaces' });
        await expect(sRefused.createWorkspaceDoc('a.sql', 'sql', 'x', 'default')).resolves.toMatchObject({ ok: true });
        expect(writes().filter((aSql) => aSql.startsWith('INSERT'))).toEqual([expect.not.stringContaining('WORKSPACE_ID')]);
    });

    it('do not get the default one back once it was deleted', async () => {
        server({ spaces: rows(['w1']) });
        await expect(createWorkspace('Line C')).resolves.toMatchObject({ ok: true });
        expect(writes().filter((aSql) => aSql.startsWith('INSERT'))).toHaveLength(1);
    });

    it('take a document made in them, and one moved with all its versions', async () => {
        server({});
        await createWorkspaceDoc('a.sql', 'sql', 'x', 'w2');
        expect(writes().at(-1)).toMatch(/IS_LATEST, WORKSPACE_ID\) VALUES .*, 1, 'w2'\)$/);
        mockRequest.mockClear();
        await expect(moveWorkspaceDoc('d1', 'w2')).resolves.toMatchObject({ ok: true });
        expect(writes()).toEqual(["UPDATE MACHBASEDB.SYS._NEO_WORKSPACE SET WORKSPACE_ID = 'w2' WHERE DOC_ID = 'd1'"]);
        server({ latest: [null] });
        await expect(moveWorkspaceDoc('d1', 'w2')).resolves.toMatchObject({ cause: 'missing' });
    });

    it('take a new name in their own row, which the default one is given then', async () => {
        server({ spaces: rows() });
        await expect(renameWorkspace('default', "o'k")).resolves.toMatchObject({ ok: true });
        expect(writes().at(-2)).toContain("VALUES ('default', 1,");
        expect(writes().at(-1)).toBe("UPDATE MACHBASEDB.SYS._NEO_WORKSPACE SET NAME = 'o''k', ACTION = 'rename' WHERE DOC_ID = 'default' AND KIND = 'workspace'");
        await expect(renameWorkspace('w9', 'x')).resolves.toMatchObject({ cause: 'missing' });
    });

    it('go with the documents the caller knows of, and no others', async () => {
        const list = rows(space('w1', 'A'), space('w2', 'B'), doc('a', 2, 'w1'), doc('b', 1, 'w2'));
        server({ list });
        await expect(getWorkspaceContents('w1')).resolves.toMatchObject({ data: { docs: [{ id: 'a', version: 2 }], versions: 9 } });
        for (const sKnown of [[], [{ id: 'a', version: 1 }]]) await expect(deleteWorkspace('w1', sKnown)).resolves.toMatchObject({ cause: 'conflict' });
        // one saved while it goes keeps the workspace
        await expect(deleteWorkspace('w1', [{ id: 'a', version: 2 }])).resolves.toMatchObject({ cause: 'conflict' });
        expect(writes()).toEqual(["DELETE FROM MACHBASEDB.SYS._NEO_WORKSPACE WHERE DOC_ID IN ('a')"]);

        mockRequest.mockClear();
        const sAnswer = mockRequest.getMockImplementation()!;
        let sIsGone = false;
        mockRequest.mockImplementation(async (aConfig: any) => {
            sIsGone ||= sqlOf(aConfig).startsWith('DELETE');
            return sIsGone && sqlOf(aConfig).includes('IS_LATEST = 1') ? rows(space('w1', 'A'), space('w2', 'B')) : sAnswer(aConfig);
        });
        await expect(deleteWorkspace('w1', [{ id: 'a', version: 2 }])).resolves.toMatchObject({ ok: true });
        expect(writes().at(-1)).toBe("DELETE FROM MACHBASEDB.SYS._NEO_WORKSPACE WHERE DOC_ID IN ('w1') AND KIND = 'workspace'");
    });

    it('keep the last one', async () => {
        server({ list: rows(space('w1', 'A')) });
        await expect(deleteWorkspace('w1', [])).resolves.toMatchObject({ cause: 'conflict' });
        expect(writes()).toEqual([]);
    });

    it('are each followed by the folders in them, by name; one whose place is gone is in the default one', async () => {
        server({ list: rows(folder('f2', 'Old 10', 'f1'), folder('f3', 'Old 9', 'f1'), folder('f4', 'Lost', 'gone'), space('w1', 'A'), folder('f1', 'Checks', 'w1'), doc('a', 1, 'f2')) });
        await expect(listed()).resolves.toEqual({
            workspaces: [
                { id: 'default' },
                { id: 'f4', name: 'Lost', parent: 'default' },
                { id: 'w1', name: 'A' },
                { id: 'f1', name: 'Checks', parent: 'w1' },
                { id: 'f3', name: 'Old 9', parent: 'f1' },
                { id: 'f2', name: 'Old 10', parent: 'f1' },
            ],
            docs: ['a@f2'],
        });
    });

    it('have a folder made in them, or in a folder that is still there', async () => {
        server({ spaces: rows(['w1']) });
        await expect(createWorkspace('Checks', 'w1')).resolves.toEqual({ ok: true, data: { id: 'new-id', name: 'Checks', parent: 'w1' } });
        expect(writes().at(-1)).toBe(
            "INSERT INTO MACHBASEDB.SYS._NEO_WORKSPACE (DOC_ID, REVISION, NAME, KIND, ACTION, CREATED_AT, IS_LATEST, WORKSPACE_ID) VALUES ('new-id', 1, 'Checks', 'workspace', 'save', SYSDATE, 1, 'w1')",
        );
        mockRequest.mockClear();
        await expect(createWorkspace('Checks', 'gone')).resolves.toMatchObject({ ok: false, cause: 'missing' });
        expect(writes().filter((aSql) => aSql.startsWith('INSERT'))).toEqual([]);
        // the default one, seen though it has no row yet
        await createWorkspace('Checks', 'default');
        expect(writes().filter((aSql) => aSql.startsWith('INSERT'))).toEqual([expect.stringContaining("VALUES ('default', 1,"), expect.stringMatching(/'default'\)$/)]);
    });

    it('have a folder moved to them by its own row alone, while both are there', async () => {
        server({ spaces: rows(['w1'], ['f1']) });
        await expect(moveWorkspace('f1', 'w1')).resolves.toEqual({ ok: true, data: undefined });
        expect(writes()).toEqual(["UPDATE MACHBASEDB.SYS._NEO_WORKSPACE SET WORKSPACE_ID = 'w1' WHERE DOC_ID = 'f1' AND KIND = 'workspace'"]);
        mockRequest.mockClear();
        await expect(moveWorkspace('f1', 'gone')).resolves.toMatchObject({ cause: 'missing' });
        await expect(moveWorkspace('gone', 'w1')).resolves.toMatchObject({ cause: 'missing' });
        expect(writes()).toEqual([]);
        // the default one is given its row
        await moveWorkspace('f1', 'default');
        expect(writes()).toEqual([expect.stringMatching(/^INSERT .*'default', 1,/), expect.stringMatching(/^UPDATE .*'default' WHERE DOC_ID = 'f1'/)]);
    });

    it('show folders that two windows put in each other', async () => {
        server({ list: rows(space('w1', 'A'), folder('f1', 'B', 'f2'), folder('f2', 'C', 'f1'), doc('a', 1, 'f2')) });
        await expect(listed()).resolves.toEqual({
            workspaces: [{ id: 'default' }, { id: 'f1', name: 'B', parent: 'default' }, { id: 'f2', name: 'C', parent: 'f1' }, { id: 'w1', name: 'A' }],
            docs: ['a@f2'],
        });
    });

    it('go with their folders and all that is in those', async () => {
        const sFolders = [space('w1', 'A'), folder('f1', 'Checks', 'w1'), folder('f2', 'Old', 'f1')];
        server({ list: rows(...sFolders, doc('a', 2, 'f2')) });
        await expect(getWorkspaceContents('w1')).resolves.toMatchObject({ data: { docs: [{ id: 'a' }], folders: 2 } });
        // the last workspace stays; a folder in it does not have to
        await expect(deleteWorkspace('w1', [{ id: 'a', version: 2 }])).resolves.toMatchObject({ cause: 'conflict' });
        await expect(deleteWorkspace('f1', [])).resolves.toMatchObject({ cause: 'conflict' });
        expect(writes()).toEqual([]);
        server({ list: rows(...sFolders) });
        await expect(deleteWorkspace('f1', [])).resolves.toMatchObject({ ok: true });
        expect(writes()).toEqual(["DELETE FROM MACHBASEDB.SYS._NEO_WORKSPACE WHERE DOC_ID IN ('f1', 'f2') AND KIND = 'workspace'"]);
    });
});
