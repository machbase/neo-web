import { sqlString } from '@/utils/queryText';
import { NoAnswerError, readData, readRows, runStatement, StatementError } from './sysTable';

// Stages (#1610): folders of the server registered with a name, whose files a SELECT reads in place with
// READ('@OWNER.STAGE/path'). A server without them refuses M$SYS_STAGES as a table it does not know.

/** Files asked of each stage. */
const LISTED_FILES = 500;

/** Every stage visible to this account, ordered consistently. */
const STAGES_SQL = 'SELECT OWNER_NAME, NAME, PROVIDER, ACCESS_MODE, CAN_READ, CAN_WRITE, COMMENT, LOCATION, CREATED_TIME FROM M$SYS_STAGES ORDER BY OWNER_NAME, NAME';

/** What a file is by its name. A compressed text is read as it is; what a TXT holds is told by reading it (withFormat). */
const FORMATS: readonly (readonly [RegExp, string])[] = [
    [/\.csv(\.gz|\.gzip|\.zst|\.zstd)?$/i, 'CSV'],
    [/\.tsv(\.gz|\.gzip|\.zst|\.zstd)?$/i, 'TSV'],
    [/\.(jsonl|ndjson)(\.gz|\.gzip|\.zst|\.zstd)?$/i, 'JSON Lines'],
    [/\.json(\.gz|\.gzip|\.zst|\.zstd)?$/i, 'JSON'],
    [/\.parquet$/i, 'Parquet'],
    [/\.txt(\.gz|\.gzip|\.zst|\.zstd)?$/i, 'TXT'],
];

export interface StageFile {
    /** OWNER.NAME, as SQL takes it. */
    stage: string;
    /** From the stage's folder: sub/file.csv. */
    path: string;
    size: number;
    /** In milliseconds. */
    modified: number;
    format: string;
}

export interface StageFiles {
    /** The files READ can read. */
    files: StageFile[];
    /** The stages whose files could not be listed, and why. */
    unread: { stage: string; reason: string; unanswered?: true }[];
    /** The stages with more files than were asked for. */
    cut: string[];
}

/** `unanswered`: no answer came back, so a screen says that in its own words (stageModel failureText). */
export type StageResult<T> = { ok: true; data: T } | { ok: false; reason: string; unanswered?: true };

const answer = async <T>(aWork: () => Promise<T>): Promise<StageResult<T>> => {
    try {
        return { ok: true, data: await aWork() };
    } catch (aError) {
        // a request cancelled with its session is the caller's to drop
        if (!(aError instanceof StatementError)) throw aError;
        return { ok: false, reason: aError.message, ...(aError instanceof NoAnswerError || !aError.reason ? { unanswered: true } : {}) };
    }
};

export const formatOfFile = (aPath: string) => FORMATS.find(([aPattern]) => aPattern.test(aPath))?.[1];

export interface Stage {
    /** OWNER.NAME, as SQL takes it. */
    stage: string;
    owner: string;
    name: string;
    canRead: boolean;
    /** This account may write new files now: nobody may while the stage is read only. */
    canWrite: boolean;
    /** Its mode, for every account: read only, or read and write. */
    isWritable: boolean;
    comment: string;
    /** The server's folder. Empty for an account it is not told to: neither SYS nor the stage's owner. */
    folder: string;
    /** When it was registered, in milliseconds. */
    createdAt: number;
}

const millisOf = (aNanos: unknown) => Math.floor(Number(aNanos) / 1e6);

/** Every stage this account sees, with the ones it may not read. */
const readStages = async (): Promise<Stage[]> =>
    (await readRows(STAGES_SQL)).map(([owner, name, , aMode, aCanRead, aCanWrite, aComment, aFolder, aCreated]) => ({
        stage: `${owner}.${name}`,
        owner,
        name,
        canRead: Number(aCanRead) === 1,
        canWrite: Number(aCanWrite) === 1,
        isWritable: aMode === 'READ WRITE',
        comment: aComment ?? '',
        folder: aFolder ?? '',
        createdAt: millisOf(aCreated),
    }));
export const listStages = () => answer(readStages);

/** A file of a stage, readable or not. */
export type StageEntry = Omit<StageFile, 'format'> & { format?: string };

const entriesSql = (aStage: string) =>
    `SELECT RELATIVE_PATH, SIZE_BYTES, LAST_MODIFIED FROM READ(${sqlString(`@${aStage}/`)}, 'stage.recursive=true') WHERE ENTRY_TYPE = 'FILE'`;
const entryOf = (stage: string, [path, aSize, aModified]: any[]): StageEntry => ({
    stage,
    path,
    size: Number(aSize),
    modified: millisOf(aModified),
    format: formatOfFile(path),
});

/** Check the selected file even when it falls outside the first page of the listing. */
export const readStageEntry = (aStage: string, aPath: string): Promise<StageResult<StageEntry | undefined>> =>
    answer(async () => {
        const [sRow] = await readRows(`${entriesSql(aStage)} AND RELATIVE_PATH = ${sqlString(aPath)} LIMIT 1`);
        return sRow?.[0] === aPath ? entryOf(aStage, sRow) : undefined;
    });

const readEntries = async (aStage: string, aAnd = '') => {
    const sRows = await readRows(`${entriesSql(aStage)}${aAnd} ORDER BY RELATIVE_PATH LIMIT ${LISTED_FILES + 1}`);
    const isCut = sRows.length > LISTED_FILES;
    const files = sRows.slice(0, LISTED_FILES).map((aRow) => entryOf(aStage, aRow));
    return { files, isCut };
};
/** The files of a stage with the text in their path, past the end of its list too. */
export const findStageEntries = (aStage: string, aText: string) =>
    answer(() => readEntries(aStage, ` AND INSTR(LOWER(RELATIVE_PATH), ${sqlString(aText.toLowerCase())}) > 0`));
/** Every file of a stage, those READ cannot read too; `isCut` when there are more than are listed. */
export const listStageEntries = (aStage: string) => answer(() => readEntries(aStage));

export interface StageLevel {
    /** Paths from the stage's folder, each with a slash at its end. */
    folders: string[];
    files: StageEntry[];
    /** There is more in it than is listed. */
    isCut: boolean;
    /** The stage is read, and has no such folder. */
    isMissing?: true;
}

const levelSql = (aStage: string, aFolder: string) => `SELECT RELATIVE_PATH, ENTRY_TYPE, SIZE_BYTES, LAST_MODIFIED FROM READ(${sqlString(`@${aStage}/${aFolder}`)}, 'stage.recursive=false')`;

/** What is right in a folder of a stage: `''` is the stage's own, any other ends with a slash. `aFrom`: how many of it are listed already. */
export const listStageLevel = (aStage: string, aFolder: string, aFrom = 0) =>
    answer(async (): Promise<StageLevel> => {
        let sRows: any[][];
        try {
            sRows = await readRows(`${levelSql(aStage, aFolder)} ORDER BY ENTRY_TYPE, RELATIVE_PATH LIMIT ${aFrom ? `${aFrom}, ` : ''}${LISTED_FILES + 1}`);
        } catch (aError) {
            if (!aFolder || !(aError instanceof StatementError) || aError instanceof NoAnswerError) throw aError;
            // the refusal is the same for a folder that is gone and one that cannot be read: the folder over it tells them apart
            const sParent = aFolder.slice(0, aFolder.lastIndexOf('/', aFolder.length - 2) + 1);
            const sSame = await readRows(`${levelSql(aStage, sParent)} WHERE RELATIVE_PATH = ${sqlString(aFolder)}`).catch(() => undefined);
            if (sSame?.length !== 0) throw aError;
            return { folders: [], files: [], isCut: false, isMissing: true };
        }
        const sListed = sRows.slice(0, LISTED_FILES);
        const isFolder = ([, aType]: any[]) => aType === 'DIRECTORY';
        return {
            folders: sListed.filter(isFolder).map(([aPath]) => aPath),
            files: sListed.filter((aRow) => !isFolder(aRow)).map(([aPath, , aSize, aModified]) => entryOf(aStage, [aPath, aSize, aModified])),
            isCut: sRows.length > LISTED_FILES,
        };
    });

/** Paths from the stage's folder, without a slash at their end. */
export type StageFolders = readonly string[];
const LISTED_FOLDERS = 2000;

/** Every folder of a stage, one in another too, empty or not; undefined when there are more than are listed. */
export const listStageFolders = (aStage: string) =>
    answer(async (): Promise<StageFolders | undefined> => {
        const sRows = await readRows(
            `SELECT RELATIVE_PATH FROM READ(${sqlString(`@${aStage}/`)}, 'stage.recursive=true') WHERE ENTRY_TYPE = 'DIRECTORY' ORDER BY RELATIVE_PATH LIMIT ${LISTED_FOLDERS + 1}`,
        );
        return sRows.length > LISTED_FOLDERS ? undefined : sRows.map(([aPath]) => String(aPath).replace(/\/$/, ''));
    });

export type StagePermission = 'READ' | 'WRITE';
export interface StageGrant {
    grantor: string;
    grantee: string;
    permission: StagePermission;
    /** In milliseconds. */
    at: number;
}

/** Who was given what on a stage. SYS and the stage's owner are told all of it, another account what it was given itself. */
export const listStageGrants = (aStage: string) =>
    answer(async (): Promise<StageGrant[]> => {
        const [sOwner, sName] = aStage.split('.');
        const sRows = await readRows(
            'SELECT GRANTOR_NAME, GRANTEE_NAME, PRIVILEGE, GRANTED_TIME FROM M$SYS_STAGE_GRANTS' +
                ` WHERE OWNER_NAME = ${sqlString(sOwner)} AND STAGE_NAME = ${sqlString(sName)} ORDER BY GRANTEE_NAME, PRIVILEGE`,
        );
        return sRows.map(([grantor, grantee, permission, aAt]) => ({ grantor, grantee, permission, at: millisOf(aAt) }));
    });

/** Every account of the server. */
export const listAccounts = () => answer(async () => (await readRows('SELECT NAME FROM M$SYS_USERS ORDER BY NAME')).map(([aName]) => String(aName)));

/** The files READ can read, or those `aFormatOf` has a format for, of every stage this account reads. */
export const listStageFiles = (aFormatOf: (aPath: string) => string | undefined = formatOfFile) =>
    answer<StageFiles>(async () => {
        const sStages = (await readStages()).filter(({ canRead }) => canRead);
        const sResult: StageFiles = { files: [], unread: [], cut: [] };
        const sLists = await Promise.all(sStages.map(({ stage }) => listStageEntries(stage)));
        sLists.forEach((aList, aIndex) => {
            const { stage } = sStages[aIndex];
            if (!aList.ok) return sResult.unread.push({ stage, reason: aList.reason, ...(aList.unanswered ? { unanswered: true } : {}) });
            if (aList.data.isCut) sResult.cut.push(stage);
            for (const sFile of aList.data.files) {
                const format = aFormatOf(sFile.path);
                if (format) sResult.files.push({ ...sFile, format });
            }
        });
        return sResult;
    });

export type FileRef = Pick<StageFile, 'stage' | 'path'> & {
    /** Columns of a text file whose times name no zone (clocksOf): read as the file writes them, not as UTC. */
    clocks?: readonly string[];
    /** What a TXT file holds (withFormat): READ refuses an option on one it cannot tell. */
    holds?: 'csv' | 'jsonl' | 'json';
};

/** The file as a SELECT reads it: goes after FROM. An option is one of READ's own, `name=value` (`all_varchar=true`). */
export const stageSource = ({ stage, path, clocks = [], holds }: FileRef, ...aOptions: readonly string[]) =>
    `READ(${[`@${stage}/${path}`, ...(holds ? [`format=${holds}`] : []), ...clocks.map((aName) => `type.${aName}=TIMESTAMP WITHOUT TIME ZONE`), ...aOptions].map((aPart) => sqlString(aPart)).join(', ')})`;

/** The query that reads a file where it is. */
export const stageFileQuery = (aFile: FileRef) => `SELECT *\nFROM ${stageSource(aFile)}\nLIMIT 200;\n`;

export interface StageColumn {
    name: string;
    /** As the server reads it: string, double, int64, datetime, DATE, BOOLEAN, `TIMESTAMP WITHOUT TIME ZONE`… The type's name in the file is not told. */
    type: string;
}
/** A time read as an instant (nanoseconds from the epoch, in UTC); one without a time zone comes as text. */
export const isInstant = ({ type }: StageColumn) => /^datetime$/i.test(type);
export const isLocalTime = ({ type }: StageColumn) => /^timestamp without time zone$/i.test(type);

/** A text file, whose times the server takes for UTC when they name no zone, and does not tell. */
export const isTextFile = ({ path, holds }: FileRef) => holds === 'csv' || /^[CT]SV$/.test(formatOfFile(path) ?? '');
/** Text that ends in the zone its time is of. */
export const ZONE = /(?:Z|[+-]\d{2}:?\d{2})\s*$/i;
/** Of the columns read as instants, those the file writes without a zone. `aTexts` are the same rows as text (`all_varchar=true`). */
export const clocksOf = (aColumns: readonly StageColumn[], aTexts: readonly unknown[][]) =>
    aColumns.flatMap((aColumn, i) => (isInstant(aColumn) && !aTexts.some((aRow) => ZONE.test(String(aRow[i] ?? ''))) ? [aColumn.name] : []));

/** The file's columns, as read, and its first rows. */
export const readStageHead = (aFile: FileRef, aLimit: number, ...aOptions: readonly string[]) =>
    answer(async () => {
        const { columns = [], types = [], rows = [] } = await readData(`SELECT * FROM ${stageSource(aFile, ...aOptions)} LIMIT ${aLimit}`);
        return { columns: columns.map((name, i): StageColumn => ({ name, type: types[i] })), rows };
    });

/** A TXT file with what it holds, asked of the server: records of JSON, or else text cut by a separator. Any other as it is. */
export const withFormat = async <T extends FileRef>(aFile: T): Promise<T> => {
    if (aFile.holds || formatOfFile(aFile.path) !== 'TXT') return aFile;
    const [sLines, sWhole] = await Promise.all((['jsonl', 'json'] as const).map((holds) => readStageHead({ ...aFile, holds }, 1)));
    // no answer tells nothing of the file
    for (const sHead of [sLines, sWhole]) if (!sHead.ok && sHead.unanswered) throw new NoAnswerError(sHead.reason);
    // a line that is only a number or a quoted word is JSON too: it comes as the one column VALUE
    const hasFields = (aHead: typeof sLines) => aHead.ok && aHead.data.columns.length > 0 && !(aHead.data.columns.length === 1 && aHead.data.columns[0].name === 'VALUE');
    return { ...aFile, holds: hasFields(sLines) ? 'jsonl' : hasFields(sWhole) ? 'json' : 'csv' };
};

export const countStageRows = (aFile: FileRef, ...aOptions: readonly string[]) =>
    answer(async () => Number((await readRows(`SELECT COUNT(*) FROM ${stageSource(aFile, ...aOptions)}`))[0]?.[0] ?? 0));

/** Whether this account has a stage with the name already. */
export const hasStage = (aName: string, aOwner: string) =>
    answer(async () => (await readRows(STAGES_SQL)).some(([aStageOwner, aStage]) => aStage === aName.toUpperCase() && aStageOwner === aOwner.toUpperCase()));

/** Registers a folder of the server. `aName` is a plain identifier; the folder and its files stay as they are. */
export const createStage = (aName: string, aFolder: string, aCanWrite: boolean, aComment = '') =>
    answer(() =>
        runStatement(`CREATE STAGE ${aName} LOCATION ${sqlString(aFolder)} ${aCanWrite ? 'READ WRITE' : 'READ ONLY'}${aComment ? ` COMMENT ${sqlString(aComment)}` : ''}`),
    );

/** The server's code for a stage a query is reading, or a view is made of. It does not tell the two apart. */
const IN_USE = /\bERR-2031\b/;

export type StageChange = { ok: true } | { ok: false; cause: 'in-use' | 'refused' | 'no-response'; reason: string };

const change = async (aSql: string): Promise<StageChange> => {
    try {
        await runStatement(aSql);
        return { ok: true };
    } catch (aError) {
        // a request cancelled with its session is the caller's to drop
        if (!(aError instanceof StatementError)) throw aError;
        const cause = aError instanceof NoAnswerError || !aError.reason ? 'no-response' : IN_USE.test(aError.message) ? 'in-use' : 'refused';
        return { ok: false, cause, reason: aError.message };
    }
};

/** Gives a stage (OWNER.NAME) another name; its owner, its permissions and its files stay. `aName` is a plain identifier. */
export const renameStage = (aStage: string, aName: string) => change(`ALTER STAGE ${aStage} RENAME TO ${aName}`);
/** SYS alone may. The permissions to write that were given stay, and hold again once it is written again. */
export const setStageMode = (aStage: string, aIsWritable: boolean) => change(`ALTER STAGE ${aStage} SET ${aIsWritable ? 'READ WRITE' : 'READ ONLY'}`);
export const giveStage = (aStage: string, aAccount: string, aPermissions: readonly StagePermission[]) =>
    change(`GRANT ${aPermissions.join(', ')} ON STAGE ${aStage} TO ${aAccount}`);
export const revokeStage = (aStage: string, aAccount: string, aPermission: StagePermission) => change(`REVOKE ${aPermission} ON STAGE ${aStage} FROM ${aAccount}`);

/** `unsure`: neither the statement nor the list after it was answered. */
export interface DropFailure {
    ok: false;
    cause: 'in-use' | 'refused' | 'no-response' | 'unsure';
    reason: string;
}

/** Takes a stage (OWNER.NAME) off the server; its folder and the files in it stay. */
export const dropStage = async (aStage: string): Promise<{ ok: true } | DropFailure> => {
    let sError: StatementError;
    try {
        await runStatement(`DROP STAGE ${aStage}`);
        return { ok: true };
    } catch (aError) {
        // a request cancelled with its session is the caller's to drop
        if (!(aError instanceof StatementError)) throw aError;
        sError = aError;
    }
    // dropped elsewhere, or no answer came back: whether it is still there is asked of the list, not read from the error's words
    const sLeft = await listStages();
    if (sLeft.ok && !sLeft.data.some(({ stage }) => stage === aStage)) return { ok: true };
    const sUnanswered = sLeft.ok ? 'no-response' : 'unsure';
    return { ok: false, cause: sError instanceof NoAnswerError ? sUnanswered : IN_USE.test(sError.message) ? 'in-use' : 'refused', reason: sError.message };
};
