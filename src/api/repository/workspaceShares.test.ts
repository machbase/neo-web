import { deleteWorkspaceDoc, publishWorkspaceDoc, saveWorkspaceDoc } from './workspaceDocs';

const mockRequest = jest.fn();
jest.mock('../core', () => ({ __esModule: true, default: (aConfig: unknown) => mockRequest(aConfig) }));
jest.mock('@/utils', () => ({ generateUUID: () => 'new-id', getUserName: () => 'sys' }));

const rows = (...aRows: unknown[][]) => ({ success: true, data: { rows: aRows } });
const done = { success: true, reason: 'ok' };
const refused = (aReason: string) => ({ status: 500, data: { success: false, reason: aReason } });
const sqlOf = ({ url, data }: any): string => data?.q ?? decodeURIComponent(url.split('?q=')[1]);
const statements = () => mockRequest.mock.calls.map(([aConfig]) => sqlOf(aConfig));
const writes = () => statements().filter((aSql) => !aSql.startsWith('SELECT'));
const BOB = { id: 3, name: 'BOB' };
const CAROL = { id: 4, name: 'CAROL' };

const TYPES: Record<string, number> = { VARCHAR: 5, INTEGER: 8, DATETIME: 6 };
/** `shares` is the table's rows; undefined is no table. `latest` is the document's version; null when it is gone. `answers` go first, by what a statement holds. */
const server = ({
    shares,
    latest = 3,
    answers = {},
    view = true,
}: { shares?: unknown[][]; latest?: number | null; answers?: Record<string, unknown>; view?: boolean } = {}) => {
    let sHasTable = !!shares;
    mockRequest.mockImplementation(async (aConfig: any) => {
        const sSql = sqlOf(aConfig);
        const sGiven = Object.keys(answers).find((aText) => sSql.includes(aText));
        if (sGiven) return answers[sGiven];
        if (sSql.startsWith('CREATE TABLE')) sHasTable = true;
        if (!sSql.startsWith('SELECT')) return done;
        if (sSql.includes('M$SYS_TABLES')) return (sSql.includes('_NEO_WS_ACCESS') ? sHasTable : view) ? rows([7, 1]) : rows();
        if (sSql.includes('M$SYS_COLUMNS')) {
            const { ACCESS_TABLE_SPEC } = jest.requireActual('./workspaceAccess');
            return rows(...ACCESS_TABLE_SPEC.columns.map(({ name, type }: any) => [name, TYPES[/^\w+/.exec(type)![0]], Number(/\d+/.exec(type)?.[0] ?? 8)]));
        }
        if (sSql.includes('M$SYS_INDEXES'))
            return rows(['_NEO_WS_ACCESS_UX1', 'DOC_ID'], ['_NEO_WS_ACCESS_UX1', 'ACCOUNT_ID'], ['_NEO_WS_ACCESS_IX1', 'ACCOUNT_ID']);
        if (sSql.includes('_NEO_WS_ACCESS')) return rows(...(shares ?? []));
        return rows([latest]);
    });
};

/** A fresh page: the table was not looked at yet. */
const page = async () => {
    let sModule!: typeof import('./workspaceShares');
    await jest.isolateModulesAsync(async () => {
        sModule = await import('./workspaceShares');
    });
    return sModule;
};

beforeEach(() => mockRequest.mockReset());

describe('sharing', () => {
    it('makes the table and the view first, then gives the account the right to the view alone', async () => {
        server();
        const { changeShares } = await page();
        await expect(changeShares('d1', [{ account: BOB, isShared: true }])).resolves.toMatchObject({ ok: true });
        const [sTable, sUnique, sIndex, sView, sGrant, sInsert, ...sRest] = writes();
        expect(sTable).toMatch(/^CREATE TABLE IF NOT EXISTS MACHBASEDB\.SYS\._NEO_WS_ACCESS /);
        expect(sUnique).toMatch(/^CREATE UNIQUE INDEX .*\(DOC_ID, ACCOUNT_ID\)$/);
        expect(sIndex).toMatch(/^CREATE INDEX .*\(ACCOUNT_ID\)$/);
        // the reader, not the view's owner: CURRENT_USER_ID() would be SYS and show nobody anything
        expect(sView).toMatch(/^CREATE OR REPLACE VIEW MACHBASEDB\.SYS\._NEO_WS_SHARED .* A\.ACCOUNT_ID = SESSION_USER_ID\(\)$/);
        // the version published last, and none of a document that was never published
        expect(sView).toContain("(SELECT DOC_ID, MAX(REVISION) AS REVISION FROM MACHBASEDB.SYS._NEO_WS_REVISION WHERE ACTION = 'publish' GROUP BY DOC_ID) P");
        expect(sView).toMatch(/ WHERE R\.DOC_ID = A\.DOC_ID AND R\.DOC_ID = P\.DOC_ID AND R\.REVISION = P\.REVISION AND A\.ACCOUNT_ID = SESSION_USER_ID\(\)$/);
        expect(sGrant).toBe('GRANT SELECT ON MACHBASEDB.SYS._NEO_WS_SHARED TO "BOB"');
        expect(sInsert).toContain("VALUES ('d1', 3, 'BOB', 'viewer', 'SYS', SYSDATE)");
        expect(sRest).toEqual([]);
        // the next one makes nothing
        mockRequest.mockClear();
        await changeShares('d1', [{ account: CAROL, isShared: true }]);
        expect(writes().some((aSql) => aSql.startsWith('CREATE'))).toBe(false);
    });

    it('takes a document back from one account, and leaves what another browser has done', async () => {
        server({
            shares: [
                ['d1', 3, 'BOB'],
                ['d1', 4, 'CAROL'],
            ],
        });
        const { changeShares } = await page();
        await expect(
            changeShares('d1', [
                { account: BOB, isShared: true },
                { account: CAROL, isShared: false },
                { account: { id: 5, name: 'DAN' }, isShared: false },
            ]),
        ).resolves.toEqual({ ok: true, data: [{ accountId: 3, account: 'BOB' }] });
        expect(writes().filter((aSql) => /^(UPDATE|INSERT|DELETE|GRANT)/.test(aSql))).toEqual([
            "DELETE FROM MACHBASEDB.SYS._NEO_WS_ACCESS WHERE DOC_ID = 'd1' AND ACCOUNT_ID = 4",
        ]);
    });

    it('shares nothing of a document that is gone', async () => {
        const { changeShares } = await page();
        server({ latest: null });
        await expect(changeShares('d1', [{ account: BOB, isShared: true }])).resolves.toMatchObject({ cause: 'missing' });
        expect(writes()).toEqual([]);
    });

    describe('for the first time', () => {
        const OLD = [
            ['d1', 4, 'CAROL'],
            ['d1', 5, 'DAN'],
        ];
        const CHANGES = [
            { account: BOB, isShared: true },
            { account: CAROL, isShared: false },
        ];
        const steps = () =>
            statements()
                .filter((aSql) => /^(CREATE OR|INSERT|DELETE|GRANT|publish)/.test(aSql))
                .map((aSql) => /^\w+/.exec(aSql)![0]);
        /** Makes the version to see: written down among the statements. */
        const publish = (aAnswer: object) => async () => {
            await mockRequest({ data: { q: 'publish' } });
            return aAnswer as never;
        };

        it('makes the version to see after all else that can fail, and before anyone is let in', async () => {
            server({ shares: OLD });
            const { changeShares } = await page();
            await expect(changeShares('d1', CHANGES, { version: 3, publish: publish({ ok: true, data: undefined }) })).resolves.toEqual({
                ok: true,
                data: [
                    { accountId: 3, account: 'BOB' },
                    { accountId: 5, account: 'DAN' },
                ],
            });
            expect(steps()).toEqual(['DELETE', 'CREATE', 'GRANT', 'publish', 'INSERT']);
        });

        it('lets the accounts in when that version is there and only reading it back failed', async () => {
            server();
            const { changeShares } = await page();
            await expect(changeShares('d1', CHANGES, { version: 3, publish: publish({ ok: false, cause: 'unread', reason: 'busy' }) })).resolves.toMatchObject({ ok: true });
            expect(steps()).toEqual(['CREATE', 'GRANT', 'publish', 'INSERT']);
        });

        it('lets nobody in without it, and says why', async () => {
            const { changeShares } = await page();
            for (const cause of ['conflict', 'missing', 'failed']) {
                mockRequest.mockReset();
                server();
                await expect(changeShares('d1', CHANGES, { version: 3, publish: publish({ ok: false, cause, reason: 'busy' }) })).resolves.toMatchObject({ ok: false, cause });
                expect(steps()).not.toContain('INSERT');
            }
        });

        it('changes nothing of a document that has moved on, as it may be shared by now', async () => {
            const { changeShares } = await page();
            for (const sFirst of [{ version: 2, publish: publish({ ok: true }) }, { version: 2 }]) {
                mockRequest.mockReset();
                server({ shares: OLD });
                await expect(changeShares('d1', CHANGES, sFirst)).resolves.toMatchObject({ ok: false, cause: 'conflict' });
                expect(writes()).toEqual([]);
            }
        });

        it('makes no version when the view or the right to it could not be given', async () => {
            const { changeShares } = await page();
            for (const sRefused of ['CREATE OR REPLACE VIEW', 'GRANT SELECT']) {
                mockRequest.mockReset();
                server({ answers: { [sRefused]: refused('no such right') } });
                await expect(changeShares('d1', CHANGES, { version: 3, publish: publish({ ok: true }) })).resolves.toMatchObject({ ok: false, reason: 'no such right' });
                expect(steps()).not.toContain('publish');
            }
        });
    });

    it('says that no answer came while the table or the view was made, and which structure is in the way', async () => {
        const CHANGE = [{ account: BOB, isShared: true }];
        for (const sLost of ['CREATE TABLE', 'CREATE OR REPLACE VIEW']) {
            server({ answers: { [sLost]: { message: 'Network Error' } } });
            const { changeShares } = await page();
            await expect(changeShares('d1', CHANGE)).resolves.toMatchObject({ ok: false, code: 'no-response' });
            expect(writes().some((aSql) => aSql.startsWith('INSERT'))).toBe(false);
        }
        server({ shares: [], answers: { 'M$SYS_COLUMNS': rows() } });
        const { changeShares } = await page();
        const sResult = await changeShares('d1', CHANGE);
        expect(sResult).toMatchObject({ ok: false, cause: 'failed', setup: { failure: { cause: 'shape' } } });
        expect(sResult).toHaveProperty('code', undefined);
    });

    it('writes no row for an account that was not given the right, and says why', async () => {
        server({ shares: [], answers: { 'GRANT SELECT': refused('no such user') } });
        const { changeShares } = await page();
        await expect(changeShares('d1', [{ account: BOB, isShared: true }])).resolves.toMatchObject({ ok: false, reason: 'no such user' });
        expect(writes().some((aSql) => aSql.startsWith('INSERT'))).toBe(false);
    });
});

describe('who sees every document', () => {
    it('is nobody, and no table is asked, before the first is shared', async () => {
        server();
        const { listAllShares } = await page();
        await expect(listAllShares()).resolves.toEqual({ ok: true, data: {} });
        expect(statements()).toHaveLength(1);
    });

    it('is read once for all of them, without the accounts that were dropped', async () => {
        server({
            shares: [
                ['d1', 4, 'CAROL'],
                ['d2', 3, 'BOB'],
                ['d1', 3, 'BOB'],
            ],
        });
        const { listAllShares } = await page();
        await expect(listAllShares()).resolves.toEqual({
            ok: true,
            data: {
                d1: [
                    { accountId: 3, account: 'BOB' },
                    { accountId: 4, account: 'CAROL' },
                ],
                d2: [{ accountId: 3, account: 'BOB' }],
            },
        });
        const sReads = statements().filter((aSql) => aSql.includes('_NEO_WS_ACCESS A'));
        expect(sReads).toHaveLength(1);
        expect(sReads[0]).toMatch(/M\$SYS_USERS U WHERE A\.ACCOUNT_ID = U\.USER_ID$/);
    });

    it('is told the same way of one document', async () => {
        server({ shares: [['d1', 3, 'BOB']] });
        const { getSharing } = await page();
        await expect(getSharing('d1')).resolves.toEqual({ ok: true, data: { version: 3, published: 3, shares: [{ accountId: 3, account: 'BOB' }] } });
        expect(statements().at(-1)).toMatch(/M\$SYS_USERS U WHERE A\.ACCOUNT_ID = U\.USER_ID AND A\.DOC_ID = 'd1'$/);
        await expect(getSharing('d2')).resolves.toMatchObject({ ok: true, data: { shares: [] } });
        // never published, and gone
        server({ answers: { "ACTION = 'publish'": rows([null]) } });
        await expect(getSharing('d1')).resolves.toEqual({ ok: true, data: { version: 3, published: undefined, shares: [] } });
        server({ latest: null });
        await expect(getSharing('d1')).resolves.toMatchObject({ ok: false, cause: 'missing' });
    });
});

describe('an account that is shared with', () => {
    it('has no documents, and asks no table, before it is given the view', async () => {
        server({ view: false });
        const { listSharedDocs, getSharedDoc } = await page();
        await expect(listSharedDocs()).resolves.toEqual({ ok: true, data: [] });
        await expect(getSharedDoc('d1')).resolves.toMatchObject({ ok: false, cause: 'missing' });
        expect(statements().every((aSql) => aSql.includes('M$SYS_TABLES'))).toBe(true);
    });

    it('reads the published version through the view only', async () => {
        server({
            answers: {
                'SELECT DOC_ID': rows(['a', 1, 'a.sql', 'sql', 1_000_000], ['b', 2, 'b.sql', 'sql', 5_000_000]),
                'SELECT REVISION, NAME': rows([2, 'b.sql', 'sql', 'SYS', 5_000_000, null]),
            },
        });
        const { listSharedDocs, getSharedDoc } = await page();
        const sList = await listSharedDocs();
        expect(sList.ok && sList.data.map(({ id, version }) => [id, version])).toEqual([
            ['b', 2],
            ['a', 1],
        ]);
        await expect(getSharedDoc('b')).resolves.toMatchObject({
            ok: true,
            data: { version: 2, content: '', changes: [{ revision: 2, action: 'publish', author: 'SYS', at: 5 }] },
        });
        expect(
            statements()
                .filter((aSql) => !aSql.includes('M$SYS_'))
                .every((aSql) => aSql.includes(' FROM MACHBASEDB.SYS._NEO_WS_SHARED')),
        ).toBe(true);
    });
});

describe('the documents', () => {
    const DOC = { id: 'd1', name: 'a.sql', kind: 'sql', version: 30, updated: 0 };
    /** The versions the document is at, one a look; `aPublished` is the one others see. */
    const latest = (aPublished: number | null, ...aLatest: (number | null)[]) =>
        mockRequest.mockImplementation(
            ((aBase) => async (aConfig: any) => {
                const sSql = sqlOf(aConfig);
                if (!sSql.includes('MAX(')) return aBase!(aConfig);
                return rows([sSql.includes("ACTION = 'publish'") ? aPublished : aLatest.length > 1 ? aLatest.shift() : aLatest[0]]);
            })(mockRequest.getMockImplementation()),
        );

    it('keep the published version, however old', async () => {
        server();
        latest(2, 30, 31);
        await saveWorkspaceDoc(DOC, 'x');
        expect(writes().at(-1)).toBe("DELETE FROM MACHBASEDB.SYS._NEO_WS_REVISION WHERE DOC_ID = 'd1' AND REVISION <= 7 AND REVISION <> 2");
        latest(null, 30, 31);
        await saveWorkspaceDoc(DOC, 'x');
        expect(writes().at(-1)).toBe("DELETE FROM MACHBASEDB.SYS._NEO_WS_REVISION WHERE DOC_ID = 'd1' AND REVISION <= 7");
    });

    it('are published as a next version that holds what the latest does', async () => {
        server();
        latest(null, 30, 31);
        await publishWorkspaceDoc(DOC);
        expect(writes()[0]).toMatch(
            /^INSERT INTO MACHBASEDB\.SYS\._NEO_WS_REVISION \(.*\) SELECT DOC_ID, 31, 'a\.sql', KIND, 'publish', REVISION, 'SYS', SYSDATE, CONTENT, 1 FROM .* WHERE DOC_ID = 'd1' AND REVISION = 30$/,
        );
        // someone saved first: what others see stays
        mockRequest.mockClear();
        latest(null, 31);
        await expect(publishWorkspaceDoc(DOC)).resolves.toMatchObject({ ok: false, cause: 'conflict' });
        expect(writes()).toEqual([]);
    });

    it('are published when the version there is that publication, whose answer was lost', async () => {
        const changes = (aAction: string) => rows([31, 'a.sql', 'sql', aAction, 30, 'SYS', 5_000_000], [30, 'a.sql', 'sql', 'save', null, 'SYS', 1_000_000]);
        const read = (aAction: string) => ({ 'SELECT REVISION, NAME': changes(aAction), 'SELECT CONTENT': rows(['x']) });
        server({ answers: read('publish') });
        latest(null, 31);
        await expect(publishWorkspaceDoc(DOC)).resolves.toMatchObject({ ok: true, data: { version: 31 } });
        // no answer to the statement itself
        server({ answers: { INSERT: Object.assign(new Error('timeout'), { name: 'AxiosError' }), ...read('publish') } });
        latest(null, 30);
        await expect(publishWorkspaceDoc(DOC)).resolves.toMatchObject({ ok: true, data: { version: 31 } });
        // somebody's own
        server({ answers: read('save') });
        latest(null, 31);
        await expect(publishWorkspaceDoc(DOC)).resolves.toMatchObject({ ok: false, cause: 'conflict' });
    });

    it('take their shares with them, and are deleted even when those cannot be', async () => {
        server({ shares: [[3, 'BOB']], answers: { 'DELETE FROM MACHBASEDB.SYS._NEO_WS_ACCESS': refused('busy') } });
        latest(null, 30, null);
        await expect(deleteWorkspaceDoc('d1', 30)).resolves.toMatchObject({ ok: true });
        expect(writes().at(-1)).toBe("DELETE FROM MACHBASEDB.SYS._NEO_WS_ACCESS WHERE DOC_ID = 'd1'");
    });
});
