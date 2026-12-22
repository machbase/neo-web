import { hasSysTable, readRows as read, runStatement as write, StatementError } from './sysTable';
import { generateUUID, getUserName } from '@/utils';
import { sqlString } from '@/utils/queryText';

// The documents of My workspace (#1610), kept in a SYS table and read and written with SQL (/web/api/query): one row
// a saved version, IS_LATEST = 1 on the newest. The columns are the design's (ch. 2.2); a unique index stands in for
// its two-column primary key, which the engine does not take yet. Sharing with other accounts waits for a database
// that supports it, so only SYS has documents.
//
// Statements run one at a time, with no transaction over them. A new version is put in first, and the index lets
// one of two writers of the same number through; the older row's IS_LATEST is cleared after it. A reader that meets
// two marked rows takes the higher version.

const TABLE_NAME = '_NEO_WS_REVISION';
const TABLE = `MACHBASEDB.SYS.${TABLE_NAME}`;
/** Versions kept of each document. */
const KEPT_VERSIONS = 24;
const MAX_CONTENT_BYTES = 512 * 1024;

const COLUMNS = 'DOC_ID, REVISION, NAME, KIND, ACTION, SOURCE_REV, AUTHOR, CREATED_AT, CONTENT, IS_LATEST';
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS ${TABLE} (DOC_ID VARCHAR(36) NOT NULL, REVISION INTEGER NOT NULL, NAME VARCHAR(255) NOT NULL, KIND VARCHAR(16) NOT NULL, ACTION VARCHAR(16) NOT NULL, SOURCE_REV INTEGER, AUTHOR VARCHAR(80) NOT NULL, CREATED_AT DATETIME NOT NULL, CONTENT TEXT, IS_LATEST SHORT NOT NULL)`;
const CREATE_INDEX = `CREATE UNIQUE INDEX IF NOT EXISTS ${TABLE_NAME}_UX1 ON ${TABLE} (DOC_ID, REVISION)`;

export interface WorkspaceDoc {
    id: string;
    name: string;
    /** sql, tql, wrk, dsh, taz, md, txt, json, csv or analysis. */
    kind: string;
    /** The latest version. */
    version: number;
    /** When it was saved, in milliseconds. */
    updated: number;
}

export interface WorkspaceDocChange {
    revision: number;
    action: 'save' | 'publish' | 'restore';
    /** The version it was made from; none for a save. */
    source?: number;
    author: string;
    at: number;
}

export interface WorkspaceDocView extends WorkspaceDoc {
    /** Newest first. */
    changes: WorkspaceDocChange[];
    /** The latest version's content. */
    content: string;
}

export interface WorkspaceFailure {
    ok: false;
    /** conflict: a newer version is there; missing: the document (or that version) is not; unread: it was saved, and reading it back failed; failed: see `reason`. */
    cause: 'conflict' | 'missing' | 'unread' | 'failed';
    reason: string;
    code?: 'version-expired' | 'too-large' | 'no-response';
}
export type WorkspaceResult<T> = { ok: true; data: T } | WorkspaceFailure;

const VERSION_EXPIRED: WorkspaceFailure = { ok: false, cause: 'missing', code: 'version-expired', reason: 'This version is no longer kept.' };
const MISSING: WorkspaceFailure = { ok: false, cause: 'missing', reason: 'It has been deleted.' };
const CONFLICT: WorkspaceFailure = { ok: false, cause: 'conflict', reason: 'A newer version was saved.' };

const answer = async <T>(aWork: () => Promise<WorkspaceResult<T>>): Promise<WorkspaceResult<T>> => {
    try {
        return await aWork();
    } catch (aError) {
        // a request cancelled with its session is the caller's to drop
        if (!(aError instanceof StatementError)) throw aError;
        return { ok: false, cause: 'failed', reason: aError.message, code: aError.reason ? undefined : 'no-response' };
    }
};

/** What follows a version that is in: its failure is not one of the save, which must not be made again. */
const afterSaved = async (aWork: () => Promise<WorkspaceResult<WorkspaceDocView>>): Promise<WorkspaceResult<WorkspaceDocView>> => {
    const sResult = await answer(aWork);
    return sResult.ok || sResult.cause !== 'failed' ? sResult : { ...sResult, cause: 'unread' };
};

const toMillis = (aNanos: unknown) => Math.floor(Number(aNanos) / 1e6);
const author = () => sqlString(String(getUserName() ?? 'SYS').toUpperCase());

/** The document's newest version; undefined when it has none. */
const latestOf = async (aId: string): Promise<number | undefined> => {
    const sLatest = (await read(`SELECT MAX(REVISION) FROM ${TABLE} WHERE DOC_ID = ${sqlString(aId)}`))[0]?.[0];
    return sLatest == null ? undefined : Number(sLatest);
};

const contentOf = async (aId: string, aRevision: number): Promise<string | undefined> => {
    const sRows = await read(`SELECT CONTENT FROM ${TABLE} WHERE DOC_ID = ${sqlString(aId)} AND REVISION = ${aRevision}`);
    // an empty text is stored as NULL
    return sRows.length ? (sRows[0][0] ?? '') : undefined;
};

const viewOf = async (aId: string): Promise<WorkspaceResult<WorkspaceDocView>> => {
    const sRows = await read(`SELECT REVISION, NAME, KIND, ACTION, SOURCE_REV, AUTHOR, CREATED_AT FROM ${TABLE} WHERE DOC_ID = ${sqlString(aId)} ORDER BY REVISION DESC`);
    if (!sRows.length) return MISSING;
    const [sVersion, sName, sKind] = sRows[0];
    const sContent = await contentOf(aId, sVersion);
    if (sContent === undefined) return MISSING;
    const sChanges = sRows.map(([aRevision, , , aAction, aSource, aAuthor, aAt]) => ({ revision: aRevision, action: aAction, source: aSource ?? undefined, author: aAuthor, at: toMillis(aAt) }));
    return { ok: true, data: { id: aId, name: sName, kind: sKind, version: sVersion, updated: sChanges[0].at, changes: sChanges, content: sContent } };
};

/** Every document, newest first. None before the first is saved: the table is made with it. */
export const listWorkspaceDocs = () =>
    answer<WorkspaceDoc[]>(async () => {
        if (!(await hasSysTable(TABLE_NAME))) return { ok: true, data: [] };
        const sDocs = new Map<string, WorkspaceDoc>();
        for (const [aId, aRevision, aName, aKind, aAt] of await read(`SELECT DOC_ID, REVISION, NAME, KIND, CREATED_AT FROM ${TABLE} WHERE IS_LATEST = 1`))
            if ((sDocs.get(aId)?.version ?? 0) < aRevision) sDocs.set(aId, { id: aId, name: aName, kind: aKind, version: aRevision, updated: toMillis(aAt) });
        return { ok: true, data: [...sDocs.values()].sort((a, b) => b.updated - a.updated) };
    });

/** A document at its latest version. */
export const getWorkspaceDoc = (aId: string) => answer(() => viewOf(aId));

/** What one version holds. */
export const getWorkspaceDocContent = (aId: string, aRevision: number) =>
    answer<string>(async () => {
        const sContent = await contentOf(aId, aRevision);
        return sContent === undefined ? VERSION_EXPIRED : { ok: true, data: sContent };
    });

const isTooLarge = (aContent: string) => new Blob([aContent]).size > MAX_CONTENT_BYTES;
const TOO_LARGE: WorkspaceFailure = { ok: false, cause: 'failed', code: 'too-large', reason: 'The document is larger than 512 KiB.' };

export const createWorkspaceDoc = (aName: string, aKind: string, aContent: string) =>
    answer<WorkspaceDocView>(async () => {
        if (isTooLarge(aContent)) return TOO_LARGE;
        const sId = generateUUID();
        await write(CREATE_TABLE);
        await write(CREATE_INDEX);
        await write(`INSERT INTO ${TABLE} (${COLUMNS}) VALUES (${sqlString(sId)}, 1, ${sqlString(aName)}, ${sqlString(aKind)}, 'save', NULL, ${author()}, SYSDATE, ${sqlString(aContent)}, 1)`);
        return afterSaved(() => viewOf(sId));
    });

/** Puts in the version after `aDoc.version`, the latest one the caller knows of. `aRow` is what the INSERT takes it from. */
const addVersion = async (aDoc: Pick<WorkspaceDoc, 'id' | 'version'>, aRow: (aNext: number) => string): Promise<WorkspaceResult<WorkspaceDocView>> => {
    const sLatest = await latestOf(aDoc.id);
    if (sLatest === undefined) return MISSING;
    if (sLatest !== aDoc.version) return CONFLICT;
    const sNext = aDoc.version + 1;
    const sWhere = `WHERE DOC_ID = ${sqlString(aDoc.id)} AND REVISION`;
    try {
        await write(`INSERT INTO ${TABLE} (${COLUMNS}) ${aRow(sNext)}`);
    } catch (aError) {
        // refused by the index: someone else's version took the number first
        if (aError instanceof StatementError && ((await latestOf(aDoc.id)) ?? 0) >= sNext) return CONFLICT;
        throw aError;
    }
    return afterSaved(async () => {
        if ((await latestOf(aDoc.id)) === aDoc.version) return VERSION_EXPIRED;
        await write(`UPDATE ${TABLE} SET IS_LATEST = 0 ${sWhere} <= ${aDoc.version} AND IS_LATEST = 1`);
        if (sNext > KEPT_VERSIONS) await write(`DELETE FROM ${TABLE} ${sWhere} <= ${sNext - KEPT_VERSIONS}`);
        return viewOf(aDoc.id);
    });
};

/** Saves the content as the document's next version. */
export const saveWorkspaceDoc = (aDoc: WorkspaceDoc, aContent: string) =>
    answer<WorkspaceDocView>(async () => {
        if (isTooLarge(aContent)) return TOO_LARGE;
        return addVersion(aDoc, (aNext) => `VALUES (${sqlString(aDoc.id)}, ${aNext}, ${sqlString(aDoc.name)}, ${sqlString(aDoc.kind)}, 'save', NULL, ${author()}, SYSDATE, ${sqlString(aContent)}, 1)`);
    });

/** Makes a next version holding what `aRevision` held. */
export const restoreWorkspaceDoc = (aDoc: WorkspaceDoc, aRevision: number) =>
    answer(() =>
        addVersion(
            aDoc,
            (aNext) =>
                `SELECT DOC_ID, ${aNext}, ${sqlString(aDoc.name)}, KIND, 'restore', REVISION, ${author()}, SYSDATE, CONTENT, 1 FROM ${TABLE} WHERE DOC_ID = ${sqlString(aDoc.id)} AND REVISION = ${aRevision}`,
        ),
    );

export const deleteWorkspaceDoc = (aId: string, aExpected: number) =>
    answer<undefined>(async () => {
        const sLatest = await latestOf(aId);
        if (sLatest !== undefined && sLatest !== aExpected) return CONFLICT;
        await write(`DELETE FROM ${TABLE} WHERE DOC_ID = ${sqlString(aId)} AND REVISION <= ${aExpected}`);
        // a version saved in between stays, and the document with it
        return (await latestOf(aId)) === undefined ? { ok: true, data: undefined } : CONFLICT;
    });
