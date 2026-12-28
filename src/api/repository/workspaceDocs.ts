import { accountName, hasOwnTable, NoAnswerError, ownTable, readRows as read, runStatement as write, StatementError } from './sysTable';
import { SETUP, setUpOwnTable, type SetupFailure, type SetupReport, type SetupResult, type SetupStep, type OwnTableSpec } from './ownTableSetup';
import { generateUUID } from '@/utils';
import { sqlLongString, sqlString } from '@/utils/queryText';

// The documents of My workspace (#1610), kept in a table of the account signed in and read and written with SQL
// (/web/api/query): one row a saved version, IS_LATEST = 1 on the newest. The columns are the design's (ch. 2); a unique
// index stands in for a two-column primary key, which not every engine takes.
//
// Statements run one at a time, with no transaction over them. A new version is put in first, and the index lets
// one of two writers of the same number through; the older row's IS_LATEST is cleared after it. A reader that meets
// two marked rows takes the higher version.

const TABLE_NAME = '_NEO_WORKSPACE';
const table = () => ownTable(TABLE_NAME);
/** Versions kept of each document. */
const KEPT_VERSIONS = 24;
const MAX_CONTENT_BYTES = 512 * 1024;
/** What NAME holds: a longer one would be cut without a word, its ending first. */
const MAX_NAME_BYTES = 255;

const COLUMNS = 'DOC_ID, REVISION, NAME, KIND, ACTION, SOURCE_REV, CREATED_AT, CONTENT, IS_LATEST';
export const DOCUMENT_TABLE: OwnTableSpec = {
    name: TABLE_NAME,
    columns: [
        { name: 'DOC_ID', type: 'VARCHAR(36)', rule: 'NOT NULL' },
        { name: 'REVISION', type: 'INTEGER', rule: 'NOT NULL' },
        { name: 'NAME', type: 'VARCHAR(255)', rule: 'NOT NULL' },
        { name: 'KIND', type: 'VARCHAR(16)', rule: 'NOT NULL' },
        { name: 'ACTION', type: 'VARCHAR(16)', rule: 'NOT NULL' },
        { name: 'SOURCE_REV', type: 'INTEGER' },
        { name: 'CREATED_AT', type: 'DATETIME', rule: 'NOT NULL' },
        { name: 'CONTENT', type: 'TEXT' },
        { name: 'IS_LATEST', type: 'SHORT', rule: 'NOT NULL' },
    ],
    indexes: [{ name: `${TABLE_NAME}_UX1`, columns: ['DOC_ID', 'REVISION'], unique: true }],
};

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
    action: 'save' | 'restore' | 'rename';
    /** The version it was made from; none for a save or a new name. */
    source?: number;
    /** The document's name in that version. */
    name: string;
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
    code?: 'version-expired' | 'too-large' | 'name-too-long' | 'no-response';
    /** True when the failure occurred before any write statement was sent (e.g. pre-check SELECT). */
    beforeWrite?: true;
    /** It stopped before the save: the table it needs could not be made or checked. */
    setup?: { steps: SetupStep[]; failure: SetupFailure };
}
export type WorkspaceResult<T> = { ok: true; data: T } | WorkspaceFailure;

/** Why the table that a save needs could not be made, as a failure of the save. The last step is the save itself. */
const setupFailed = ({ steps, failure }: Extract<SetupResult<unknown>, { ok: false }>): WorkspaceFailure => ({
    ok: false,
    cause: 'failed',
    reason: failure.reason,
    code: failure.cause === 'unanswered' || failure.problem === 'no-response' ? 'no-response' : undefined,
    // before the save itself nothing was sent that could have gone in
    ...(failure.at === SETUP.use ? {} : { beforeWrite: true as const }),
    setup: failure.at === SETUP.use ? undefined : { steps, failure },
});

const VERSION_EXPIRED: WorkspaceFailure = { ok: false, cause: 'missing', code: 'version-expired', reason: 'This version is no longer kept.' };
const MISSING: WorkspaceFailure = { ok: false, cause: 'missing', reason: 'It has been deleted.' };
const CONFLICT: WorkspaceFailure = { ok: false, cause: 'conflict', reason: 'A newer version was saved.' };

const answer = async <T>(aWork: () => Promise<WorkspaceResult<T>>): Promise<WorkspaceResult<T>> => {
    try {
        return await aWork();
    } catch (aError) {
        // a request cancelled with its session is the caller's to drop
        if (!(aError instanceof StatementError)) throw aError;
        return { ok: false, cause: 'failed', reason: aError.message, code: aError instanceof NoAnswerError || !aError.reason ? 'no-response' : undefined };
    }
};

/** What follows a version that is in: its failure is not one of the save, which must not be made again. */
const afterSaved = async (aWork: () => Promise<WorkspaceResult<WorkspaceDocView>>): Promise<WorkspaceResult<WorkspaceDocView>> => {
    const sResult = await answer(aWork);
    return sResult.ok || sResult.cause !== 'failed' ? sResult : { ...sResult, cause: 'unread' };
};

const toMillis = (aNanos: unknown) => Math.floor(Number(aNanos) / 1e6);
/** The document's newest version; undefined when it has none. */
const latestOf = async (aId: string): Promise<number | undefined> => {
    const sLatest = (await read(`SELECT MAX(REVISION) FROM ${table()} WHERE DOC_ID = ${sqlString(aId)}`))[0]?.[0];
    return sLatest == null ? undefined : Number(sLatest);
};

const contentOf = async (aId: string, aRevision: number): Promise<string | undefined> => {
    const sRows = await read(`SELECT CONTENT FROM ${table()} WHERE DOC_ID = ${sqlString(aId)} AND REVISION = ${aRevision}`);
    // an empty text is stored as NULL
    return sRows.length ? (sRows[0][0] ?? '') : undefined;
};

const viewOf = async (aId: string): Promise<WorkspaceResult<WorkspaceDocView>> => {
    const sRows = await read(`SELECT REVISION, NAME, KIND, ACTION, SOURCE_REV, CREATED_AT FROM ${table()} WHERE DOC_ID = ${sqlString(aId)} ORDER BY REVISION DESC`);
    if (!sRows.length) return MISSING;
    const [sVersion, sName, sKind] = sRows[0];
    const sContent = await contentOf(aId, sVersion);
    if (sContent === undefined) return MISSING;
    const sChanges = sRows.map(([aRevision, aName, , aAction, aSource, aAt]) => ({ revision: aRevision, action: aAction, source: aSource ?? undefined, name: aName, at: toMillis(aAt) }));
    return { ok: true, data: { id: aId, name: sName, kind: sKind, version: sVersion, updated: sChanges[0].at, changes: sChanges, content: sContent } };
};

/** Every document, newest first. None before the first is saved: the table is made with it. */
export const listWorkspaceDocs = () =>
    answer<WorkspaceDoc[]>(async () => {
        if (!(await hasOwnTable(TABLE_NAME))) return { ok: true, data: [] };
        const sDocs = new Map<string, WorkspaceDoc>();
        for (const [aId, aRevision, aName, aKind, aAt] of await read(`SELECT DOC_ID, REVISION, NAME, KIND, CREATED_AT FROM ${table()} WHERE IS_LATEST = 1`)) {
            if ((sDocs.get(aId)?.version ?? 0) < aRevision) sDocs.set(aId, { id: aId, name: aName, kind: aKind, version: aRevision, updated: toMillis(aAt) });
        }
        return { ok: true, data: [...sDocs.values()].sort((a, b) => b.updated - a.updated) };
    });

/** A document at its latest version. */
export const getWorkspaceDoc = (aId: string) =>
    answer(async () => {
        try {
            return await viewOf(aId);
        } catch (aError) {
            // no table, no document: Home may know one from a database that was here before
            if (aError instanceof StatementError && !(await hasOwnTable(TABLE_NAME))) return MISSING;
            throw aError;
        }
    });

/** What one version holds. */
export const getWorkspaceDocContent = (aId: string, aRevision: number) =>
    answer<string>(async () => {
        const sContent = await contentOf(aId, aRevision);
        return sContent === undefined ? VERSION_EXPIRED : { ok: true, data: sContent };
    });

const bytesOf = (aText: string) => new Blob([aText]).size;
const isTooLarge = (aContent: string) => bytesOf(aContent) > MAX_CONTENT_BYTES;
const TOO_LARGE: WorkspaceFailure = { ok: false, cause: 'failed', code: 'too-large', reason: 'The document is larger than 512 KiB.' };
/** Counted in bytes, as the table does: a Korean letter is three. */
export const isNameTooLong = (aName: string) => bytesOf(aName) > MAX_NAME_BYTES;
const LONG_NAME: WorkspaceFailure = { ok: false, cause: 'failed', code: 'name-too-long', reason: 'This name is too long.' };

/** The account whose table was made or checked in this page. */
let sReadyFor = '';

/** Makes the document. The first one makes the table too; `aReport` is told how that goes. */
export const createWorkspaceDoc = (aName: string, aKind: string, aContent: string, aReport?: SetupReport) =>
    answer<WorkspaceDocView>(async () => {
        if (isTooLarge(aContent)) return TOO_LARGE;
        if (isNameTooLong(aName)) return LONG_NAME;
        const sId = generateUUID();
        const sAccount = accountName();
        const insert = () =>
            write(`INSERT INTO ${table()} (${COLUMNS}) VALUES (${sqlString(sId)}, 1, ${sqlString(aName)}, ${sqlString(aKind)}, 'save', NULL, SYSDATE, ${sqlLongString(aContent)}, 1)`);
        if (sReadyFor === sAccount && !aReport) {
            try {
                await insert();
            } catch (aError) {
                // the table may have been dropped since: the next try looks
                sReadyFor = '';
                throw aError;
            }
        } else {
            const sSetup = await setUpOwnTable(DOCUMENT_TABLE, async () => ({ data: await insert(), note: 'v1' }), aReport);
            if (!sSetup.ok) return setupFailed(sSetup);
            sReadyFor = sAccount;
        }
        return afterSaved(() => viewOf(sId));
    });

/** Puts in the version after `aDoc.version`, the latest one the caller knows of. `aRow` is what the INSERT takes, its columns first. */
const addVersion = async (aDoc: Pick<WorkspaceDoc, 'id' | 'version'>, aRow: (aNext: number) => string): Promise<WorkspaceResult<WorkspaceDocView>> => {
    let sLatest: number | undefined;
    try {
        sLatest = await latestOf(aDoc.id);
    } catch (aError) {
        if (!(aError instanceof StatementError)) throw aError;
        return {
            ok: false,
            cause: 'failed',
            reason: aError.message,
            ...(aError instanceof NoAnswerError || !aError.reason ? { code: 'no-response' as const } : {}),
            beforeWrite: true,
        };
    }
    if (sLatest === undefined) return MISSING;
    if (sLatest !== aDoc.version) return CONFLICT;
    const sNext = aDoc.version + 1;
    const sWhere = `WHERE DOC_ID = ${sqlString(aDoc.id)} AND REVISION`;
    try {
        await write(`INSERT INTO ${table()} ${aRow(sNext)}`);
    } catch (aError) {
        // refused by the index: someone else's version took the number first. Never probe with SELECT after an uncertain write.
        if (aError instanceof StatementError && !(aError instanceof NoAnswerError) && ((await latestOf(aDoc.id)) ?? 0) >= sNext) return CONFLICT;
        throw aError;
    }
    return afterSaved(async () => {
        if ((await latestOf(aDoc.id)) === aDoc.version) return VERSION_EXPIRED;
        await write(`UPDATE ${table()} SET IS_LATEST = 0 ${sWhere} <= ${aDoc.version} AND IS_LATEST = 1`);
        if (sNext > KEPT_VERSIONS) await write(`DELETE FROM ${table()} ${sWhere} <= ${sNext - KEPT_VERSIONS}`);
        return viewOf(aDoc.id);
    });
};

/** Saves the content as the document's next version. */
export const saveWorkspaceDoc = (aDoc: WorkspaceDoc, aContent: string) =>
    answer<WorkspaceDocView>(async () => {
        if (isTooLarge(aContent)) return TOO_LARGE;
        return addVersion(aDoc, (aNext) => `(${COLUMNS}) VALUES (${sqlString(aDoc.id)}, ${aNext}, ${sqlString(aDoc.name)}, ${sqlString(aDoc.kind)}, 'save', NULL, SYSDATE, ${sqlLongString(aContent)}, 1)`);
    });

/** Makes a next version holding what `aRevision` held. */
export const restoreWorkspaceDoc = (aDoc: WorkspaceDoc, aRevision: number) =>
    answer(() =>
        addVersion(
            aDoc,
            (aNext) =>
                `(${COLUMNS}) SELECT DOC_ID, ${aNext}, ${sqlString(aDoc.name)}, KIND, 'restore', REVISION, SYSDATE, CONTENT, 1 FROM ${table()} WHERE DOC_ID = ${sqlString(aDoc.id)} AND REVISION = ${aRevision}`,
        ),
    );

/** Makes a next version with the same content and another name. */
export const renameWorkspaceDoc = (aDoc: Pick<WorkspaceDoc, 'id' | 'version'>, aName: string) =>
    answer(async () => {
        if (isNameTooLong(aName)) return LONG_NAME;
        return addVersion(
            aDoc,
            // a SELECT that fills a row cannot name NULL, so SOURCE_REV is left out
            (aNext) =>
                `(${COLUMNS.replace('SOURCE_REV, ', '')}) SELECT DOC_ID, ${aNext}, ${sqlString(aName)}, KIND, 'rename', SYSDATE, CONTENT, 1 FROM ${table()} WHERE DOC_ID = ${sqlString(aDoc.id)} AND REVISION = ${aDoc.version}`,
        );
    });

export const deleteWorkspaceDoc = (aId: string, aExpected: number) =>
    answer<undefined>(async () => {
        const sLatest = await latestOf(aId);
        if (sLatest !== undefined && sLatest !== aExpected) return CONFLICT;
        await write(`DELETE FROM ${table()} WHERE DOC_ID = ${sqlString(aId)} AND REVISION <= ${aExpected}`);
        // a version saved in between stays, and the document with it
        if ((await latestOf(aId)) !== undefined) return CONFLICT;
        return { ok: true, data: undefined };
    });
