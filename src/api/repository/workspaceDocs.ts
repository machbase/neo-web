import { accountName, findOwnTable, hasOwnTable, NoAnswerError, ownTable, readRows as read, runStatement as write, StatementError } from './sysTable';
import { optionalColumns, SETUP, setUpOwnTable, type SetupFailure, type SetupReport, type SetupResult, type SetupStep, type OwnTableSpec } from './ownTableSetup';
import { generateUUID } from '@/utils';
import { sqlLongString, sqlString } from '@/utils/queryText';

// The documents of My workspace (#1610), kept in a table of the account signed in and read and written with SQL
// (/web/api/query): one row a saved version, IS_LATEST = 1 on the newest. The columns are the design's (ch. 2); a unique
// index stands in for a two-column primary key, which not every engine takes.
//
// Statements run one at a time, with no transaction over them. A new version is put in first, and the index lets
// one of two writers of the same number through; the older row's IS_LATEST is cleared after it. A reader that meets
// two marked rows takes the higher version.
//
// An account has as many workspaces as it likes. Each is a row of its own (KIND = 'workspace', its id in DOC_ID), so that one
// with nothing in it is kept too, and every row of a document names the one it is in (WORKSPACE_ID). The default one
// needs no row: with none at all it is the only one, and what names no workspace, or one that is gone, is in it.
//
// A folder is such a row too, whose own WORKSPACE_ID names the workspace or the folder it is in.

const TABLE_NAME = '_NEO_WORKSPACE';
const table = () => ownTable(TABLE_NAME);
/** Versions kept of each document. */
const KEPT_VERSIONS = 24;
/** What a document can hold: the limit is ours, not the table's. */
export const MAX_CONTENT_BYTES = 512 * 1024;
/** What NAME holds: a longer one would be cut without a word, its ending first. */
const MAX_NAME_BYTES = 255;

const COLUMNS = 'DOC_ID, REVISION, NAME, KIND, ACTION, SOURCE_REV, CREATED_AT, CONTENT, IS_LATEST';
const WORKSPACE_COLUMN = 'WORKSPACE_ID';
/** KIND of the row that is a workspace, not a document. */
const WORKSPACE_KIND = 'workspace';
/** The workspace every account has to begin with. */
export const DEFAULT_WORKSPACE = 'default';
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
        { name: WORKSPACE_COLUMN, type: 'VARCHAR(36)', optional: true },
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
    /** The id of the workspace it is in. */
    workspace: string;
}

export interface Workspace {
    id: string;
    /** None for the default one until it is given a name: a screen calls it by its own word. */
    name?: string;
    /** Of a folder: the id of the workspace, or the folder, it is in. */
    parent?: string;
}

/** What an account keeps: its documents, newest first, and its workspaces, the default one first and then by age, each followed by the folders in it. */
export interface WorkspaceList {
    docs: WorkspaceDoc[];
    workspaces: Workspace[];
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
    /** no-workspaces: the table is an earlier version's, and could not be given the column they need. */
    code?: 'version-expired' | 'too-large' | 'name-too-long' | 'no-response' | 'no-workspaces';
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
const NO_WORKSPACES: WorkspaceFailure = { ok: false, cause: 'failed', code: 'no-workspaces', reason: 'The table cannot hold more than one workspace.' };
const CONFLICT: WorkspaceFailure = { ok: false, cause: 'conflict', reason: 'A newer version was saved.' };

const answer = async <T>(aWork: () => Promise<WorkspaceResult<T>>): Promise<WorkspaceResult<T>> => {
    try {
        return await aWork();
    } catch (aError) {
        // a request cancelled with its session is the caller's to drop
        if (!(aError instanceof StatementError)) throw aError;
        // the table may be another one by now
        sColumnFor = '';
        return { ok: false, cause: 'failed', reason: aError.message, code: aError instanceof NoAnswerError || !aError.reason ? 'no-response' : undefined };
    }
};

/** What follows a version that is in: its failure is not one of the save, which must not be made again. */
const afterSaved = async (aWork: () => Promise<WorkspaceResult<WorkspaceDocView>>): Promise<WorkspaceResult<WorkspaceDocView>> => {
    const sResult = await answer(aWork);
    return sResult.ok || sResult.cause !== 'failed' ? sResult : { ...sResult, cause: 'unread' };
};

/** The account whose table is known to have the workspaces' column. */
let sColumnFor = '';
/** A table an earlier version made has no such column until something is added to it: all it holds is in the default workspace. */
const hasWorkspaceColumn = async (): Promise<boolean> => {
    const sAccount = accountName();
    if (sColumnFor === sAccount) return true;
    const sTable = await findOwnTable(TABLE_NAME);
    if (!sTable || !(await optionalColumns(DOCUMENT_TABLE, sTable)).includes(WORKSPACE_COLUMN)) return false;
    sColumnFor = sAccount;
    return true;
};
/** The columns, with the workspaces' one where the table has it. */
const withWorkspace = async (aColumns: string) => ((await hasWorkspaceColumn()) ? `${aColumns}, ${WORKSPACE_COLUMN}` : aColumns);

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
    const sColumns = await withWorkspace('REVISION, NAME, KIND, ACTION, SOURCE_REV, CREATED_AT');
    const sRows = await read(`SELECT ${sColumns} FROM ${table()} WHERE DOC_ID = ${sqlString(aId)} ORDER BY REVISION DESC`);
    if (!sRows.length) return MISSING;
    const [sVersion, sName, sKind, , , , sWorkspace] = sRows[0];
    const sContent = await contentOf(aId, sVersion);
    if (sContent === undefined) return MISSING;
    const sChanges = sRows.map(([aRevision, aName, , aAction, aSource, aAt]) => ({ revision: aRevision, action: aAction, source: aSource ?? undefined, name: aName, at: toMillis(aAt) }));
    return { ok: true, data: { id: aId, name: sName, kind: sKind, version: sVersion, updated: sChanges[0].at, workspace: sWorkspace ?? DEFAULT_WORKSPACE, changes: sChanges, content: sContent } };
};

/** The workspace or folder itself, and every folder under it. */
export const withFolders = (aWorkspaces: readonly Workspace[], aId: string): Set<string> => {
    const sIds = new Set([aId]);
    // a folder comes after what it is in
    for (const { id, parent } of aWorkspaces) if (parent && sIds.has(parent)) sIds.add(id);
    return sIds;
};

/**
 * Puts each folder, by name, after what it is in, and what is in a workspace that is gone in the default one, which is
 * there while it holds something.
 */
export const arrangeWorkspaces = ({ docs, workspaces }: WorkspaceList): WorkspaceList => {
    const sIds = new Set(workspaces.map(({ id }) => id));
    const sTops = workspaces.filter(({ parent }) => !parent);
    const sFolders = new Map<string, Workspace[]>();
    for (const aFolder of workspaces) {
        if (!aFolder.parent) continue;
        const parent = sIds.has(aFolder.parent) ? aFolder.parent : DEFAULT_WORKSPACE;
        sFolders.set(parent, [...(sFolders.get(parent) ?? []), { ...aFolder, parent }]);
    }
    const spread = (aOne: Workspace): Workspace[] => [
        aOne,
        ...(sFolders.get(aOne.id) ?? []).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', undefined, { numeric: true })).flatMap(spread),
    ];
    const sDocs = docs.map((aDoc) => (aDoc.workspace === DEFAULT_WORKSPACE || sIds.has(aDoc.workspace) ? aDoc : { ...aDoc, workspace: DEFAULT_WORKSPACE }));
    const sNeedsDefault =
        !sIds.has(DEFAULT_WORKSPACE) && (!sTops.length || sFolders.has(DEFAULT_WORKSPACE) || sDocs.some(({ workspace }) => workspace === DEFAULT_WORKSPACE));
    const sArranged = (sNeedsDefault ? [{ id: DEFAULT_WORKSPACE }, ...sTops] : sTops).flatMap(spread);
    // two windows can each have put one of two folders in the other: such a ring hangs from nothing, and is let down in the default one
    const sLost = workspaces.find(({ id }) => !sArranged.some((aOne) => aOne.id === id));
    if (sLost) return arrangeWorkspaces({ docs, workspaces: workspaces.map((aOne) => (aOne === sLost ? { ...aOne, parent: DEFAULT_WORKSPACE } : aOne)) });
    return { docs: sDocs, workspaces: sArranged };
};

const readList = async (): Promise<WorkspaceList> => {
    const sDocs = new Map<string, WorkspaceDoc>();
    const sWorkspaces: (Workspace & { made: number })[] = [];
    const sColumns = await withWorkspace('DOC_ID, REVISION, NAME, KIND, CREATED_AT, ACTION');
    for (const [aId, aRevision, aName, aKind, aAt, aAction, aWorkspace] of await read(`SELECT ${sColumns} FROM ${table()} WHERE IS_LATEST = 1`)) {
        // the default one's name is written down only once it is given one
        if (aKind === WORKSPACE_KIND)
            sWorkspaces.push({
                id: aId,
                ...(aId === DEFAULT_WORKSPACE && aAction !== 'rename' ? {} : { name: aName }),
                ...(aWorkspace ? { parent: aWorkspace } : {}),
                made: Number(aAt),
            });
        else if ((sDocs.get(aId)?.version ?? 0) < aRevision)
            sDocs.set(aId, { id: aId, name: aName, kind: aKind, version: aRevision, updated: toMillis(aAt), workspace: aWorkspace ?? DEFAULT_WORKSPACE });
    }
    const rank = ({ id }: Workspace) => (id === DEFAULT_WORKSPACE ? 0 : 1);
    return arrangeWorkspaces({
        docs: [...sDocs.values()].sort((a, b) => b.updated - a.updated),
        workspaces: sWorkspaces.sort((a, b) => rank(a) - rank(b) || a.made - b.made).map(({ id, name, parent }) => ({ id, ...(name === undefined ? {} : { name }), ...(parent ? { parent } : {}) })),
    });
};

/** Every document and workspace. None but the default workspace before the first document is saved: the table is made with it. */
export const listWorkspaceDocs = () =>
    answer<WorkspaceList>(async () => ({ ok: true, data: (await hasOwnTable(TABLE_NAME)) ? await readList() : arrangeWorkspaces({ docs: [], workspaces: [] }) }));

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

/** Counted as the table does: a Korean letter is three. */
export const bytesOf = (aText: string) => new Blob([aText]).size;
const isTooLarge = (aContent: string) => bytesOf(aContent) > MAX_CONTENT_BYTES;
const TOO_LARGE: WorkspaceFailure = { ok: false, cause: 'failed', code: 'too-large', reason: 'The document is larger than 512 KiB.' };
/** Counted in bytes, as the table does: a Korean letter is three. */
export const isNameTooLong = (aName: string) => bytesOf(aName) > MAX_NAME_BYTES;
const LONG_NAME: WorkspaceFailure = { ok: false, cause: 'failed', code: 'name-too-long', reason: 'This name is too long.' };

/** The account whose table was made or checked in this page. */
let sReadyFor = '';

/** Does `aWrite` once the table is there: the first one makes it, and `aReport` is told how that goes. */
const inTable = async <T>(aWrite: () => Promise<T>, aNote: string, aReport?: SetupReport): Promise<WorkspaceResult<T>> => {
    const sAccount = accountName();
    if (sReadyFor === sAccount && !aReport) {
        try {
            return { ok: true, data: await aWrite() };
        } catch (aError) {
            // the table may have been dropped since: the next try looks
            sReadyFor = '';
            throw aError;
        }
    }
    const sSetup = await setUpOwnTable(DOCUMENT_TABLE, async () => ({ data: await aWrite(), note: aNote }), aReport);
    if (!sSetup.ok) return setupFailed(sSetup);
    sReadyFor = sAccount;
    return { ok: true, data: sSetup.data };
};

/** Makes the document in that workspace. The first one makes the table too; `aReport` is told how that goes. */
export const createWorkspaceDoc = (aName: string, aKind: string, aContent: string, aWorkspace: string, aReport?: SetupReport) =>
    answer<WorkspaceDocView>(async () => {
        if (isTooLarge(aContent)) return TOO_LARGE;
        if (isNameTooLong(aName)) return LONG_NAME;
        const sId = generateUUID();
        const sDone = await inTable(
            async () => {
                const sHasColumn = await hasWorkspaceColumn();
                await write(
                    `INSERT INTO ${table()} (${COLUMNS}${sHasColumn ? `, ${WORKSPACE_COLUMN}` : ''}) VALUES (${sqlString(sId)}, 1, ${sqlString(aName)}, ${sqlString(aKind)}, 'save', NULL, SYSDATE, ${sqlLongString(aContent)}, 1${sHasColumn ? `, ${sqlString(aWorkspace)}` : ''})`,
                );
            },
            'v1',
            aReport,
        );
        return sDone.ok ? afterSaved(() => viewOf(sId)) : sDone;
    });

/** Puts in the version after `aDoc.version`, the latest one the caller knows of. `aRow` is what the INSERT takes, its columns first. */
const addVersion = async (aDoc: Pick<WorkspaceDoc, 'id' | 'version'>, aRow: (aNext: number) => string | Promise<string>): Promise<WorkspaceResult<WorkspaceDocView>> => {
    const sNext = aDoc.version + 1;
    let sRow: string;
    try {
        const sLatest = await latestOf(aDoc.id);
        if (sLatest === undefined) return MISSING;
        if (sLatest !== aDoc.version) return CONFLICT;
        sRow = await aRow(sNext);
    } catch (aError) {
        if (!(aError instanceof StatementError)) throw aError;
        sColumnFor = '';
        return {
            ok: false,
            cause: 'failed',
            reason: aError.message,
            ...(aError instanceof NoAnswerError || !aError.reason ? { code: 'no-response' as const } : {}),
            beforeWrite: true,
        };
    }
    const sWhere = `WHERE DOC_ID = ${sqlString(aDoc.id)} AND REVISION`;
    try {
        await write(`INSERT INTO ${table()} ${sRow}`);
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

type DocVersion = Pick<WorkspaceDoc, 'id' | 'name' | 'kind' | 'version'>;

/** Saves the content as the document's next version. */
export const saveWorkspaceDoc = (aDoc: DocVersion, aContent: string) =>
    answer<WorkspaceDocView>(async () => {
        if (isTooLarge(aContent)) return TOO_LARGE;
        return addVersion(aDoc, async (aNext) => {
            // the workspace it is in now: it may have been moved since the caller read it
            const sRows = (await hasWorkspaceColumn())
                ? await read(`SELECT ${WORKSPACE_COLUMN} FROM ${table()} WHERE DOC_ID = ${sqlString(aDoc.id)} AND REVISION = ${aDoc.version}`)
                : undefined;
            const sWorkspace = sRows?.[0]?.[0];
            return `(${COLUMNS}${sRows ? `, ${WORKSPACE_COLUMN}` : ''}) VALUES (${sqlString(aDoc.id)}, ${aNext}, ${sqlString(aDoc.name)}, ${sqlString(aDoc.kind)}, 'save', NULL, SYSDATE, ${sqlLongString(aContent)}, 1${sRows ? `, ${sWorkspace == null ? 'NULL' : sqlString(sWorkspace)}` : ''})`;
        });
    });

/** Makes a next version holding what `aRevision` held. */
export const restoreWorkspaceDoc = (aDoc: DocVersion, aRevision: number) =>
    answer(() =>
        addVersion(
            aDoc,
            async (aNext) =>
                `(${await withWorkspace(COLUMNS)}) SELECT ${await withWorkspace(`DOC_ID, ${aNext}, ${sqlString(aDoc.name)}, KIND, 'restore', REVISION, SYSDATE, CONTENT, 1`)} FROM ${table()} WHERE DOC_ID = ${sqlString(aDoc.id)} AND REVISION = ${aRevision}`,
        ),
    );

/** Makes a next version with the same content and another name. */
export const renameWorkspaceDoc = (aDoc: Pick<WorkspaceDoc, 'id' | 'version'>, aName: string) =>
    answer(async () => {
        if (isNameTooLong(aName)) return LONG_NAME;
        return addVersion(
            aDoc,
            // a SELECT that fills a row cannot name NULL, so SOURCE_REV is left out
            async (aNext) =>
                `(${await withWorkspace(COLUMNS.replace('SOURCE_REV, ', ''))}) SELECT ${await withWorkspace(`DOC_ID, ${aNext}, ${sqlString(aName)}, KIND, 'rename', SYSDATE, CONTENT, 1`)} FROM ${table()} WHERE DOC_ID = ${sqlString(aDoc.id)} AND REVISION = ${aDoc.version}`,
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

/** Puts the document, with every version of it, in another workspace. It makes no new version. */
export const moveWorkspaceDoc = (aId: string, aWorkspace: string) =>
    answer<undefined>(async () => {
        if ((await latestOf(aId)) === undefined) return MISSING;
        if (!(await hasWorkspaceColumn())) return NO_WORKSPACES;
        await write(`UPDATE ${table()} SET ${WORKSPACE_COLUMN} = ${sqlString(aWorkspace)} WHERE DOC_ID = ${sqlString(aId)}`);
        return { ok: true, data: undefined };
    });

const workspaceIds = async (): Promise<string[]> => (await read(`SELECT DOC_ID FROM ${table()} WHERE KIND = '${WORKSPACE_KIND}'`)).map(([aId]) => aId);
const insertWorkspace = (aId: string, aName: string, aParent?: string) =>
    write(
        `INSERT INTO ${table()} (DOC_ID, REVISION, NAME, KIND, ACTION, CREATED_AT, IS_LATEST${aParent ? `, ${WORKSPACE_COLUMN}` : ''}) VALUES (${sqlString(aId)}, 1, ${sqlString(aName)}, '${WORKSPACE_KIND}', 'save', SYSDATE, 1${aParent ? `, ${sqlString(aParent)}` : ''})`,
    );
/** The default workspace's own row: it is there to be seen beside others, and to hold a name. */
const insertDefault = async () => {
    try {
        await insertWorkspace(DEFAULT_WORKSPACE, DEFAULT_WORKSPACE);
    } catch (aError) {
        // refused by the index: another window put it in first
        if (aError instanceof StatementError && !(aError instanceof NoAnswerError) && (await workspaceIds()).includes(DEFAULT_WORKSPACE)) return;
        throw aError;
    }
};

/** Makes a workspace, or a folder in `aParent`. */
export const createWorkspace = (aName: string, aParent?: string, aReport?: SetupReport) =>
    answer<Workspace>(async () => {
        if (isNameTooLong(aName)) return LONG_NAME;
        const id = generateUUID();
        const sDone = await inTable(
            async () => {
                if (!(await hasWorkspaceColumn())) return NO_WORKSPACES;
                const sIds = await workspaceIds();
                if (aParent && aParent !== DEFAULT_WORKSPACE && !sIds.includes(aParent)) return MISSING;
                // the one there was until now stays, though nothing is in it. One deleted since does not come back, but for a folder in it
                if (!sIds.length || (aParent === DEFAULT_WORKSPACE && !sIds.includes(aParent))) await insertDefault();
                await insertWorkspace(id, aName, aParent);
                return undefined;
            },
            aName,
            aReport,
        );
        if (!sDone.ok) return sDone;
        return sDone.data ?? { ok: true, data: { id, name: aName, ...(aParent ? { parent: aParent } : {}) } };
    });

export const renameWorkspace = (aId: string, aName: string) =>
    answer<undefined>(async () => {
        if (isNameTooLong(aName)) return LONG_NAME;
        const sDone = await inTable(async () => {
            const sIds = await workspaceIds();
            if (!sIds.includes(aId)) {
                if (aId !== DEFAULT_WORKSPACE) return false;
                await insertDefault();
            }
            await write(`UPDATE ${table()} SET NAME = ${sqlString(aName)}, ACTION = 'rename' WHERE DOC_ID = ${sqlString(aId)} AND KIND = '${WORKSPACE_KIND}'`);
            return true;
        }, aName);
        if (!sDone.ok) return sDone;
        return sDone.data ? { ok: true, data: undefined } : MISSING;
    });

/** Puts the folder, with all that is in it, in another workspace or folder: only its own row says where it is. */
export const moveWorkspace = (aId: string, aParent: string) =>
    answer<undefined>(async () => {
        const sIds = await workspaceIds();
        if (!sIds.includes(aId)) return MISSING;
        if (!sIds.includes(aParent)) {
            if (aParent !== DEFAULT_WORKSPACE) return MISSING;
            await insertDefault();
        }
        await write(`UPDATE ${table()} SET ${WORKSPACE_COLUMN} = ${sqlString(aParent)} WHERE DOC_ID = ${sqlString(aId)} AND KIND = '${WORKSPACE_KIND}'`);
        return { ok: true, data: undefined };
    });

/** What goes with a workspace or a folder: the documents in it and in the folders under it, at their versions, how many versions are kept of them all, and how many folders. */
export interface WorkspaceContents {
    docs: WorkspaceDoc[];
    versions: number;
    folders: number;
}
const inList = (aIds: readonly string[]) => aIds.map(sqlString).join(', ');
const idsOf = (aDocs: readonly WorkspaceDoc[]) => aDocs.map(({ id }) => id);
const inside = ({ docs, workspaces }: WorkspaceList, aId: string) => {
    const sIds = withFolders(workspaces, aId);
    return { ids: [...sIds], docs: docs.filter(({ workspace }) => sIds.has(workspace)) };
};

export const getWorkspaceContents = (aId: string) =>
    answer<WorkspaceContents>(async () => {
        if (!(await hasOwnTable(TABLE_NAME))) return { ok: true, data: { docs: [], versions: 0, folders: 0 } };
        const { docs, ids } = inside(await readList(), aId);
        const versions = docs.length ? Number((await read(`SELECT COUNT(*) FROM ${table()} WHERE DOC_ID IN (${inList(idsOf(docs))})`))[0]?.[0] ?? 0) : 0;
        return { ok: true, data: { docs, versions, folders: ids.length - 1 } };
    });

/** Deletes the workspace or folder with the folders and documents in it, which documents are to be those the caller knows of, at those versions. The last workspace stays. */
export const deleteWorkspace = (aId: string, aExpected: readonly Pick<WorkspaceDoc, 'id' | 'version'>[]) =>
    answer<undefined>(async () => {
        const sList = await readList();
        const sTarget = sList.workspaces.find(({ id }) => id === aId);
        if (!sTarget) return { ok: true, data: undefined };
        const { ids, docs: sDocs } = inside(sList, aId);
        const sIsLast = !sTarget.parent && sList.workspaces.filter(({ parent }) => !parent).length < 2;
        const isKnown = ({ id, version }: WorkspaceDoc) => aExpected.some((aDoc) => aDoc.id === id && aDoc.version === version);
        if (sIsLast || sDocs.length !== aExpected.length || !sDocs.every(isKnown)) return CONFLICT;
        if (sDocs.length) await write(`DELETE FROM ${table()} WHERE DOC_ID IN (${inList(idsOf(sDocs))})`);
        // one saved in between stays, and the workspace with it
        const sLeft = await readList();
        if (sLeft.docs.some(({ workspace }) => ids.includes(workspace))) return CONFLICT;
        await write(`DELETE FROM ${table()} WHERE DOC_ID IN (${inList(ids)}) AND KIND = '${WORKSPACE_KIND}'`);
        return { ok: true, data: undefined };
    });
