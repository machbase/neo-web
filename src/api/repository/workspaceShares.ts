import { hasSysTable, readRows, runStatement } from './sysTable';
import { setUpSysTable } from './sysTableSetup';
import { ACCESS_TABLE, ACCESS_TABLE_SPEC, byAccount, readAllShares, readShares, type WorkspaceShare } from './workspaceAccess';
import {
    answer,
    CONFLICT,
    DOCUMENT_TABLE,
    latestOf,
    MISSING,
    publishedOf,
    setupFailed,
    toMillis,
    userSql,
    type WorkspaceDoc,
    type WorkspaceDocView,
    type WorkspaceFailure,
    type WorkspaceResult,
} from './workspaceDocs';
import { sqlString } from '@/utils/queryText';

// Sharing a document with other accounts, to view (#1610). They have no right to the tables, only to a view that holds
// the documents shared with whoever reads it, each at the version published last: so an account cannot see the rest
// from the SQL editor either. Only SYS can give that right, as only SYS has documents. The screens know one word for
// all of it, sharing: a document is shared when it has a published version and an account to see it.

const VIEW_NAME = '_NEO_WS_SHARED';
const VIEW = `MACHBASEDB.SYS.${VIEW_NAME}`;
const DOCS = `MACHBASEDB.SYS.${DOCUMENT_TABLE.name}`;
// What is published is worked out as it is read: a version is seen, and the one before it no longer, with the one
// statement that saves it. SESSION_USER_ID() is the reader; CURRENT_USER_ID() would be the view's owner here
const CREATE_VIEW =
    `CREATE OR REPLACE VIEW ${VIEW} AS SELECT R.DOC_ID, R.REVISION, R.NAME, R.KIND, R.AUTHOR, R.CREATED_AT, R.CONTENT FROM ${DOCS} R, ${ACCESS_TABLE} A,` +
    ` (SELECT DOC_ID, MAX(REVISION) AS REVISION FROM ${DOCS} WHERE ACTION = 'publish' GROUP BY DOC_ID) P` +
    ' WHERE R.DOC_ID = A.DOC_ID AND R.DOC_ID = P.DOC_ID AND R.REVISION = P.REVISION AND A.ACCOUNT_ID = SESSION_USER_ID()';

export interface WorkspaceAccount {
    id: number;
    name: string;
}

/** The accounts a document can be shared with: every one but SYS. */
export const listShareAccounts = () =>
    answer<WorkspaceAccount[]>(async () => {
        const sRows = await readRows("SELECT USER_ID, NAME FROM M$SYS_USERS WHERE NAME <> 'SYS'");
        return { ok: true, data: sRows.map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)) };
    });

export interface DocSharing {
    shares: WorkspaceShare[];
    /** The document's latest version. */
    version: number;
    /** The version that the accounts see; undefined when none was published, and they see nothing. */
    published?: number;
}

/** Whom the document is shared with, and at which version. */
export const getSharing = (aDocId: string) =>
    answer<DocSharing>(async () => {
        const version = await latestOf(aDocId);
        if (version === undefined) return MISSING;
        return { ok: true, data: { version, published: await publishedOf(aDocId), shares: await readShares(aDocId) } };
    });

/** Whom each document is shared with, by its id. */
export const listAllShares = () => answer<Record<string, WorkspaceShare[]>>(async () => ({ ok: true, data: await readAllShares() }));

export interface ShareChange {
    account: WorkspaceAccount;
    /** Whether it is to see the document. */
    isShared: boolean;
}

/** The table and the view were made or checked in this page. */
let sIsReady = false;

/** Makes the table and the view, once a page. Answers why they could not be made. */
const setUp = async (): Promise<WorkspaceFailure | undefined> => {
    if (sIsReady) return;
    const sSetup = await setUpSysTable(ACCESS_TABLE_SPEC, async () => ({ data: await runStatement(CREATE_VIEW), note: VIEW_NAME }));
    sIsReady = sSetup.ok;
    if (!sSetup.ok) return setupFailed(sSetup);
};

export interface FirstShare {
    /** The version they are to see: the latest one, as far as the caller knows. */
    version: number;
    /** Makes it the one they see; none when it is that already. */
    publish?: () => Promise<WorkspaceResult<unknown>>;
}

/**
 * Changes who sees the document, and answers who does. Accounts are changed one at a time: after a failure the ones
 * before it stay changed. `aFirst` is for a document that nobody sees yet. Nothing is changed when it has moved on from
 * that version, as it may be shared by now; and that version is published after all else that can fail, and before the
 * first account is put in, which would see the one published before it until then.
 */
export const changeShares = (aDocId: string, aChanges: readonly ShareChange[], aFirst?: FirstShare) =>
    answer<WorkspaceShare[]>(async () => {
        const sIsGiven = !!aFirst || aChanges.some(({ isShared }) => isShared);
        if (sIsGiven) {
            const sLatest = await latestOf(aDocId);
            if (sLatest === undefined) return MISSING;
            if (aFirst && sLatest !== aFirst.version) return CONFLICT;
        }
        const sShares = await readShares(aDocId);
        // the others were done elsewhere meanwhile
        const sChanges = aChanges.filter(({ account, isShared }) => isShared !== sShares.some(({ accountId }) => accountId === account.id));
        const sRemoved = sChanges.filter(({ isShared }) => !isShared).map(({ account }) => account);
        const sAdded = sChanges.filter(({ isShared }) => isShared).map(({ account }) => account);
        for (const { id } of sRemoved) await runStatement(`DELETE FROM ${ACCESS_TABLE} WHERE DOC_ID = ${sqlString(aDocId)} AND ACCOUNT_ID = ${id}`);
        if (sIsGiven) {
            const sFailure = await setUp();
            if (sFailure) return sFailure;
        }
        try {
            for (const { name } of sAdded) await runStatement(`GRANT SELECT ON ${VIEW} TO "${name}"`);
        } catch (aError) {
            // the view may have been dropped since: the next try makes it
            sIsReady = false;
            throw aError;
        }
        const sPublished = await aFirst?.publish?.();
        // one that is in, and could not be read back, is there to be seen
        if (sPublished && !sPublished.ok && sPublished.cause !== 'unread') return sPublished;
        for (const { id, name } of sAdded) {
            await runStatement(
                `INSERT INTO ${ACCESS_TABLE} (DOC_ID, ACCOUNT_ID, ACCOUNT_NAME, ROLE, GRANTED_BY, GRANTED_AT)` +
                    ` VALUES (${sqlString(aDocId)}, ${id}, ${sqlString(name)}, 'viewer', ${userSql()}, SYSDATE)`,
            );
        }
        const sKept = sShares.filter(({ accountId }) => !sRemoved.some(({ id }) => id === accountId));
        return { ok: true, data: [...sKept, ...sAdded.map(({ id, name }) => ({ accountId: id, account: name }))].sort(byAccount) };
    });

/** The documents shared with the account signed in, newest first, each at its published version. */
export const listSharedDocs = () =>
    answer<WorkspaceDoc[]>(async () => {
        // the catalog shows an account only what it has a right to: with nothing shared yet there is no view
        if (!(await hasSysTable(VIEW_NAME))) return { ok: true, data: [] };
        const sRows = await readRows(`SELECT DOC_ID, REVISION, NAME, KIND, CREATED_AT FROM ${VIEW}`);
        return {
            ok: true,
            data: sRows.map(([id, version, name, kind, aAt]) => ({ id, version, name, kind, updated: toMillis(aAt) })).sort((a, b) => b.updated - a.updated),
        };
    });

/** A document shared with the account signed in: its published version, as the only one. */
export const getSharedDoc = (aId: string) =>
    answer<WorkspaceDocView>(async (): Promise<WorkspaceResult<WorkspaceDocView>> => {
        if (!(await hasSysTable(VIEW_NAME))) return MISSING;
        const [sRow] = await readRows(`SELECT REVISION, NAME, KIND, AUTHOR, CREATED_AT, CONTENT FROM ${VIEW} WHERE DOC_ID = ${sqlString(aId)}`);
        if (!sRow) return MISSING;
        const [version, name, kind, author, sAt, sContent] = sRow;
        const at = toMillis(sAt);
        return {
            ok: true,
            data: { id: aId, name, kind, version, updated: at, content: sContent ?? '', changes: [{ revision: version, action: 'publish', name, author, at }] },
        };
    });
