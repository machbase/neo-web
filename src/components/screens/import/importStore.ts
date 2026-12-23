import { useSyncExternalStore } from 'react';
import { ensureCurrentDatabase, getCurrentDatabaseName, isDatabaseWritable } from '@/api/repository/currentDatabase';
import { CutShortError, insertRows, type InsertRow } from '@/api/repository/importData';
import { listCatalogTables, readSchema, type CatalogSchema, type CatalogTable } from '@/api/repository/catalog';
import { listImportJobs, newJobId, type ImportJob, type ImportJobStatus } from '@/api/repository/importJobs';
import { listStageEntries, type StageColumn } from '@/api/repository/stages';
import { NoAnswerError, runStatement, StatementError } from '@/api/repository/sysTable';
import { E_COLUMN_FLAG } from '@/components/side/DBExplorer/utils';
import { registerTabSessionExit } from '@/features/tabs/runtime/sessionExit';
import { Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';
import { getUserName } from '@/utils';
import i18n from '@/i18n';
import { DEFAULT_LANGUAGE } from '@/i18n/languages';
import {
    byteLength,
    convert,
    describeColumns,
    describeFields,
    HAS_OFFSET,
    isLoadable,
    NEEDED,
    type Needed,
    type SourceColumn,
    type TargetColumn,
    type TimeReading,
} from './convert';
import { formatTime, parseTime, type TimeFormat } from './importTime';
import { columnsError, createTableSql, nameSql, suggestColumns, tableColumns, tableNameError, type NewTable, type NewTableKind } from './newTable';
import { createRecorder } from './loadRecord';
import { detectOptions, readRows, type Encoding, type ReadOptions, type ToldOptions } from './readRows';
import { FileFormatError, isJsonFile, isParquet, isSameFile, isStageSource, stageSourceOf, type ImportSource, type StageSource } from './source';
import { count, say, type Words } from './text';

// One import at a time (#1610), kept outside the tab: it goes on while the tab is hidden or closed, and is there when
// Import data is opened again. The rows are read from the file twice, once to check and once to load, a piece at a time.

export interface ImportFile {
    id: number;
    file: ImportSource;
    status: 'reading' | 'ready' | 'failed';
    /** Bytes read so far. */
    read: number;
    rows: number;
    columns: readonly string[];
    /** The most bytes a value of each column has. */
    bytes: readonly number[];
    /** What the file says its columns are, when it has types of its own. */
    fields?: readonly StageColumn[];
    /** Told from this one, when it is not the first: how it is encoded, and what its own columns hold. */
    encoding?: Encoding;
    described?: readonly SourceColumn[];
    reason?: Words;
}
export interface ImportOptions extends ReadOptions {
    timeFormat: TimeFormat;
    timeZone: string;
}

/** What there is to say of how a time is read: it is stored in UTC, it takes the zone picked, or only its format counts. */
export type TimeReadAs = 'utc' | 'zone' | TimeFormat;

/** A row that is not saved. */
export interface Problem {
    file: string;
    line: number;
    column: string;
    value: string;
    reason: Words;
}
export interface CheckState {
    status: 'running' | 'done' | 'failed';
    read: number;
    ok: number;
    left: number;
    /** The first ones; `left` counts them all. */
    problems: readonly Problem[];
    /** The first time in the file, as it is written and as it is read; one for each way its columns are read. */
    times: readonly { as: TimeReadAs; text: string; ns: string }[];
    /** A row is left out for a time in a unit that is only borrowed: told by hand, it could be saved. */
    isUnitUnsure?: boolean;
    reason?: Words;
}

export interface LoadedFile {
    name: string;
    rows: number;
    saved: number;
    left: number;
    refused: number;
    unknown: number;
    status: 'wait' | 'run' | 'done';
}
/** Rows of a batch the server did not answer for. */
export interface UnknownRows {
    file: number;
    from: number;
    to: number;
}
export interface LoadState {
    /** Its record in Load history. */
    job: string;
    /** Why the last write of the record did not go through. */
    unrecorded?: string;
    status: 'creating' | 'running' | 'stopping' | 'stopped' | 'failed' | 'done';
    path: string;
    table: string;
    /** Rows that passed the check. */
    total: number;
    files: readonly LoadedFile[];
    /** Whether this import made the table; absent when it was there before. */
    created?: 'no' | 'yes' | 'unknown';
    /** Time spent loading, without the pauses. */
    ms: number;
    /** Why it stopped before the end: the server refused a whole batch, answered none of it, or the file cannot be read. */
    cause?: 'create' | 'refused' | 'unasked' | 'unanswered' | 'file';
    reason?: Words;
    problems: readonly Problem[];
    unknownRows: readonly UnknownRows[];
}

/** A load that is done once more: the same way of reading, table and columns. */
export interface ImportAgain extends Pick<ImportJob, 'database' | 'user' | 'table'> {
    files: readonly string[];
    fromStage: boolean;
    spec: Partial<ImportSpec>;
}
/** What a load is recorded with, to be done again. */
export interface ImportSpec {
    version: 1;
    options: ImportOptions;
    /** Which of them the user has set: the others are told from the files again. */
    picked?: ImportState['picked'];
    columns: readonly string[];
    /** The file's column → the table's. */
    mapping: Readonly<Record<string, string>>;
    /** The table this load made. */
    newTable?: NewTable;
}

export interface ImportState {
    step: 0 | 1 | 2 | 3;
    /** Set until the files are read, and what was used last is put in. */
    again?: ImportAgain;
    /** Looking at the file without a table. */
    viewing: boolean;
    files: readonly ImportFile[];
    options: ImportOptions;
    /** What was told from the first file, by its id, to be named in the lists. */
    detected: Partial<ToldOptions> & { file?: number; timeFormat?: TimeFormat };
    /** The options the user has set: true to another than what is told, which stays; false back to that one. */
    picked: Partial<Record<'separator' | 'encoding' | 'timeFormat', boolean>>;
    columns: readonly SourceColumn[];
    sample: readonly (readonly string[])[];
    tables: { status: 'none' | 'loading' | 'ok' | 'error'; list: readonly CatalogTable[]; reason?: Words };
    isNew: boolean;
    table?: CatalogTable;
    schema?: CatalogSchema;
    schemaError?: Words;
    /** For each column of the file, the table's column it goes to; empty when it is not saved. */
    mapping: readonly string[];
    newTable: NewTable;
    check?: CheckState;
    /** The recorded loads into the table that is chosen, read with the check. */
    earlier: readonly ImportJob[];
    load?: LoadState;
}

const SAMPLE_ROWS = 200;
const MAX_PROBLEMS = 1000;
const MAX_REFUSED = 10_000;
const MIN_BATCH = 200;
const MAX_BATCH = 10_000;
const MAX_BATCH_CHARS = 1 << 21;
/** What a batch should take: often enough to show how it goes and to stop. */
const BATCH_MS = 800;

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const emptyState = (): ImportState => ({
    step: 0,
    viewing: false,
    files: [],
    options: { separator: ',', header: true, encoding: 'utf-8', timeFormat: 'iso', timeZone: browserZone() },
    detected: {},
    picked: {},
    columns: [],
    sample: [],
    tables: { status: 'none', list: [] },
    isNew: false,
    mapping: [],
    newTable: { name: '', kind: 'TAG', columns: [], autoId: false, tagName: null },
    earlier: [],
});

let sState = emptyState();
const sListeners = new Set<() => void>();
const replace = (aState: ImportState) => {
    sState = aState;
    sListeners.forEach((aListener) => aListener());
};
const update = (aChange: Partial<ImportState>) => replace({ ...sState, ...aChange });
const subscribe = (aListener: () => void) => {
    sListeners.add(aListener);
    return () => void sListeners.delete(aListener);
};
export const getImport = () => sState;
export const useImport = () => useSyncExternalStore(subscribe, getImport);

/** A later read, check or load takes the place of the one before it, and ends what that one was asking for. */
const turns = () => {
    let sControl = new AbortController();
    return {
        next: () => {
            sControl.abort();
            sControl = new AbortController();
            return sControl.signal;
        },
        end: () => sControl.abort(),
    };
};
const sScans = turns();
const sChecks = turns();
const sLoads = turns();
let sTableTurn = 0;
let sNextId = 1;

/** Where the load goes on from: a file, and how many of its rows are dealt with. */
let sPlace = { file: 0, rows: 0 };
let sBatchSize = 1000;
/** Rows the server refused, whole, for the download. */
let sRefused: { file: number; line: number; reason: string; row: readonly string[] }[] = [];
/** What this login has loaded, so the same file is not loaded twice unnoticed. */
let sLoaded: { file: ImportSource; path: string; saved: number; at: number }[] = [];
let sRecord: { createdAt: number; put: (aJob: ImportJob) => void; isDue: () => boolean } | undefined;
/** Rows are on their way: how they went has to be waited for. */
let sIsSending = false;

export const isLoading = (aLoad = sState.load) => !!aLoad && ['creating', 'running', 'stopping'].includes(aLoad.status);
const askBeforeLeaving = (aEvent: BeforeUnloadEvent) => aEvent.preventDefault();

/** Lets go of the files and starts over. */
export const resetImport = () => {
    for (const sTurns of [sScans, sChecks, sLoads]) sTurns.end();
    sTableTurn++;
    sRecord = undefined;
    sPlace = { file: 0, rows: 0 };
    sRefused = [];
    window.removeEventListener('beforeunload', askBeforeLeaving);
    replace(emptyState());
};
registerTabSessionExit(() => {
    sLoaded = [];
    resetImport();
});

/** Why the server did not do it: its own words, or that it gave none. */
const failureOf = (aError: unknown): Words => {
    const sReason = aError instanceof StatementError ? aError.reason : aError instanceof Error ? aError.message : '';
    return sReason || ((t) => t('workspace.no-response.error'));
};
const readFailure = (aError: unknown): Words => {
    if (aError instanceof FileFormatError) return aError.words;
    if (aError instanceof CutShortError) return (t) => t('workspace.import.file.cut-short.error');
    return aError instanceof StatementError ? failureOf(aError) : (t) => t('workspace.import.file.unreadable.error');
};

/** Every part quoted where it has to be, reserved words too. */
const pathOf = ({ database, user, name }: Pick<CatalogTable, 'database' | 'user' | 'name'>) => [database, user, name].map(nameSql).join('.');

// ---------- the files ----------

/** The file says itself what its columns are. */
export const isTyped = ({ files }: Pick<ImportState, 'files'>) => !!files[0]?.fields;

const columnsDiffer = (aFile: ImportFile, aFirst: ImportFile) =>
    isParquet(aFile.file.name) !== isParquet(aFirst.file.name) ||
    !aFile.columns.every((aName) => aFirst.columns.includes(aName)) ||
    (!isJsonFile(aFile.file.name) && aFile.columns.length !== aFirst.columns.length);

/** Tells how the first file is written, once for each that comes to be the first. What the user picked instead stays. */
const detectReading = async (aSignal: AbortSignal) => {
    const [{ id, file, status }] = sState.files;
    if (status !== 'reading' || sState.detected.file === id || isParquet(file.name)) return;
    const sFound = await detectOptions(file, aSignal).catch(() => undefined);
    // when it cannot be read, the scan says so
    if (aSignal.aborted || !sFound) return;
    const { detected, options, picked } = sState;
    update({
        detected: { ...detected, ...sFound, file: id },
        options: {
            ...options,
            separator: picked.separator ? options.separator : sFound.separator,
            encoding: picked.encoding ? options.encoding : sFound.encoding,
        },
    });
};

/** Its first bytes did not tell how the first file is encoded. */
const tellFirst = (encoding: Encoding) => update({ detected: { ...sState.detected, encoding, isPlain: undefined }, options: { ...sState.options, encoding } });

/** Whether the separator that is picked leaves the lines whole, where the one told from the file cuts them. */
export const isUnsplit = ({ files: [sFirst], options, detected }: ImportState) =>
    !!detected.splits &&
    detected.file === sFirst.id &&
    options.separator !== detected.separator &&
    !isJsonFile(sFirst.file.name) &&
    sFirst.columns.length === 1;

/** How a file is read. Each may be encoded in its own way, unless one is picked for them all. */
export const readingOf = ({ options, picked }: ImportState, { encoding }: Pick<ImportFile, 'encoding'>): ImportOptions =>
    encoding && !picked.encoding ? { ...options, encoding } : options;

/** Reads the files that are not read yet, to the end: their columns, how many rows, how long the values are. */
const scan = async () => {
    const sSignal = sScans.next();
    const isStale = () => sSignal.aborted;
    await detectReading(sSignal);
    if (isStale()) return;
    const put = (aId: number, aChange: Partial<ImportFile>) =>
        update({ files: sState.files.map((aFile) => (aFile.id === aId ? { ...aFile, ...aChange } : aFile)) });
    for (const { id, file, status } of sState.files) {
        if (status !== 'reading') continue;
        const isFirst = () => sState.files[0]?.id === id;
        let rows = 0;
        const bytes: number[] = [];
        let columns: readonly string[] = [];
        let fields: ImportFile['fields'];
        let sSample: string[][] = [];
        // the rows on the screen are not this file's, or not read this way
        const clearSample = () => isFirst() && !rows && !fields && update({ columns: [], sample: [] });
        try {
            const sTold = isFirst() || isParquet(file.name) ? undefined : await detectOptions(file, sSignal);
            if (isStale()) return;
            const encoding = sTold?.encoding;
            put(id, { encoding });
            const { detected, picked } = sState;
            const sIsPlain = !picked.encoding && (sTold ?? (detected.file === id ? detected : undefined))?.isPlain;
            const onEncoding = sIsPlain ? (aTold: Encoding) => !isStale() && (sTold ? put(id, { encoding: aTold }) : tellFirst(aTold)) : undefined;
            for await (const sBatch of readRows(file, { ...readingOf(sState, { encoding }), onEncoding }, undefined, sSignal)) {
                if (isStale()) return;
                [columns, fields] = [sBatch.columns, sBatch.fields];
                rows += sBatch.rows.length;
                for (const sRow of sBatch.rows)
                    for (let i = 0; i < columns.length; i++) {
                        const sBytes = byteLength(sRow[i] ?? '');
                        if (!(sBytes <= bytes[i])) bytes[i] = sBytes;
                    }
                put(id, { rows, columns, bytes, fields, read: sBatch.bytes });
                if (sSample.length < SAMPLE_ROWS && (sBatch.rows.length || fields)) {
                    sSample = [...sSample, ...sBatch.rows.slice(0, SAMPLE_ROWS - sSample.length)];
                    if (isFirst()) showSample(columns, sSample);
                }
            }
            if (isStale()) return;
            clearSample();
            if (!rows) put(id, { status: 'failed', reason: (t) => t('workspace.import.file.empty.error') });
            else if (!isFirst() && sState.files[0].status !== 'failed' && columnsDiffer(sState.files.find((aFile) => aFile.id === id)!, sState.files[0])) {
                const { name } = sState.files[0].file;
                put(id, { status: 'failed', reason: (t) => t('workspace.import.file.differs.error', { file: name }) });
            } else {
                // a JSON file may bring more columns after its first rows
                if (isFirst()) showSample(columns, sSample);
                else put(id, { described: describe(columns, sSample, undefined, fields) });
                put(id, { status: 'ready', read: file.size });
            }
        } catch (aError) {
            // the server refuses to read a file that is gone in words that do not say so
            const sIsRefused = aError instanceof StatementError && !(aError instanceof NoAnswerError);
            const sWhy = sIsRefused ? await assertUnchanged([{ file }]).catch((aFound) => aFound) : undefined;
            if (isStale()) return;
            clearSample();
            put(id, { status: 'failed', reason: readFailure(sWhy instanceof FileFormatError ? sWhy : aError) });
        }
    }
    if (!sState.files.every(({ status }) => status === 'ready')) return;
    offerColumns();
    if (sState.again && sState.step === 0 && !isUnsplit(sState)) await repeatChoices(sState.again);
};

const describe = (aNames: readonly string[], aRows: readonly (readonly string[])[], aBytes?: readonly number[], aFields = sState.files[0]?.fields) =>
    aFields ? describeFields(aFields, aRows, aBytes) : describeColumns(aNames, aRows, aBytes);

const showSample = (aColumns: readonly string[], aRows: readonly (readonly string[])[]) => {
    const columns = describe(aColumns, aRows);
    if (isTyped(sState)) return update({ columns, sample: aRows });
    // no column has a time's name: a number that could be one is read so if it is sent to a time column
    const timeFormat = columns.find((aColumn) => aColumn.timeFormat)?.timeFormat ?? columns.find(({ told }) => told)?.told;
    const { again, detected, options } = sState;
    const picked = { ...sState.picked };
    // set back to what was told last time: these files tell another
    if (again && !picked.timeFormat && timeFormat !== options.timeFormat) picked.timeFormat = undefined;
    update({
        columns,
        sample: aRows,
        picked,
        detected: { ...detected, timeFormat },
        options: timeFormat && !picked.timeFormat ? { ...options, timeFormat } : options,
    });
};

let sOffered = '';
/** With every file read: the columns' longest values are known, and what each could be saved as. */
const offerColumns = () => {
    const sNames = sState.columns.map(({ name }) => name);
    const sBytes = sNames.map((aName) => Math.max(0, ...sState.files.map((aFile) => aFile.bytes[aFile.columns.indexOf(aName)] ?? 0)));
    const columns = describe(sNames, sState.sample, sBytes);
    // one more file with the same columns leaves the choices already made
    const sOffer = JSON.stringify(columns.map(({ name, type }) => [name, type]));
    if (sOffer === sOffered && sState.newTable.columns.length) return update({ columns });
    sOffered = sOffer;
    update({
        columns,
        newTable: { ...sState.newTable, columns: suggestColumns(sState.newTable.kind, columns) },
        mapping: sState.schema ? matchColumns(columns, sState.schema) : [],
    });
};

export const addFiles = async (aFiles: readonly ImportSource[]) => {
    if (isLoading()) return;
    if (sState.load) resetImport();
    const sNew = aFiles
        // the same file chosen again
        .filter((aFile) => !sState.files.some(({ file }) => isSameFile(file, aFile)))
        .map((file): ImportFile => ({ id: sNextId++, file, status: 'reading', read: 0, rows: 0, columns: [], bytes: [] }));
    if (!sNew.length) return;
    update({ files: [...sState.files, ...sNew], step: 0, viewing: false, check: undefined });
    await scan();
};

const unread = (aFile: ImportFile): ImportFile => ({
    ...aFile,
    status: 'reading',
    read: 0,
    rows: 0,
    columns: [],
    encoding: undefined,
    described: undefined,
    reason: undefined,
});

/** Leaves only these files, and reads what is not read yet. */
const keepFiles = (aFiles: readonly ImportFile[]) => {
    // the first one's columns are what the others are held to
    const sFirstGone = sState.files[0].id !== aFiles[0].id;
    update({ files: sFirstGone ? aFiles.map(unread) : aFiles, step: 0, check: undefined });
};
export const removeFile = (aId: number) => {
    const files = sState.files.filter(({ id }) => id !== aId);
    if (!files.length) return resetImport();
    keepFiles(files);
    void scan();
};
/** The files of a stage that are picked, in place of what is there. A file that stays is not read again. */
export const chooseStageFiles = async (aFiles: readonly StageSource[]) => {
    if (isLoading() || !aFiles.length) return;
    const sKept = sState.load ? [] : sState.files.filter(({ file, status }) => status !== 'failed' && aFiles.some((aFile) => isSameFile(aFile, file)));
    if (sKept.length) {
        keepFiles(sKept);
        if (aFiles.length === sKept.length) return scan();
    } else resetImport();
    await addFiles(aFiles);
};

/** `aTimes`: the column, and its file, whose times are looked at when their format is picked. */
export const setReading = (aChange: Partial<ImportOptions>, aTimes?: { column: number; file: ImportFile }) => {
    const { detected } = sState;
    const picked = { ...sState.picked };
    const options = { ...sState.options, ...aChange };
    const sTold = { ...detected, timeFormat: (aTimes && toldFormat(sState, aTimes.column, aTimes.file)) ?? detected.timeFormat };
    for (const sKey of ['separator', 'encoding', 'timeFormat'] as const) if (sKey in aChange) picked[sKey] = aChange[sKey] !== sTold[sKey];
    // back to what that column tells: each is read as it is written again
    if ('timeFormat' in aChange && !picked.timeFormat && detected.timeFormat) options.timeFormat = detected.timeFormat;
    update({ options, picked, check: undefined });
    if (!('separator' in aChange || 'header' in aChange || 'encoding' in aChange)) return;
    update({ files: sState.files.map(unread) });
    void scan();
};

export const goToStep = (step: 0 | 1 | 2) => {
    if (sState.load) return;
    // the check that is left is not read to its end
    if (step !== 2 && sState.check?.status === 'running') {
        sChecks.end();
        update({ check: undefined });
    }
    // held back for its separator: it goes on with the table of the last time
    if (step === 1 && sState.again) return void repeatChoices(sState.again);
    update({ step, viewing: false, again: undefined });
    if (step === 1 && sState.tables.status !== 'loading') void readTables();
    if (step === 2) void runCheck();
};
export const setViewing = (viewing: boolean) => update({ viewing });

// ---------- the table ----------

const LOADABLE_KINDS = ['TAG', 'LOG', 'LOOKUP', 'VOLATILE', 'TRANSACTION'];
/** The columns a file's value can go to: not the engine's own, nor a type text cannot be written to. */
export const targetColumns = (aSchema: CatalogSchema) => aSchema.columns.filter(({ name, type }) => !name.startsWith('_') && isLoadable(type.split('(')[0]));

const AUTO_INCREMENT = 0x00100000;
/** The server refuses a row without a value for these. */
const neededFor = (aFlag: number, aType: string): Needed | undefined => {
    if (aFlag & E_COLUMN_FLAG.TAGNAME) return 'tag';
    if (aFlag & E_COLUMN_FLAG.BASETIME) return aType.startsWith('DATETIME') ? 'time' : 'distance';
    if (aFlag & E_COLUMN_FLAG.SUMMARIZED) return 'value';
    return aFlag & E_COLUMN_FLAG.PK && !(aFlag & AUTO_INCREMENT) ? 'key' : undefined;
};

const readTables = async () => {
    const sTurn = sTableTurn;
    update({ tables: { ...sState.tables, status: sState.tables.list.length ? 'ok' : 'loading' } });
    try {
        const [sList] = await Promise.all([listCatalogTables(), ensureCurrentDatabase()]);
        if (sTurn !== sTableTurn) return;
        const list = sList.filter(({ kind, databaseId }) => LOADABLE_KINDS.includes(kind) && isDatabaseWritable(databaseId));
        update({ tables: { status: 'ok', list } });
        // nothing to load into yet
        if (!list.length) update({ isNew: true });
    } catch (aError) {
        if (sTurn !== sTableTurn) return;
        update({ tables: { status: 'error', list: [], reason: failureOf(aError) } });
    }
};
export const retryTables = () => void readTables();

const ALIKE: readonly RegExp[] = [
    /^(name|tag|sensor|tag_?name|sensor_?name|code|id)$/i,
    /^(time|ts|timestamp|date|datetime)$/i,
    /^(value|val)$/i,
    /^(memo|message|description|note)$/i,
];

/** Which column each of the file's goes to: the one of the same name, or of a name that says the same. */
const matchColumns = (aSources: readonly SourceColumn[], aSchema: CatalogSchema): string[] => {
    const sFree = targetColumns(aSchema);
    const sMapping = aSources.map(() => '');
    const take = (aTest: (aSource: string, aTarget: string) => boolean) =>
        aSources.forEach(({ name }, i) => {
            const sAt = sMapping[i] ? -1 : sFree.findIndex((aTarget) => aTest(name.trim(), aTarget.name));
            if (sAt >= 0) sMapping[i] = sFree.splice(sAt, 1)[0].name;
        });
    take((aSource, aTarget) => aSource.toUpperCase() === aTarget.toUpperCase());
    take((aSource, aTarget) => ALIKE.some((aWords) => aWords.test(aSource) && aWords.test(aTarget)));
    return sMapping;
};

export const pickTable = async (aTable: CatalogTable) => {
    const sTurn = ++sTableTurn;
    update({ table: aTable, schema: undefined, schemaError: undefined, mapping: [] });
    try {
        const schema = await readSchema(aTable);
        if (sTurn === sTableTurn) update({ schema, mapping: matchColumns(sState.columns, schema) });
    } catch (aError) {
        if (sTurn === sTableTurn) update({ schemaError: failureOf(aError) });
    }
};

/** Sends a column of the file to a column of the table. Answers the file's column that had it. */
export const mapColumn = (aSource: number, aTarget: string): string | undefined => {
    const sHad = aTarget ? sState.mapping.findIndex((aName, i) => aName === aTarget && i !== aSource) : -1;
    update({ mapping: sState.mapping.map((aName, i) => (i === aSource ? aTarget : i === sHad ? '' : aName)) });
    return sState.columns[sHad]?.name;
};

export const setIsNew = (isNew: boolean) => update({ isNew });
export const setNewTable = (aChange: Partial<NewTable>) => update({ newTable: { ...sState.newTable, ...aChange } });
export const setKind = (kind: NewTableKind) => setNewTable({ kind, columns: suggestColumns(kind, sState.columns), autoId: false, tagName: null });
export const resetColumns = () =>
    sState.isNew ? setKind(sState.newTable.kind) : sState.schema && update({ mapping: matchColumns(sState.columns, sState.schema) });

/** A table made here goes to the account's own, in the current database. */
const newTablePath = (aName: string) => {
    const sName = aName.trim().toUpperCase();
    return { name: sName, path: pathOf({ database: getCurrentDatabaseName(), user: String(getUserName()).toUpperCase(), name: sName }) };
};
export const newTableSql = (aTable: NewTable) => {
    const sName = aTable.name.trim().toUpperCase() || 'NEW_TABLE';
    return createTableSql(aTable, getCurrentDatabaseName() === 'MACHBASEDB' ? nameSql(sName) : newTablePath(sName).path);
};
export const newTableNameError = ({ newTable, tables }: ImportState) => {
    const sUser = String(getUserName()).toUpperCase();
    return tableNameError(newTable.name, (aName) =>
        tables.list.some(({ name, user, database }) => name === aName && user === sUser && database === getCurrentDatabaseName()),
    );
};

interface LoadColumn extends TargetColumn {
    source?: number;
    fixed?: string;
}
/** The table's columns that are written, and where each value comes from. */
export const loadColumns = ({ isNew, newTable, schema, mapping }: ImportState): LoadColumn[] => {
    if (isNew) return tableColumns(newTable).filter(({ auto }) => !auto);
    if (!schema) return [];
    return mapping.flatMap((aName, source): LoadColumn[] => {
        const sColumn = schema.columns.find(({ name }) => name === aName);
        if (!sColumn) return [];
        const [, type, sSize] = /^([A-Z0-9]+)(?:\((\d+)\))?/.exec(sColumn.type)!;
        return [{ name: aName, type, size: sSize ? Number(sSize) : undefined, needed: neededFor(sColumn.flag, type), source }];
    });
};
export const tableLabel = ({ isNew, newTable, table }: ImportState) => (isNew ? newTable.name.trim().toUpperCase() : (table?.name ?? ''));

/** The table the load writes to, for the data explorer. */
export const loadTarget = ({ isNew, table, load }: ImportState) => {
    const { database, user } = !isNew && table ? table : { database: getCurrentDatabaseName(), user: String(getUserName()).toUpperCase() };
    return { database, user, table: load!.table };
};

/** What keeps the step from being finished, or nothing. */
export const mappingError = (aState: ImportState): Words | undefined => {
    const { isNew, newTable, schema, mapping } = aState;
    if (isNew) return columnsError(newTable);
    if (!schema) return undefined;
    const sMissing = schema.columns.flatMap(({ name, flag, type }) => {
        const sNeeded = neededFor(flag, type);
        return sNeeded && !mapping.includes(name) ? [{ name, what: NEEDED[sNeeded] }] : [];
    });
    if (sMissing.length)
        return (t) => t('workspace.import.missing.mapping.error', { columns: sMissing.map(({ name, what }) => `${name} (${what(t)})`).join(', ') });
    return mapping.some(Boolean) ? undefined : (t) => t('workspace.import.missing.any.error');
};

// ---------- the check ----------

/** The format a column's times are in, as this file tells it. */
const ownFormat = ({ columns }: Pick<ImportState, 'columns'>, aSource: number, aFile?: ImportFile) => {
    const sFirst = columns[aSource];
    const sOwn = aFile?.described ? aFile.described.find(({ name }) => name === sFirst?.name) : sFirst;
    return sOwn?.timeFormat ?? sOwn?.told;
};
/** As in the first one, where it has none to tell by. */
const toldFormat = (aState: Pick<ImportState, 'columns'>, aSource: number, aFile?: ImportFile) =>
    ownFormat(aState, aSource, aFile) ?? ownFormat(aState, aSource);
/**
 * How a column's times are read: a file with types of its own knows, and only its clock times take the zone. In another,
 * each column of each file is read as it is written, until the user picks the format.
 */
export const timeOf = (aState: ImportState, aSource: number, aFile?: ImportFile): TimeReading => {
    const { options, picked } = aState;
    const sTold = toldFormat(aState, aSource, aFile);
    const format = isTyped(aState) ? (sTold ?? 'iso') : (!picked.timeFormat && sTold) || options.timeFormat;
    const sIsUnix = format !== 'iso' && format !== 'compact';
    // the user has not said that it is this unit
    const borrowed = sIsUnix && !isTyped(aState) && picked.timeFormat === undefined && !ownFormat(aState, aSource, aFile);
    return { format, zone: options.timeZone, borrowed };
};
/** A clock's time without a zone is in the files, or may be. */
export const hasClockTimes = (aState: ImportState) => {
    const { options, columns, files, picked } = aState;
    const sColumns = [columns, ...files.map(({ described = [] }) => described)].flat();
    if (isTyped(aState)) return sColumns.some(({ clock, timeFormat, told }) => clock === 'local' || (!clock && (timeFormat ?? told) === 'compact'));
    const sFormats = [options.timeFormat, ...(picked.timeFormat ? [] : sColumns.map(({ told }) => told))];
    return sFormats.some((aFormat) => aFormat === 'iso' || aFormat === 'compact');
};

const readAs = (aText: string, aFormat: TimeFormat): TimeReadAs => {
    if (aFormat !== 'iso') return aFormat === 'compact' ? 'zone' : aFormat;
    // the zone written with a time is the one it is read in
    return /z$/i.test(aText) ? 'utc' : HAS_OFFSET.test(aText) ? aFormat : 'zone';
};

type Row = { values: InsertRow } | Omit<Problem, 'file' | 'line'>;
const wrongWidth =
    (aCount: number, aWidth: number): Words =>
    (t) =>
        t('workspace.import.problem.width.error', { count: aCount, countText: count(aCount), width: count(aWidth) });
const rowReader = (aState: ImportState, aFile: ImportFile) => {
    const sColumns = loadColumns(aState);
    const sWidth = aState.columns.length;
    const sTimes = aState.columns.map((_, i) => timeOf(aState, i, aFile));
    // blanks are a value where the file has types: only a CSV writes nothing so
    const sIsTyped = isTyped(aState);
    const isBlank = (aText: string, { type, needed }: LoadColumn) =>
        sIsTyped && !needed && aText !== '' && !aText.trim() && (type === 'VARCHAR' || type === 'TEXT');
    return (aRow: readonly string[]): Row => {
        if (aRow.length !== sWidth) return { column: '', value: '', reason: wrongWidth(aRow.length, sWidth) };
        const values: (string | null)[] = [];
        for (const sColumn of sColumns) {
            const { source, fixed } = sColumn;
            if (source === undefined) values.push(fixed!);
            else {
                const sConverted = isBlank(aRow[source], sColumn) ? { value: aRow[source] } : convert(aRow[source], sColumn, sTimes[source]);
                if ('reason' in sConverted) return { column: aState.columns[source].name, value: aRow[source], reason: sConverted.reason };
                values.push(sConverted.value);
            }
        }
        return { values };
    };
};

/** Rows are told by their number: a stage's file that has changed since would give others under the same ones. */
const assertUnchanged = async (aFiles: readonly Pick<ImportFile, 'file'>[]) => {
    const sFiles = aFiles.map(({ file }) => file).filter(isStageSource);
    if (!sFiles.length) return;
    const sListed = await listStageEntries(sFiles[0].stage);
    if (!sListed.ok) throw new StatementError(sListed.unanswered ? undefined : sListed.reason);
    for (const sFile of sFiles) {
        const sNow = sListed.data.files.find(({ path }) => path === sFile.path);
        if (!sNow && !sListed.data.isCut) throw new FileFormatError((t) => t('workspace.import.file.stage-gone.error', { file: sFile.name }));
        if (sNow && !isSameFile(stageSourceOf(sNow), sFile))
            throw new FileFormatError((t) => t('workspace.import.file.stage-changed.error', { file: sFile.name }));
    }
};

/** How long the check waits for the earlier loads, once it has read the files. */
const EARLIER_MS = 3000;

/** Reads every row as it would be saved. Nothing is written. */
const runCheck = async () => {
    const sSignal = sChecks.next();
    const isStale = () => sSignal.aborted;
    const sFrom = sState;
    const { isNew, table, files, columns } = sFrom;
    const sNames = columns.map(({ name }) => name);
    const sTimes = loadColumns(sFrom).filter(({ type, source }) => type === 'DATETIME' && source !== undefined);
    const sFound = new Map<TimeReadAs, CheckState['times'][number]>();
    const sCheck: CheckState = { status: 'running', read: 0, ok: 0, left: 0, problems: [], times: [] };
    const sProblems: Problem[] = [];
    let sDone = 0;
    update({ check: sCheck, earlier: [] });
    const sEarlier =
        isNew || !table
            ? undefined
            : listImportJobs({ table: { database: table.database, user: table.user, table: table.name } })
                  .then((aRead) => !isStale() && aRead.status === 'ok' && update({ earlier: aRead.jobs }))
                  .catch(() => undefined);
    try {
        await assertUnchanged(files);
        for (const sFile of files) {
            const { file } = sFile;
            const read = rowReader(sFrom, sFile);
            const sReadings = sTimes.map((aColumn) => ({ column: aColumn, source: aColumn.source!, time: timeOf(sFrom, aColumn.source!, sFile) }));
            for await (const { rows, lines, bytes } of readRows(file, readingOf(sFrom, sFile), sNames, sSignal)) {
                if (isStale()) return;
                rows.forEach((aRow, i) => {
                    const sRow = read(aRow);
                    if (!('values' in sRow)) {
                        sCheck.left += 1;
                        const sTime = sReadings.find(({ source }) => columns[source].name === sRow.column)?.time;
                        if (sTime?.borrowed && parseTime(sRow.value, sTime.format, sTime.zone) !== undefined) sCheck.isUnitUnsure = true;
                        if (sProblems.length < MAX_PROBLEMS) sProblems.push({ file: file.name, line: lines[i], ...sRow });
                        return;
                    }
                    sCheck.ok += 1;
                    for (const { column, source, time } of sReadings) {
                        const text = aRow[source].trim();
                        const as = readAs(text, time.format);
                        if (!text || sFound.has(as)) continue;
                        const sNs = convert(aRow[source], column, time);
                        if ('value' in sNs && sNs.value) sFound.set(as, { as, text, ns: sNs.value });
                    }
                });
                update({ check: { ...sCheck, read: sDone + bytes, problems: [...sProblems] } });
            }
            sDone += file.size;
        }
        // the same file may have been loaded before: said before the button is there, unless the server takes long
        await Promise.race([sEarlier, new Promise((aDone) => setTimeout(aDone, EARLIER_MS))]);
        if (!isStale()) update({ check: { ...sCheck, status: 'done', read: sDone, problems: sProblems, times: [...sFound.values()] } });
    } catch (aError) {
        if (!isStale()) update({ check: { ...sCheck, status: 'failed', problems: sProblems, reason: readFailure(aError) } });
    }
};
export const retryCheck = () => void runCheck();

/** The files already loaded into the table that is chosen, by this login or as recorded; the last time of each. */
export const loadedBefore = ({ files, isNew, table, earlier }: ImportState): { name: string; saved: number; at: number }[] => {
    if (isNew || !table) return [];
    const sPath = pathOf(table);
    return files.flatMap(({ file }) => {
        const sMine = sLoaded
            .filter((aLoaded) => aLoaded.path === sPath && (isStageSource(file) ? isSameFile(aLoaded.file, file) : isSameUpload(aLoaded.file, file)))
            .map(({ saved, at }) => ({ name: file.name, saved, at }));
        const sRecorded = earlier.flatMap(({ stage, files: aFiles, updatedAt }) =>
            aFiles
                .filter(({ name, size, path, modified, saved, unknown }) => {
                    if (!(saved + unknown)) return false;
                    if (isStageSource(file)) return stage === file.stage && path === file.path && size === file.size && modified === file.lastModified;
                    return !stage && name === file.name && size === file.size;
                })
                .map(({ saved }) => ({ name: file.name, saved, at: updatedAt })),
        );
        return [...sMine, ...sRecorded].sort((a, b) => b.at - a.at).slice(0, 1);
    });
};
/** A computer's file is known by its name and size only: a copy has another time. */
const isSameUpload = (a: ImportSource, b: ImportSource) => !isStageSource(a) && a.name === b.name && a.size === b.size;

// ---------- the load ----------

export const savedRows = ({ files }: LoadState) => files.reduce((aSum, { saved }) => aSum + saved, 0);
export const sumOf = ({ files }: LoadState, aField: 'left' | 'refused' | 'unknown') => files.reduce((aSum, aFile) => aSum + aFile[aField], 0);
/** The rows to be saved: what the server refused is left out too, and not waited for. */
export const goalOf = (aLoad: LoadState) => aLoad.total - sumOf(aLoad, 'refused') || aLoad.total;

const RECORD_MS = 10_000;
const JOB_STATUS: Readonly<Record<LoadState['status'], ImportJobStatus>> = {
    creating: 'running',
    running: 'running',
    stopping: 'stopping',
    stopped: 'cancelled',
    failed: 'failed',
    done: 'completed',
};
export const jobStatus = (aLoad: LoadState): ImportJobStatus => {
    if (isLoading(aLoad)) return JOB_STATUS[aLoad.status];
    if (sumOf(aLoad, 'unknown')) return 'review';
    return aLoad.status === 'done' && sumOf(aLoad, 'left') + sumOf(aLoad, 'refused') ? 'partial' : JOB_STATUS[aLoad.status];
};
const specOf = (aState: ImportState): ImportSpec => ({
    version: 1,
    options: aState.options,
    picked: aState.picked,
    columns: aState.columns.map(({ name }) => name),
    mapping: Object.fromEntries(loadColumns(aState).flatMap(({ source, name }) => (source === undefined ? [] : [[aState.columns[source].name, name]]))),
    newTable: aState.isNew ? aState.newTable : undefined,
});

/** Writes how the load is now into Load history. Nothing waits for it. */
const record = () => {
    if (!sRecord || !sState.load) return;
    const { files, load } = sState;
    const sNow = Date.now();
    const sFirst = files[0].file;
    sRecord.put({
        id: load.job,
        status: jobStatus(load),
        stage: isStageSource(sFirst) ? sFirst.stage : undefined,
        ...loadTarget(sState),
        files: load.files.map(({ name, rows, saved, left, refused, unknown }, i) => {
            const { file } = files[i];
            return {
                name,
                size: file.size,
                path: isStageSource(file) ? file.path : undefined,
                modified: file.lastModified,
                rows,
                saved,
                left,
                refused,
                unknown,
            };
        }),
        spec: specOf(sState),
        bytes: files.reduce((aSum, { file }) => aSum + file.size, 0),
        rows: files.reduce((aSum, { rows }) => aSum + rows, 0),
        left: sumOf(load, 'left'),
        saved: savedRows(load),
        refused: sumOf(load, 'refused'),
        unknown: sumOf(load, 'unknown'),
        // others read it too: kept in one language, not in this browser's
        message: load.reason && say(load.reason, i18n.getFixedT(DEFAULT_LANGUAGE)),
        createdAt: sRecord.createdAt,
        updatedAt: sNow,
        finishedAt: isLoading(load) ? undefined : sNow,
    });
};

const run = async () => {
    const sSignal = sLoads.next();
    const isStale = () => sSignal.aborted;
    const sFrom = sState;
    const { isNew, newTable, columns, files } = sFrom;
    const sJob = sState.load!.job;
    const isStopping = () => sState.load?.job === sJob && sState.load.status === 'stopping';
    const sNames = columns.map(({ name }) => name);
    const sColumns = loadColumns(sFrom).map(({ name, type }) => ({ sql: nameSql(name), isTime: type === 'DATETIME' }));
    const patch = (aChange: Partial<LoadState>) => update({ load: { ...sState.load!, ...aChange } });
    const patchFile = (aAt: number, aChange: (aFile: LoadedFile) => Partial<LoadedFile>) =>
        patch({ files: sState.load!.files.map((aFile, i) => (i === aAt ? { ...aFile, ...aChange(aFile) } : aFile)) });
    window.addEventListener('beforeunload', askBeforeLeaving);
    record();
    // a hidden page's timers may be a minute apart: a batch that is answered records too
    const sTimer = setInterval(record, RECORD_MS);
    sSignal.addEventListener('abort', () => clearInterval(sTimer));
    const end = (aChange: Partial<LoadState>) => {
        window.removeEventListener('beforeunload', askBeforeLeaving);
        clearInterval(sTimer);
        patch(aChange);
        record();
        const at = Date.now();
        const { path, files: sFiles } = sState.load!;
        const sNow = sFiles.flatMap(({ saved, unknown }, i) => (saved + unknown ? [{ file: files[i].file, path, saved, at }] : []));
        sLoaded = [...sLoaded.filter((aLoaded) => aLoaded.path !== path || !sNow.some(({ file }) => file === aLoaded.file)), ...sNow];
    };

    if (isNew && sState.load!.created !== 'yes') {
        let created = sState.load!.created;
        try {
            // it may have been made by the request that was not answered
            if (created === 'unknown' && !(await listCatalogTables()).some((aTable) => pathOf(aTable) === sState.load!.path)) created = 'no';
            if (created === 'no') await runStatement(newTableSql(newTable));
            if (isStale()) return;
            patch({ created: 'yes', status: 'running' });
        } catch (aError) {
            if (isStale()) return;
            const sIsUnanswered = aError instanceof NoAnswerError;
            // the words of a request that failed are the browser's
            const reason = failureOf(sIsUnanswered ? new NoAnswerError() : aError);
            return end({ status: 'failed', cause: 'create', created: sIsUnanswered ? 'unknown' : created, reason });
        }
    }

    /** Sends a batch and counts it. Answers false when the load ends here. */
    const send = async (
        aFile: number,
        aBatch: { rows: InsertRow[]; source: (readonly string[])[]; lines: number[]; left: Problem[]; read: number },
    ): Promise<boolean> => {
        const { rows, source, lines, left, read: sRead } = aBatch;
        const name = files[aFile].file.name;
        const sStart = performance.now();
        let sFailed: Partial<LoadState> | undefined;
        let sRefusedRows: Awaited<ReturnType<typeof insertRows>> = [];
        let sUnknown = 0;
        if (rows.length) {
            try {
                sIsSending = true;
                sRefusedRows = await insertRows({ path: sState.load!.path, columns: sColumns }, rows).finally(() => (sIsSending = false));
            } catch (aError) {
                if (isStale()) return false;
                // none was tried: the next go begins with this batch
                if (aError instanceof StatementError && !(aError instanceof NoAnswerError)) {
                    end({ status: 'failed', cause: 'unasked', reason: aError.reason });
                    return false;
                }
                sUnknown = rows.length;
                sFailed = { status: 'failed', cause: 'unanswered', reason: failureOf(aError) };
            }
        }
        if (isStale()) return false;
        const sMs = performance.now() - sStart;
        if (rows.length && !sUnknown)
            sBatchSize = Math.round(Math.min(MAX_BATCH, Math.max(MIN_BATCH, Math.min(sBatchSize * 4, (rows.length * BATCH_MS) / Math.max(sMs, 1)))));
        const sSaved = sUnknown ? 0 : rows.length - sRefusedRows.length;
        const sProblems = [...left, ...sRefusedRows.map(([aAt, reason]): Problem => ({ file: name, line: lines[aAt], column: '', value: '', reason }))];
        for (const [aAt, reason] of sRefusedRows) if (sRefused.length < MAX_REFUSED) sRefused.push({ file: aFile, line: lines[aAt], reason, row: source[aAt] });
        sPlace = { file: aFile, rows: sPlace.rows + sRead };
        patch({
            ms: sState.load!.ms + sMs,
            problems: [...sState.load!.problems, ...sProblems].slice(0, MAX_PROBLEMS),
            unknownRows: sUnknown ? [...sState.load!.unknownRows, { file: aFile, from: lines[0], to: lines[lines.length - 1] }] : sState.load!.unknownRows,
        });
        patchFile(aFile, (aNow) => ({
            saved: aNow.saved + sSaved,
            refused: aNow.refused + sRefusedRows.length,
            left: aNow.left + left.length,
            unknown: aNow.unknown + sUnknown,
        }));
        // the same reason would come back for every row to the end of the file
        if (!sFailed && rows.length && !sSaved && (rows.length >= MIN_BATCH || !savedRows(sState.load!)))
            sFailed = { status: 'failed', cause: 'refused', reason: sRefusedRows[0][1] };
        if (sFailed) {
            end(sFailed);
            return false;
        }
        if (sRecord?.isDue()) record();
        return true;
    };

    try {
        await assertUnchanged(files);
    } catch (aError) {
        if (isStale()) return;
        return end({ status: 'failed', cause: 'file', reason: readFailure(aError) });
    }

    for (let sAt = sPlace.file; sAt < files.length; sAt++) {
        if (sAt !== sPlace.file) sPlace = { file: sAt, rows: 0 };
        patchFile(sAt, () => ({ status: 'run' }));
        const read = rowReader(sFrom, files[sAt]);
        const newBatch = () => ({ rows: [] as InsertRow[], source: [] as (readonly string[])[], lines: [] as number[], left: [] as Problem[], read: 0 });
        let sBatch = newBatch();
        let sChars = 0;
        let sSkip = sPlace.rows;
        try {
            for await (const { rows, lines } of readRows(files[sAt].file, readingOf(sFrom, files[sAt]), sNames, sSignal)) {
                if (isStale()) return isStopping() ? end({ status: 'stopped' }) : undefined;
                for (let i = 0; i < rows.length; i++) {
                    if (sSkip) {
                        sSkip -= 1;
                        continue;
                    }
                    const sRow = read(rows[i]);
                    sBatch.read += 1;
                    if ('values' in sRow) {
                        sBatch.rows.push(sRow.values);
                        sBatch.source.push(rows[i]);
                        sBatch.lines.push(lines[i]);
                        for (const sValue of sRow.values) sChars += sValue?.length ?? 4;
                    } else sBatch.left.push({ file: files[sAt].file.name, line: lines[i], ...sRow });
                    if (sBatch.rows.length < sBatchSize && sChars < MAX_BATCH_CHARS && sBatch.left.length < MAX_BATCH) continue;
                    if (!(await send(sAt, sBatch))) return;
                    sBatch = newBatch();
                    sChars = 0;
                    if (sState.load!.status === 'stopping') return end({ status: 'stopped' });
                }
            }
            if (!(await send(sAt, sBatch))) return;
        } catch (aError) {
            // stopped while it waited for the file
            if (isStopping()) return end({ status: 'stopped' });
            if (isStale()) return;
            return end({ status: 'failed', cause: 'file', reason: readFailure(aError) });
        }
        patchFile(sAt, () => ({ status: 'done' }));
        // asked to stop during the last batch: there was nothing left to stop
        if (sState.load!.status === 'stopping' && sAt < files.length - 1) {
            sPlace = { file: sAt + 1, rows: 0 };
            return end({ status: 'stopped' });
        }
    }
    end({ status: 'done' });
};

export const startLoad = () => {
    if (sState.load || sState.check?.status !== 'done') return;
    const { isNew, newTable, table, check, files } = sState;
    const { name, path } = isNew ? newTablePath(newTable.name) : { name: table!.name, path: pathOf(table!) };
    sPlace = { file: 0, rows: 0 };
    sBatchSize = 1000;
    sRefused = [];
    const job = newJobId();
    sRecord = {
        createdAt: Date.now(),
        ...createRecorder(
            RECORD_MS,
            (unrecorded) => sState.load?.job === job && sState.load.unrecorded !== unrecorded && update({ load: { ...sState.load, unrecorded } }),
        ),
    };
    update({
        step: 3,
        load: {
            job,
            status: isNew ? 'creating' : 'running',
            path,
            table: name,
            total: check.ok,
            files: files.map(({ file, rows }) => ({ name: file.name, rows, saved: 0, left: 0, refused: 0, unknown: 0, status: 'wait' })),
            created: isNew ? 'no' : undefined,
            ms: 0,
            problems: [],
            unknownRows: [],
        },
    });
    void run();
};
/** Goes on after the last batch that was answered for: nothing that is saved goes in again. */
export const continueLoad = () => {
    if (!sState.load || isLoading()) return;
    const { created } = sState.load;
    update({ load: { ...sState.load, status: created && created !== 'yes' ? 'creating' : 'running', cause: undefined, reason: undefined } });
    void run();
};
export const stopLoad = () => {
    if (sState.load?.status !== 'running') return;
    update({ load: { ...sState.load, status: 'stopping' } });
    record();
    // waiting for the file, not for rows that are sent: nothing more is read
    if (!sIsSending) sLoads.end();
};
/** No row is saved and none may be: the choices can still be changed. */
export const canGoBack = (aLoad: LoadState) => aLoad.status === 'failed' && aLoad.created !== 'unknown' && !aLoad.unknownRows.length && !savedRows(aLoad);
/** Back to the columns. A table made for this load is there now, and is the one chosen. */
export const backFromLoad = async () => {
    const { created, path } = sState.load!;
    update({ load: undefined, check: undefined, step: 1 });
    await readTables();
    const sMade = created === 'yes' && sState.tables.list.find((aTable) => pathOf(aTable) === path);
    if (!sMade) return;
    update({ isNew: false });
    await pickTable(sMade);
};

// ---------- a load done again ----------

/** Puts in the table and the columns used last time, now that the files are read. */
const repeatChoices = async ({ database, user, table, spec }: ImportAgain) => {
    update({ step: 1, viewing: false, again: undefined });
    await readTables();
    if (sState.tables.status !== 'ok') return;
    const sNames = sState.columns.map(({ name }) => name);
    const sTable = sState.tables.list.find((aTable) => aTable.database === database && aTable.user === user && aTable.name === table);
    if (!sTable) {
        // it was never made, or is gone: made again as it was
        const { newTable, columns } = spec;
        if (newTable && columns?.join('\n') === sNames.join('\n')) return update({ isNew: true, newTable });
        return showTranslatedToast(Toast.error, (t) => t('workspace.setup.table-missing.error'), { id: 'import-files' });
    }
    update({ isNew: false });
    await pickTable(sTable);
    const { mapping = {} } = spec;
    if (sState.table !== sTable || !sState.schema || !sNames.some((aName) => mapping[aName])) return;
    const sTargets = targetColumns(sState.schema).map(({ name }) => name);
    update({ mapping: sNames.map((aName) => (sTargets.includes(mapping[aName]) ? mapping[aName] : '')) });
};

/**
 * Starts a recorded load once more. A stage's files are read right away; a computer's have to be dropped again, and the
 * rest is kept. Answers false while another load is running.
 */
export const importAgain = (aJob: ImportJob): boolean => {
    if (isLoading()) return false;
    const { stage, files, database, user, table } = aJob;
    const spec = (aJob.spec ?? {}) as Partial<ImportSpec>;
    resetImport();
    update({
        again: { database, user, table, files: files.map(({ name }) => name), fromStage: !!stage, spec },
        options: { ...sState.options, ...spec.options },
        picked: { ...spec.picked },
    });
    if (stage) void readAgain(stage, files);
    return true;
};
const readAgain = async (aStage: string, aFiles: ImportJob['files']) => {
    const sAgain = sState.again;
    const sListed = await listStageEntries(aStage).catch(() => undefined);
    if (sState.again !== sAgain) return;
    const sNow = sListed?.ok ? sListed.data.files : [];
    await addFiles(
        aFiles.map(({ path = '', size, modified = 0 }) =>
            // one that is gone says so when it is read
            stageSourceOf(sNow.find((aFile) => aFile.path === path) ?? { stage: aStage, path, size, modified }),
        ),
    );
};

// ---------- the rows that are not saved ----------

const csvLine = (aCells: readonly (string | number)[]) =>
    `${aCells.map((aCell) => (/[",\r\n]/.test(String(aCell)) ? `"${String(aCell).replace(/"/g, '""')}"` : aCell)).join(',')}\r\n`;

/** The rows that are left out, whole, with why: as a CSV file to mend and load again. */
export const leftOutCsv = async (): Promise<Blob> => {
    const sFrom = sState;
    const { files, columns, load } = sFrom;
    const sNames = columns.map(({ name }) => name);
    const sRefusedAt = new Map(sRefused.map((aRow) => [`${aRow.file}:${aRow.line}`, aRow.reason]));
    const t = i18n.t.bind(i18n);
    const sHeads = [t('workspace.import.problems.file.label'), t('workspace.import.problems.line.label'), t('workspace.import.problems.reason.label')];
    const sParts = ['\uFEFF', csvLine([...sHeads, ...sNames])];
    const sUnsaid = t('workspace.import.problem.unknown.error');
    for (const [sAt, sFile] of files.entries()) {
        const { file } = sFile;
        const read = rowReader(sFrom, sFile);
        const sUnknown = load?.unknownRows.filter((aRows) => aRows.file === sAt) ?? [];
        for await (const { rows, lines } of readRows(file, readingOf(sFrom, sFile), sNames)) {
            let sText = '';
            rows.forEach((aRow, i) => {
                const sRow = read(aRow);
                const sReason =
                    'reason' in sRow
                        ? [sRow.column, say(sRow.reason, t)].filter(Boolean).join(': ')
                        : (sRefusedAt.get(`${sAt}:${lines[i]}`) ?? (sUnknown.some(({ from, to }) => lines[i] >= from && lines[i] <= to) ? sUnsaid : ''));
                if (sReason) sText += csvLine([file.name, lines[i], sReason, ...aRow]);
            });
            sParts.push(sText);
        }
    }
    return new Blob(sParts, { type: 'text/csv' });
};
export const shownTime = (aNs: string, aZone = browserZone()) => ({ text: formatTime(aNs, aZone), zone: aZone });
