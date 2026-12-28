import { sqlString } from '@/utils/queryText';
import { NoAnswerError, readData, readRows, runStatement, StatementError } from './sysTable';

// Stages (#1610): folders of the server registered with a name, whose files a SELECT reads in place with
// READ('@OWNER.STAGE/path'). A server without them refuses M$SYS_STAGES as a table it does not know.

/** Files asked of each stage. */
const LISTED_FILES = 500;

/** Every stage visible to this account, ordered consistently. */
const STAGES_SQL = 'SELECT OWNER_NAME, NAME, PROVIDER, ACCESS_MODE, CAN_READ, CAN_WRITE, COMMENT, LOCATION FROM M$SYS_STAGES ORDER BY OWNER_NAME, NAME';

/** What READ tells apart by the file's name. A compressed text is read as it is. */
const FORMATS: readonly (readonly [RegExp, string])[] = [
    [/\.csv(\.gz|\.gzip|\.zst|\.zstd)?$/i, 'CSV'],
    [/\.tsv(\.gz|\.gzip|\.zst|\.zstd)?$/i, 'TSV'],
    [/\.(jsonl|ndjson)(\.gz|\.gzip|\.zst|\.zstd)?$/i, 'JSON Lines'],
    [/\.json(\.gz|\.gzip|\.zst|\.zstd)?$/i, 'JSON'],
    [/\.parquet$/i, 'Parquet'],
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
    name: string;
    canRead: boolean;
    canWrite: boolean;
    comment: string;
    /** The server's folder. Empty for an account it is not told to: neither SYS nor the stage's owner. */
    folder: string;
}

/** Every stage this account sees, with the ones it may not read. */
const readStages = async (): Promise<Stage[]> =>
    (await readRows(STAGES_SQL)).map(([aOwner, name, , , aCanRead, aCanWrite, aComment, aFolder]) => ({
        stage: `${aOwner}.${name}`,
        name,
        canRead: Number(aCanRead) === 1,
        canWrite: Number(aCanWrite) === 1,
        comment: aComment ?? '',
        folder: aFolder ?? '',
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
    modified: Math.floor(Number(aModified) / 1e6),
    format: formatOfFile(path),
});

/** Check the selected file even when it falls outside the first page of the listing. */
export const readStageEntry = (aStage: string, aPath: string): Promise<StageResult<StageEntry | undefined>> =>
    answer(async () => {
        const [sRow] = await readRows(`${entriesSql(aStage)} AND RELATIVE_PATH = ${sqlString(aPath)} LIMIT 1`);
        return sRow?.[0] === aPath ? entryOf(aStage, sRow) : undefined;
    });

const readEntries = async (aStage: string) => {
    const sRows = await readRows(`${entriesSql(aStage)} ORDER BY RELATIVE_PATH LIMIT ${LISTED_FILES + 1}`);
    const isCut = sRows.length > LISTED_FILES;
    const files = sRows.slice(0, LISTED_FILES).map((aRow) => entryOf(aStage, aRow));
    return { files, isCut };
};
/** Every file of a stage, those READ cannot read too; `isCut` when there are more than are listed. */
export const listStageEntries = (aStage: string) => answer(() => readEntries(aStage));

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
};

/** The file as a SELECT reads it: goes after FROM. An option is one of READ's own, `name=value` (`all_varchar=true`). */
export const stageSource = ({ stage, path, clocks = [] }: FileRef, ...aOptions: readonly string[]) =>
    `READ(${[`@${stage}/${path}`, ...clocks.map((aName) => `type.${aName}=TIMESTAMP WITHOUT TIME ZONE`), ...aOptions].map((aPart) => sqlString(aPart)).join(', ')})`;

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
export const isTextFile = ({ path }: FileRef) => /^[CT]SV$/.test(formatOfFile(path) ?? '');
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

export const countStageRows = (aFile: FileRef, ...aOptions: readonly string[]) =>
    answer(async () => Number((await readRows(`SELECT COUNT(*) FROM ${stageSource(aFile, ...aOptions)}`))[0]?.[0] ?? 0));

/** Whether this account has a stage with the name already. */
export const hasStage = (aName: string, aOwner: string) =>
    answer(async () => (await readRows(STAGES_SQL)).some(([aStageOwner, aStage]) => aStage === aName.toUpperCase() && aStageOwner === aOwner.toUpperCase()));

/** Registers a folder of the server. `aName` is a plain identifier; the folder and its files stay as they are. */
export const createStage = (aName: string, aFolder: string, aCanWrite: boolean) =>
    answer(() => runStatement(`CREATE STAGE ${aName} LOCATION ${sqlString(aFolder)} ${aCanWrite ? 'READ WRITE' : 'READ ONLY'}`));

/** The server's code for a stage a query is reading, or a view is made of. It does not tell the two apart. */
const IN_USE = /\bERR-2031\b/;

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
