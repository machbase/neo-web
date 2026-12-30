import { useSyncExternalStore } from 'react';
import { ensureCurrentDatabase, getCurrentDatabaseName, isDatabaseWritable, refreshDatabases, verifyDatabases } from '@/api/repository/currentDatabase';
import { CutShortError, insertRows, type InsertRow } from '@/api/repository/importData';
import { listCatalogTables, readSchema, type CatalogSchema, type CatalogTable } from '@/api/repository/catalog';
import { listImportJobs, newJobId, type ImportJob, type ImportJobStatus } from '@/api/repository/importJobs';
import { listStageEntries, readStageEntry, type StageColumn, type StageEntry } from '@/api/repository/stages';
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
    isConfiguredNull,
    isLoadable,
    NEEDED,
    parseNullValues,
    type Needed,
    type SourceColumn,
    type TargetColumn,
    type TimeReading,
} from './convert';
import { formatTime, normalizeTimeZone, parseTime, validateTimePattern, type TimeFormat } from './importTime';
import {
    columnsError,
    createTableSql,
    effectiveTagMode,
    fileTagStem,
    nameSql,
    suggestColumns,
    tableColumns,
    tableNameError,
    typeOptions,
    withRole,
    type NewTable,
    type NewTableKind,
    type TagNameMode,
} from './newTable';
import { createRecorder } from './loadRecord';
import { detectOptions, holdsJson, InvalidUtf8Error, isSupportedSeparator, readRows, type Encoding, type ReadOptions, type ToldOptions } from './readRows';
import { FileFormatError, isJsonFile, isParquet, isSameFile, isStageSource, isTxtFile, stageSourceOf, type ImportSource, type StageSource } from './source';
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
    /** Per-file auto-detected encoding when files in one batch use different definite encodings. */
    encoding?: Encoding;
    /** A TXT that holds JSON, once it is told (readRows holdsJson). */
    holdsJson?: boolean;
    /** When it is not the first: its first rows, and what its own columns hold. */
    sample?: readonly (readonly string[])[];
    described?: readonly SourceColumn[];
    reason?: Words;
}
export interface ImportOptions extends ReadOptions {
    timeFormat: TimeFormat;
    customTimePattern: string;
    timeZone: string;
    nullValuesText: string;
    skipRows: number;
    flattenJson: boolean;
}

export type ErrorPolicy = 'skip' | 'abort';
export type WriteMode = 'append' | 'replace';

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
    status: 'creating' | 'clearing' | 'running' | 'stopping' | 'stopped' | 'failed' | 'done';
    path: string;
    table: string;
    /** Rows that passed the check. */
    total: number;
    files: readonly LoadedFile[];
    /** Whether this import made the table; absent when it was there before. */
    created?: 'no' | 'yes' | 'unknown';
    /** Whether existing rows were cleared before loading; present only in replace mode. */
    cleared?: 'no' | 'yes' | 'unknown';
    errorPolicy: ErrorPolicy;
    writeMode: WriteMode;
    /** Time spent loading, without the pauses. */
    ms: number;
    /** Why it stopped before the end: create/clear failed, table check/change failed, server refused rows, answered none of it, or the file cannot be read. */
    cause?: 'create' | 'clear' | 'table-check' | 'table-changed' | 'refused' | 'unasked' | 'unanswered' | 'file';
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
    /** Table column → fixed constant value (existing table). */
    fixedValues?: Readonly<Record<string, string>>;
    /** How an existing TAG table fills its tag name column. */
    existingTagMode?: TagNameMode;
    errorPolicy?: ErrorPolicy;
    writeMode?: WriteMode;
    /** Latest replace clear outcome recorded during the load. */
    cleared?: LoadState['cleared'];
    /** Why the load stopped before the end, when it failed. */
    cause?: LoadState['cause'];
    /** The table this load made. */
    newTable?: NewTable;
}

export interface ImportState {
    step: 0 | 1 | 2 | 3;
    /** Increments whenever the file batch is completely replaced, so local reading inputs reset cleanly. */
    batchId: number;
    /** Set until the files are read, and what was used last is put in. */
    again?: ImportAgain;
    /** Looking at the file without a table. */
    viewing: boolean;
    files: readonly ImportFile[];
    options: ImportOptions;
    /** Preserves raw invalid skip-rows input text across view switches until corrected or cleared. */
    skipRowsDraft?: string;
    /** What was told from the files, to be named in the lists; `file`, by its id, is the one that told the separator. */
    detected: Partial<Pick<ToldOptions, 'encoding' | 'separator' | 'splits'>> & { file?: number; timeFormat?: TimeFormat };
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
    /** For an existing table: table column name → fixed constant string value. */
    fixedValues: Readonly<Record<string, string>>;
    /** For an existing TAG table: how its tag name column is filled. */
    existingTagMode: TagNameMode;
    newTable: NewTable;
    errorPolicy: ErrorPolicy;
    writeMode: WriteMode;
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

let sBatchId = 1;
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const emptyState = (): ImportState => ({
    step: 0,
    batchId: sBatchId,
    viewing: false,
    files: [],
    skipRowsDraft: undefined,
    options: {
        separator: ',',
        header: true,
        encoding: 'utf-8',
        skipRows: 0,
        flattenJson: false,
        timeFormat: 'iso',
        customTimePattern: '',
        timeZone: browserZone(),
        nullValuesText: '',
    },
    detected: {},
    picked: {},
    columns: [],
    sample: [],
    tables: { status: 'none', list: [] },
    isNew: false,
    mapping: [],
    fixedValues: {},
    existingTagMode: 'column',
    newTable: { name: '', kind: 'TAG', columns: [], autoId: false, tagName: null, tagMode: 'column' },
    errorPolicy: 'skip',
    writeMode: 'append',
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
interface RefreshChoice {
    table: CatalogTable;
    mapping: readonly string[];
    fixedValues: Readonly<Record<string, string>>;
    existingTagMode: TagNameMode;
    manual: boolean;
    sourceNames: readonly string[];
    flattened: boolean;
    isJson: boolean;
}

const sScans = turns();
const sChecks = turns();
const sLoads = turns();
let sListTurn = 0;
let sSchemaTurn = 0;
let sRestoreTurn = 0;
let sRefreshChoice: RefreshChoice | undefined;
let sNextId = 1;
let sNeedSeparatorDetect = false;
let sDetectedEncodingFromId: number | undefined;
const sDetectedFiles = new Map<number, { encoding: Encoding; definite: boolean }>();
// showSample and late schema responses can arrive between scans. Each set of choices owns its source order.
let sPreviewJsonSource = false;
let sPreviewFlattened = false;
let sExistingMappedNames: readonly string[] = [];
let sExistingFlattened = false;
let sExistingJsonSource = false;
let sManualMapping = false;
let sNewMappedNames: readonly string[] = [];
let sNewFlattened = false;
let sNewJsonSource = false;
let sInferredTypes: readonly string[] = [];
let sEditedNewCols = new Set<string>();

/** Where the load goes on from: a file, and how many of its rows are dealt with. */
let sPlace = { file: 0, rows: 0 };
let sBatchSize = 1000;
/** Rows the server refused, whole, for the download. */
let sRefused: { file: number; line: number; reason: string; row: readonly string[] }[] = [];
/** What this login has loaded, so the same file is not loaded twice unnoticed. */
let sLoaded: { file: ImportSource; path: string; saved: number; at: number }[] = [];
let sRecord: { createdAt: number; snapshot?: ImportState; put: (aJob: ImportJob) => void; isDue: () => boolean } | undefined;
/** Rows are on their way: how they went has to be waited for. */
let sIsSending = false;

export const isLoading = (aLoad = sState.load) => !!aLoad && ['creating', 'clearing', 'running', 'stopping'].includes(aLoad.status);
const askBeforeLeaving = (aEvent: BeforeUnloadEvent) => aEvent.preventDefault();

/** Lets go of the files and starts over. */
export const resetImport = () => {
    for (const sTurns of [sScans, sChecks, sLoads]) sTurns.end();
    sListTurn++;
    sSchemaTurn++;
    sRestoreTurn++;
    sRefreshChoice = undefined;
    sBatchId++;
    sPreviewJsonSource = false;
    sPreviewFlattened = false;
    sExistingMappedNames = [];
    sExistingFlattened = false;
    sExistingJsonSource = false;
    sManualMapping = false;
    sNewMappedNames = [];
    sNewFlattened = false;
    sNewJsonSource = false;
    sInferredTypes = [];
    sEditedNewCols.clear();
    sNeedSeparatorDetect = false;
    sDetectedEncodingFromId = undefined;
    sDetectedFiles.clear();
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
export const isJson = ({ file, holdsJson: aHolds }: Pick<ImportFile, 'file' | 'holdsJson'>) => !!aHolds || isJsonFile(file.name);
export const isDelimited = (aFile: ImportFile) => !isParquet(aFile.file.name) && !isJson(aFile);
const firstIsJson = () => !!sState.files[0] && isJson(sState.files[0]);

const columnsDiffer = (aFile: ImportFile, aFirst: ImportFile) =>
    isParquet(aFile.file.name) !== isParquet(aFirst.file.name) ||
    !aFile.columns.every((aName) => aFirst.columns.includes(aName)) ||
    (!isJson(aFile) && aFile.columns.length !== aFirst.columns.length);

/** Effective reading options for a specific file, honoring per-file auto-detected encoding when active, and what a TXT holds. */
export const fileOptions = (aOptions: ImportOptions, { encoding, holdsJson: isJson }: Pick<ImportFile, 'encoding' | 'holdsJson'>): ImportOptions =>
    encoding || isJson ? { ...aOptions, ...(encoding && { encoding }), ...(isJson && { isJson }) } : aOptions;

/** Whether the separator that is picked leaves the lines whole, where the one told from the file cuts them. */
export const isUnsplit = ({ files: [sFirst], options, detected }: ImportState) =>
    !!detected.splits && detected.file === sFirst.id && options.separator !== detected.separator && isDelimited(sFirst) && sFirst.columns.length === 1;

/** Reads the files that are not read yet, to the end: their columns, how many rows, how long the values are. */
const scan = async () => {
    const sSignal = sScans.next();
    const isStale = () => sSignal.aborted;
    const put = (aId: number, aChange: Partial<ImportFile>) =>
        update({ files: sState.files.map((aFile) => (aFile.id === aId ? { ...aFile, ...aChange } : aFile)) });
    for (let sIndex = 0; sIndex < sState.files.length; sIndex++) {
        const sEntry = sState.files[sIndex];
        if (!sEntry || sEntry.status !== 'reading') continue;
        const { id, file } = sEntry;
        const isFirst = () => sState.files[0]?.id === id;
        let clearSample = () => {};
        const sReadOnce = async (aEntry: ImportFile, aStrictUtf8: boolean) => {
            let rows = 0;
            const bytes: number[] = [];
            let columns: readonly string[] = [];
            let fields: ImportFile['fields'];
            let sSample: string[][] = [];
            let sHasNonAscii = false;
            // the rows on the screen are not this file's, or not read this way
            clearSample = () => void (isFirst() && !rows && !fields && update({ columns: [], sample: [] }));
            for await (const sBatch of readRows(file, { ...fileOptions(sState.options, aEntry), strictUtf8: aStrictUtf8 }, undefined, sSignal)) {
                if (isStale()) return;
                [columns, fields] = [sBatch.columns, sBatch.fields];
                if (aStrictUtf8 && !sHasNonAscii && columns.some((aName) => byteLength(aName) > aName.length)) sHasNonAscii = true;
                rows += sBatch.rows.length;
                for (const sRow of sBatch.rows)
                    for (let i = 0; i < columns.length; i++) {
                        const sCell = sRow[i] ?? '';
                        const sBytes = byteLength(sCell);
                        if (aStrictUtf8 && !sHasNonAscii && sBytes > sCell.length) sHasNonAscii = true;
                        if (!(sBytes <= bytes[i])) bytes[i] = sBytes;
                    }
                put(id, { rows, columns, bytes, fields, read: sBatch.bytes });
                if (sSample.length < SAMPLE_ROWS && (sBatch.rows.length || fields)) {
                    sSample = [...sSample, ...sBatch.rows.slice(0, SAMPLE_ROWS - sSample.length)];
                    if (isFirst()) showSample(columns, sSample);
                }
            }
            if (isStale()) return;
            if (aStrictUtf8 && sHasNonAscii) sDetectedFiles.set(id, { encoding: 'utf-8', definite: true });
            clearSample();
            if (!rows) put(id, { status: 'failed', reason: (t) => t('workspace.import.file.empty.error') });
            else if (!isFirst() && sState.files[0].status !== 'failed' && columnsDiffer(sState.files.find((aFile) => aFile.id === id)!, sState.files[0])) {
                const { name } = sState.files[0].file;
                put(id, { status: 'failed', reason: (t) => t('workspace.import.file.differs.error', { file: name }) });
            } else {
                // a JSON file may bring more columns after its first rows
                if (isFirst()) showSample(columns, sSample);
                else put(id, { sample: sSample, described: describe(columns, sSample, undefined, fields) });
                put(id, { status: 'ready', read: file.size });
            }
        };
        const fail = async (aError: unknown) => {
            // the server refuses to read a file that is gone in words that do not say so
            const sIsRefused = aError instanceof StatementError && !(aError instanceof NoAnswerError);
            const sWhy = sIsRefused ? await assertUnchanged([{ file }]).catch((aFound) => aFound) : undefined;
            if (isStale()) return;
            clearSample();
            put(id, { status: 'failed', reason: readFailure(sWhy instanceof FileFormatError ? sWhy : aError) });
        };
        const sEffective = fileOptions(sState.options, sEntry).encoding;
        const sStrictUtf8 = !sState.picked.encoding && !isParquet(file.name) && sEffective === 'utf-8';
        try {
            await sReadOnce(sEntry, sStrictUtf8);
        } catch (aError) {
            if (isStale()) return;
            if (aError instanceof InvalidUtf8Error && sStrictUtf8) {
                const sResolved = aError.encoding;
                sDetectedFiles.set(id, { encoding: sResolved, definite: true });
                const sUpdateBatch = sDetectedEncodingFromId === id || !sState.files.some((aFile) => aFile.id !== id && sDetectedFiles.get(aFile.id)?.definite);
                const sBatchEncoding = sUpdateBatch ? sResolved : sState.options.encoding;
                if (sUpdateBatch) sDetectedEncodingFromId = id;
                const sUpdatedFiles = sState.files.map((aFile) => {
                    if (aFile.id === id) {
                        const sOwn = sResolved !== sBatchEncoding ? sResolved : undefined;
                        return { ...unread(aFile), encoding: sOwn };
                    }
                    if (sUpdateBatch && !isParquet(aFile.file.name)) {
                        const sOwnEncoding = sDetectedFiles.get(aFile.id)?.encoding ?? aFile.encoding ?? sState.options.encoding;
                        const sOwn = sOwnEncoding !== sBatchEncoding ? sOwnEncoding : undefined;
                        return aFile.encoding === sOwn ? aFile : { ...aFile, encoding: sOwn };
                    }
                    return aFile;
                });
                update({
                    options: sBatchEncoding !== sState.options.encoding ? { ...sState.options, encoding: sBatchEncoding } : sState.options,
                    detected: { ...sState.detected, encoding: sBatchEncoding },
                    files: sUpdatedFiles,
                });
                const sRetryEntry = sState.files.find((aFile) => aFile.id === id);
                if (!sRetryEntry) return;
                try {
                    await sReadOnce(sRetryEntry, false);
                } catch (aRetryError) {
                    if (isStale()) return;
                    await fail(aRetryError);
                }
            } else {
                await fail(aError);
            }
            if (isStale()) return;
        }
    }
    if (!sState.files.every(({ status }) => status === 'ready')) return;
    offerColumns();
    if (sState.again && sState.step === 0 && !isUnsplit(sState)) await repeatChoices(sState.again);
};

/** Configured user-entered NULL tokens parsed from `nullValuesText`. */
export const nullValuesOf = ({ nullValuesText }: Pick<ImportOptions, 'nullValuesText'>): string[] => parseNullValues(nullValuesText);

/** Longest UTF-8 byte length among chosen files' tag stems (for TAG filename mode). */
export const tagStemBytes = ({ files }: Pick<ImportState, 'files'>): number => Math.max(0, ...files.map(({ file }) => byteLength(fileTagStem(file.name))));

/** What keeps step 1 (file reading options) from proceeding, or nothing. */
export const readingError = (aState: ImportState): Words | undefined => {
    const { files, options } = aState;
    if (!files.length) return undefined;
    if (files.some(isDelimited)) {
        if (!options.separator) return (t) => t('workspace.import.separator.empty.error');
        if (!isSupportedSeparator(options.separator)) return (t) => t('workspace.import.separator.unsupported.error');
        if (!Number.isSafeInteger(options.skipRows) || options.skipRows < 0 || options.skipRows > 99_999)
            return (t) => t('workspace.import.skip-rows.invalid.error');
    }
    if (!isTyped(aState) && options.timeFormat === 'custom' && !validateTimePattern(options.customTimePattern))
        return (t) => t('workspace.import.time-pattern.invalid.error');
    return undefined;
};

const describe = (aNames: readonly string[], aRows: readonly (readonly string[])[], aBytes?: readonly number[], aFields = sState.files[0]?.fields) => {
    const { options } = sState;
    const nullValues = nullValuesOf(options);
    return aFields
        ? describeFields(aFields, aRows, aBytes, { nullValues })
        : describeColumns(aNames, aRows, aBytes, {
              nullValues,
              timeFormat: options.timeFormat,
              customTimePattern: options.customTimePattern,
              timeZone: normalizeTimeZone(options.timeZone),
          });
};

/** The time format these columns tell, unless the user has picked one. */
const tellTimes = (aColumns: readonly SourceColumn[]): Pick<ImportState, 'picked' | 'detected' | 'options'> => {
    const { again, detected, options } = sState;
    const picked = { ...sState.picked };
    const isTold = (aFormat?: TimeFormat) => !!aFormat && aFormat !== 'custom';
    // no column has a time's name: a number that could be one is read so if it is sent to a time column
    const timeFormat = aColumns.find((aColumn) => isTold(aColumn.timeFormat))?.timeFormat ?? aColumns.find(({ told }) => isTold(told))?.told;
    // set back to what was told last time: these files tell another
    if (again && !picked.timeFormat && timeFormat !== options.timeFormat) picked.timeFormat = undefined;
    return { picked, detected: { ...detected, timeFormat }, options: timeFormat && !picked.timeFormat ? { ...options, timeFormat } : options };
};

const showSample = (aColumns: readonly string[], aRows: readonly (readonly string[])[]) => {
    // While the new read is pending, the visible columns still use the previous file's settings.
    sPreviewJsonSource = firstIsJson();
    sPreviewFlattened = sState.options.flattenJson;
    const columns = describe(aColumns, aRows);
    update({ columns, sample: aRows, ...(isTyped(sState) ? {} : tellTimes(columns)) });
};

/** Reserved target columns currently owned by fixed constants or a non-column TAG mode. */
const reservedTargets = ({ table, schema, fixedValues, existingTagMode }: Pick<ImportState, 'table' | 'schema' | 'fixedValues' | 'existingTagMode'>) => {
    const sReserved = new Set<string>(Object.keys(fixedValues));
    if (table?.kind === 'TAG' && existingTagMode !== 'column') {
        const sTag = tagColumnOf(schema);
        if (sTag) sReserved.add(sTag.name);
    }
    return sReserved;
};

// Same escaping as readRows.jsonCells. Only a top-level key survives a round trip through escaping.
const escapeSourceName = (aName: string) => aName.replace(/[.\\]/g, '\\$&');
const translateSourceName = (aOldName: string, aWasFlattened: boolean, aNowFlattened: boolean): string | undefined => {
    if (aWasFlattened === aNowFlattened) return aOldName;
    if (aNowFlattened) return escapeSourceName(aOldName);
    const sKey = aOldName.replace(/\\([.\\])/g, '$1');
    return escapeSourceName(sKey) === aOldName ? sKey : undefined;
};

/** Only the first file supplies the names. A later JSON file does not turn a CSV header into a path. */
const currentSourceNames = (aNames: readonly string[], aWasJson: boolean, aWasFlattened: boolean) => {
    const sWasEscaped = aWasJson && aWasFlattened;
    const sNowEscaped = sPreviewJsonSource && sPreviewFlattened;
    const changedPaths = sWasEscaped !== sNowEscaped;
    const names = changedPaths ? aNames.map((aName) => translateSourceName(aName, sWasEscaped, sNowEscaped)) : aNames;
    return { names, changedPaths };
};

/** Keep explicit skips and leave ambiguous names unassigned. */
const targetsBySource = (aNames: readonly (string | undefined)[], aMapping: readonly string[]) => {
    const sTargets = new Map<string, string>();
    aNames.forEach((aName, i) => {
        if (aName !== undefined) sTargets.set(aName, sTargets.has(aName) ? '' : (aMapping[i] ?? ''));
    });
    return sTargets;
};

/** A new first file can put the same sources in a different order. Never guess by position. */
const remapColumns = (aColumns: readonly SourceColumn[], aSchema: CatalogSchema) => {
    const { names: sOldNames, changedPaths } = currentSourceNames(sExistingMappedNames, sExistingJsonSource, sExistingFlattened);
    if (aColumns.length === sOldNames.length && aColumns.every(({ name }, i) => name === sOldNames[i])) return sState.mapping;
    const sReserved = reservedTargets(sState);
    const sTargets = targetsBySource(sOldNames, sState.mapping);
    // A missing nested path must stay unmapped even if a literal key happens to match its target.
    const sKeepPaths = changedPaths && (sManualMapping || sState.mapping.some(Boolean));
    const sKept = aColumns.some(({ name }) => (sManualMapping ? sTargets.has(name) : !!sTargets.get(name)));
    if (!sKeepPaths && !sKept) return matchColumns(aColumns, aSchema, sReserved);
    return aColumns.map(({ name }) => {
        const sTarget = sTargets.get(name);
        if (!sTarget || sReserved.has(sTarget)) return '';
        sReserved.add(sTarget);
        return sTarget;
    });
};

const offerNewColumns = (newTable: NewTable, columns: readonly SourceColumn[], sNames: readonly string[]): NewTable => {
    const { names: sOldNames } = currentSourceNames(sNewMappedNames, sNewJsonSource, sNewFlattened);
    const sSameNames = sNames.length === sOldNames.length && sNames.every((aName, i) => aName === sOldNames[i]);
    const sAvailable = new Set(sNames);
    const sEdited = new Set<string>();
    sOldNames.forEach((aName, i) => {
        if (aName !== undefined && sAvailable.has(aName) && sEditedNewCols.has(sNewMappedNames[i])) sEdited.add(aName);
    });
    sEditedNewCols = sEdited;
    sNewMappedNames = sNames;
    sNewFlattened = sPreviewFlattened;
    sNewJsonSource = sPreviewJsonSource;
    if (newTable.columns.length && sSameNames && columns.every(({ type }, i) => type === sInferredTypes[i])) return newTable;
    const sTagMode = effectiveTagMode(newTable);
    const sSuggested = suggestColumns(newTable.kind, columns, { autoId: newTable.autoId });
    // Before any edits, a custom date pattern can turn the suggested TAG name into a time axis.
    const sKeep = (sEditedNewCols.size > 0 || !sSameNames) && sOldNames.length === newTable.columns.length;
    const sPrevious = new Map(sKeep ? newTable.columns.map((aColumn) => [sOldNames[aColumn.source], aColumn] as const) : []);
    const sNextColumns = sSuggested.map((aColumn, i) => {
        const sPrev = sPrevious.get(sNames[i]);
        const sNext = sPrev ? { ...sPrev, source: i } : { ...aColumn };
        if ((newTable.autoId && sNext.role === 'key') || (sTagMode !== 'column' && sNext.role === 'tag')) sNext.role = 'data';
        // Follow a changed inference only for a column whose type was still automatic.
        const sType = columns[i].type;
        if (
            sPrev &&
            !sEditedNewCols.has(sNames[i]) &&
            sPrev.role !== 'skip' &&
            sPrev.type === sInferredTypes[sPrev.source] &&
            sPrev.type !== sType &&
            typeOptions(newTable.kind, sPrev.role).some(({ value }) => value === sType)
        ) {
            sNext.type = sType;
            sNext.size = aColumn.size;
        }
        return sNext;
    });
    sInferredTypes = columns.map(({ type }) => type);
    // Retained roles take precedence over suggestions, including the shared time/distance axis.
    let sNextTable = { ...newTable, columns: sNextColumns };
    for (const { source, role } of sNextColumns) {
        if (role !== 'data' && role !== 'skip' && sPrevious.has(sNames[source])) sNextTable = withRole(sNextTable, source, role);
    }
    // A displaced suggestion can still be named NAME, TIME or VALUE. Reserve retained names first,
    // then use the ordinary data-column naming rules (no TAG role aliases) for the displaced source.
    for (const sColumn of sNextTable.columns) {
        const { source, name, role } = sColumn;
        if (role !== 'data' || sSuggested[source].role === 'data' || sEditedNewCols.has(sNames[source])) continue;
        const sOthers = sNextTable.columns.filter((c) => c !== sColumn && c.role !== 'skip');
        if (!sOthers.some((c) => c.name.trim().toUpperCase() === name.trim().toUpperCase())) continue;
        const sReserved = sOthers.map((c) => ({ ...columns[c.source], name: c.name }));
        sColumn.name = suggestColumns('LOG', [...sReserved, columns[source]])[sReserved.length].name;
    }
    return sNextTable;
};

/** With every file read: the columns' longest values are known, and what each could be saved as. */
const offerColumns = () => {
    const sNames = sState.columns.map(({ name }) => name);
    const sBytes = sNames.map((aName) => Math.max(0, ...sState.files.map((aFile) => aFile.bytes[aFile.columns.indexOf(aName)] ?? 0)));
    const columns = describe(sNames, sState.sample, sBytes);
    // a cell that is read as NULL now may have hidden what the others are
    const sTimeUpdate = isTyped(sState) ? {} : tellTimes(columns);
    const files = sState.files.map((aFile) =>
        aFile.sample && aFile.described ? { ...aFile, described: describe(aFile.columns, aFile.sample, undefined, aFile.fields) } : aFile,
    );
    const mapping = sState.schema ? remapColumns(columns, sState.schema) : [];
    if (sState.schema) rememberSources(sNames);
    update({ columns, files, ...sTimeUpdate, newTable: offerNewColumns(sState.newTable, columns, sNames), mapping });
};

/** Only the latest detection may finish. Keep each setting the user chose while reading. */
const detectAndScan = async () => {
    const sSignal = sScans.next();
    if (sState.files.some(({ file, holdsJson: aHolds }) => aHolds === undefined && isTxtFile(file.name))) {
        const sTold = new Map<number, boolean>();
        for (const { id, file, holdsJson: aHolds } of sState.files) {
            if (aHolds !== undefined || !isTxtFile(file.name)) continue;
            // the full scan says why it cannot be read
            sTold.set(id, await holdsJson(file, sSignal).catch(() => false));
            if (sSignal.aborted) return;
        }
        update({ files: sState.files.map((aFile) => (sTold.has(aFile.id) ? { ...aFile, holdsJson: sTold.get(aFile.id) } : aFile)) });
    }
    const { files, options, picked } = sState;
    // The full scan reports unreadable files. Only delimited files have a preamble to skip.
    const detect = async (aFile: ImportFile) => {
        const sTold = await detectOptions(aFile.file, sSignal, isDelimited(aFile) ? options.skipRows : 0).catch(() => undefined);
        if (sTold && !sSignal.aborted) sDetectedFiles.set(aFile.id, { encoding: sTold.encoding, definite: sTold.definiteEncoding });
        return sTold;
    };
    // told even when another is picked: that one may leave the lines whole
    const sFirstDelimited = files.find(isDelimited);
    const sProbeSeparator = !!sFirstDelimited && (sNeedSeparatorDetect || sState.detected.file !== sFirstDelimited.id);
    const sDetected = sProbeSeparator ? await detect(sFirstDelimited) : undefined;
    if (sSignal.aborted) return;
    // Keep each file on its own detected encoding so adding another file never re-decodes an existing file under the wrong charset.
    let encoding = options.encoding;
    let sNextFiles = files;
    if (!picked.encoding) {
        encoding = 'utf-8';
        let sFromId = files[0]?.id;
        let sCertain = false;
        for (const sFile of files) {
            if (isParquet(sFile.file.name)) continue;
            if (!sDetectedFiles.has(sFile.id)) {
                await detect(sFile);
                if (sSignal.aborted) return;
            }
            const sOwn = sDetectedFiles.get(sFile.id);
            if (sOwn?.definite && !sCertain) {
                encoding = sOwn.encoding;
                sFromId = sFile.id;
                sCertain = true;
            }
        }
        sDetectedEncodingFromId = sFromId;
        sNextFiles = files.map((aFile) => {
            if (isParquet(aFile.file.name)) return aFile;
            const sOwnEncoding = sDetectedFiles.get(aFile.id)?.encoding ?? aFile.encoding ?? 'utf-8';
            const sAssigned = sOwnEncoding !== encoding ? sOwnEncoding : undefined;
            const sPrevEffective = aFile.encoding ?? options.encoding;
            const sNextEffective = sAssigned ?? encoding;
            const sUpdated = aFile.encoding === sAssigned ? aFile : { ...aFile, encoding: sAssigned };
            return sPrevEffective !== sNextEffective ? unread(sUpdated) : sUpdated;
        });
    }
    sNeedSeparatorDetect = false;
    const { detected } = sState;
    const separator = (!picked.separator && (sDetected?.separator ?? detected.separator)) || options.separator;
    update({
        options: { ...sState.options, separator, encoding },
        detected: {
            ...detected,
            ...(sDetected && { file: sFirstDelimited!.id, separator: sDetected.separator, splits: sDetected.splits }),
            ...(picked.encoding ? {} : { encoding }),
        },
        ...(sNextFiles !== files ? { files: sNextFiles } : {}),
    });
    await scan();
};

const scanFiles = () => {
    const sFirst = sState.files.find(isDelimited);
    const { separator, skipRows } = sState.options;
    // Adding or removing a file must also respect an invalid CSV setting. JSON alone can proceed.
    if (sFirst && (!isSupportedSeparator(separator) || skipRows < 0)) {
        sScans.next();
        return;
    }
    return detectAndScan();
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
    await scanFiles();
};

const unread = (aFile: ImportFile): ImportFile => ({
    ...aFile,
    status: 'reading',
    read: 0,
    rows: 0,
    columns: [],
    sample: undefined,
    described: undefined,
    reason: undefined,
});

/** Leaves only these files, and reads what is not read yet. */
const keepFiles = (aFiles: readonly ImportFile[]) => {
    // the first one's columns are what the others are held to
    const sFirstGone = sState.files[0].id !== aFiles[0].id;
    const sKeptIds = new Set(aFiles.map(({ id }) => id));
    for (const sId of [...sDetectedFiles.keys()]) if (!sKeptIds.has(sId)) sDetectedFiles.delete(sId);
    const gone = (aId?: number) => aId !== undefined && !sKeptIds.has(aId);
    const { detected, picked } = sState;
    const sReread = sFirstGone || (!picked.separator && gone(detected.file)) || (!picked.encoding && gone(sDetectedEncodingFromId));
    update({ files: sReread ? aFiles.map(unread) : aFiles, step: 0, check: undefined, ...(sFirstGone ? { columns: [], sample: [] } : {}) });
};
export const removeFile = (aId: number) => {
    const files = sState.files.filter(({ id }) => id !== aId);
    if (!files.length) return resetImport();
    keepFiles(files);
    void scanFiles();
};
/** The files of a stage that are picked, in place of what is there. A file that stays is not read again. */
export const chooseStageFiles = async (aFiles: readonly StageSource[]) => {
    if (isLoading() || !aFiles.length) return;
    const sKept = sState.load ? [] : sState.files.filter(({ file, status }) => status !== 'failed' && aFiles.some((aFile) => isSameFile(aFile, file)));
    if (sKept.length) {
        keepFiles(sKept);
        if (aFiles.length === sKept.length) return scanFiles();
    } else resetImport();
    await addFiles(aFiles);
};

/** `aTimes`: the column, and its file, whose times are looked at when their format is picked. */
export const setReading = (aChange: Partial<ImportOptions>, aTimes?: { column: number; file: ImportFile }) => {
    const { detected } = sState;
    const picked = { ...sState.picked };
    const sNext: ImportOptions = { ...sState.options, ...aChange };
    if ('timeZone' in aChange) sNext.timeZone = normalizeTimeZone(aChange.timeZone ?? '');
    if ('separator' in aChange) picked.separator = aChange.separator !== detected.separator;
    // one for them all, where each may have its own
    if ('encoding' in aChange) picked.encoding = true;
    if ('timeFormat' in aChange) {
        const sOwn = aTimes && toldFormat(sState, aTimes.column, aTimes.file);
        picked.timeFormat = aChange.timeFormat === 'custom' || aChange.timeFormat !== (sOwn && sOwn !== 'custom' ? sOwn : detected.timeFormat);
        // back to what that column tells: each is read as it is written again
        if (!picked.timeFormat && detected.timeFormat) sNext.timeFormat = detected.timeFormat;
    }
    if ('skipRows' in aChange) {
        const sRaw = aChange.skipRows;
        sNext.skipRows = typeof sRaw === 'number' && Number.isSafeInteger(sRaw) && sRaw >= 0 && sRaw <= 99_999 ? sRaw : -1;
        if (sNext.skipRows >= 0) sNeedSeparatorDetect = true;
    }
    const sOtherReread = 'separator' in aChange || 'header' in aChange || 'skipRows' in aChange || 'flattenJson' in aChange;
    const sEncodingChange = 'encoding' in aChange;
    const sNextFiles =
        sOtherReread || sEncodingChange
            ? sState.files.map((aFile) => {
                  const sCleared = sEncodingChange ? { ...aFile, encoding: undefined } : aFile;
                  if (sOtherReread || aFile.status === 'reading') return unread(sCleared);
                  const sPrevEffective = aFile.encoding ?? sState.options.encoding;
                  return sPrevEffective !== sNext.encoding ? unread(sCleared) : sCleared;
              })
            : sState.files;
    const sReread = sOtherReread || (sEncodingChange && sNextFiles.some(({ status }) => status === 'reading'));
    update({
        options: sNext,
        picked,
        check: undefined,
        ...('skipRows' in aChange && sNext.skipRows >= 0 ? { skipRowsDraft: undefined } : {}),
        ...(sOtherReread || sEncodingChange ? { files: sNextFiles } : {}),
    });
    if (sReread) {
        void scanFiles();
        return;
    }
    // Re-evaluate 200-row sample type inference when NULL tokens, custom time pattern, or time format change
    if (sState.columns.length && sState.files.every(({ status }) => status === 'ready')) offerColumns();
};

/** Parses raw skip-rows text input, preserving invalid text in state until fixed. */
export const setSkipRowsInput = (aRaw: string) => {
    const sTrim = aRaw.trim();
    if (!sTrim) return setReading({ skipRows: 0 });
    if (/^\d+$/.test(sTrim)) {
        const sNum = Number(sTrim);
        if (Number.isSafeInteger(sNum) && sNum <= 99_999) return setReading({ skipRows: sNum });
    }
    // The viewer reads a negative draft as zero skipped lines. A completed CSV read from line one
    // is still accurate and can stay open. Any change to the actual read goes through setReading.
    const { options, files } = sState;
    if (options.skipRows <= 0 && files.length && files.every((aFile) => isDelimited(aFile) && aFile.status === 'ready'))
        return update({ skipRowsDraft: aRaw, options: { ...options, skipRows: -1 }, check: undefined });
    update({ skipRowsDraft: aRaw });
    setReading({ skipRows: -1 });
};

export const goToStep = (step: 0 | 1 | 2) => {
    if (sState.load || (step === 2 && !sState.isNew && !sState.schema)) return;
    // the check that is left is not read to its end
    if (step !== 2 && sState.check?.status === 'running') {
        sChecks.end();
        update({ check: undefined });
    }
    // held back for its separator: it goes on with the table of the last time
    if (step === 1 && sState.again) return void repeatChoices(sState.again);
    update({ step, viewing: false, again: undefined });
    if (step === 1 && sState.tables.status !== 'loading') void readTables();
    if (step !== 1) {
        // A refresh from the table step cannot follow the user back to files or into a check.
        sListTurn++;
        if (step === 2) sRestoreTurn++;
        if (sState.tables.status === 'loading') update({ tables: { status: 'none', list: [] } });
    }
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

const findTable = (aList: readonly CatalogTable[], { database, user, name }: Pick<CatalogTable, 'database' | 'user' | 'name'>) =>
    aList.find((aTable) => aTable.database === database && aTable.user === user && aTable.name === name);
const sameTableVersion = (a: CatalogTable, b: CatalogTable) => a.id === b.id && a.databaseId === b.databaseId && a.kind === b.kind;

const emptySchema = () => ({ schema: undefined, schemaError: undefined, mapping: [], fixedValues: {}, existingTagMode: 'column' as const });

const readTables = async (): Promise<boolean> => {
    const sTurn = ++sListTurn;
    update({ tables: { ...sState.tables, status: sState.tables.list.length ? 'ok' : 'loading' } });
    try {
        const [sList] = await Promise.all([listCatalogTables(), ensureCurrentDatabase()]);
        if (sTurn !== sListTurn) return false;
        const list = sList.filter(({ kind, databaseId, writable }) => LOADABLE_KINDS.includes(kind) && isDatabaseWritable(databaseId) && writable !== false);
        const tables = { status: 'ok' as const, list };
        const { table, step } = sState;
        const sTarget = table ?? sRefreshChoice?.table;
        const sSame = sTarget && findTable(list, sTarget);
        if (!list.length || (sTarget && !sSame)) {
            sRefreshChoice = undefined;
            if (table) sSchemaTurn++;
            sChecks.end();
            update({ tables, step: step === 2 ? 1 : step, isNew: !list.length || sState.isNew, table: undefined, ...emptySchema(), check: undefined });
        } else {
            update({ tables });
            if (sSame && !sState.isNew && (!table || !sameTableVersion(sSame, table) || !sState.schema)) {
                if (!(await pickTableInternal(sSame))) return false;
            }
        }
        return sTurn === sListTurn;
    } catch (aError) {
        if (sTurn === sListTurn) update({ tables: { status: 'error', list: [], reason: failureOf(aError) } });
        return false;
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
const matchColumns = (aSources: readonly SourceColumn[], aSchema: CatalogSchema, aReserved?: ReadonlySet<string>): string[] => {
    const sFree = targetColumns(aSchema).filter(({ name }) => !aReserved?.has(name));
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

export const tagColumnOf = (aSchema?: CatalogSchema) => aSchema?.columns.find(({ flag }) => !!(flag & E_COLUMN_FLAG.TAGNAME));

/** Whether a table belongs to the active database and logged-in user. */
export const isOwnTable = ({ database, user }: Pick<CatalogTable, 'database' | 'user'>) =>
    database === getCurrentDatabaseName() && user === String(getUserName()).toUpperCase();

/** Qualified table path for SQL statements (short when own, full 3-part path when another owner or DB). */
export const tableSqlPath = (aTable: Pick<CatalogTable, 'database' | 'user' | 'name'>) => (isOwnTable(aTable) ? nameSql(aTable.name) : pathOf(aTable));

/** Human-readable table label that distinguishes non-own tables by owner/database. */
export const tableDisplayPath = ({ isNew, newTable, table }: Pick<ImportState, 'isNew' | 'newTable' | 'table'>): string => {
    if (isNew) return newTable.name.trim().toUpperCase();
    if (!table) return '';
    if (isOwnTable(table)) return table.name;
    return table.database === getCurrentDatabaseName() ? `${table.user}.${table.name}` : `${table.database}.${table.user}.${table.name}`;
};

/** Verified on Machbase Neo 8.7.5: LOG & TRANSACTION support TRUNCATE TABLE; TAG, LOOKUP & VOLATILE require DELETE FROM. */
export const clearTableSql = (aKind: string, aPath: string): string =>
    aKind === 'LOG' || aKind === 'TRANSACTION' ? `TRUNCATE TABLE ${aPath}` : `DELETE FROM ${aPath}`;

const parseTargetSpec = (aColumn: CatalogSchema['columns'][number]): TargetColumn => {
    const [, type, sSize, sScale] = /^([A-Z0-9]+)(?:\((\d+)(?:\s*,\s*(\d+))?\))?/.exec(aColumn.type)!;
    return {
        name: aColumn.name,
        type,
        size: sSize ? Number(sSize) : undefined,
        scale: sScale ? Number(sScale) : undefined,
        needed: neededFor(aColumn.flag, type),
    };
};

const rememberSources = (aNames: readonly string[]) => {
    sExistingMappedNames = aNames;
    sExistingFlattened = sPreviewFlattened;
    sExistingJsonSource = sPreviewJsonSource;
};

const pickTableInternal = async (aTable: CatalogTable): Promise<boolean> => {
    const sTurn = ++sSchemaTurn;
    if (sRefreshChoice && !sameTableVersion(aTable, sRefreshChoice.table)) sRefreshChoice = undefined;
    sManualMapping = false;
    sChecks.end();
    update({ step: sState.step === 2 ? 1 : sState.step, table: aTable, ...emptySchema(), writeMode: 'append', check: undefined });
    try {
        const schema = await readSchema(aTable);
        if (sTurn !== sSchemaTurn) return false;
        const sRefresh = sRefreshChoice && sameTableVersion(aTable, sRefreshChoice.table) ? sRefreshChoice : undefined;
        sRefreshChoice = undefined;
        if (sRefresh?.manual) {
            const sTargets = new Set(targetColumns(schema).map(({ name }) => name));
            const { names } = currentSourceNames(sRefresh.sourceNames, sRefresh.isJson, sRefresh.flattened);
            const sBySource = targetsBySource(names, sRefresh.mapping);
            const sCurrentNames = sState.columns.length ? sState.columns.map(({ name }) => name) : sRefresh.sourceNames;
            const sNextMappingRaw = sCurrentNames.map((aName) => {
                const sTargetName = sBySource.get(aName);
                return sTargetName && sTargets.has(sTargetName) ? sTargetName : '';
            });
            const sTagCol = aTable.kind === 'TAG' ? tagColumnOf(schema) : undefined;
            const sNextTagMode: TagNameMode = sTagCol ? sRefresh.existingTagMode : 'column';
            const sNextMapping = sTagCol && sNextTagMode !== 'column' ? sNextMappingRaw.map((aName) => (aName === sTagCol.name ? '' : aName)) : sNextMappingRaw;
            const sNextFixed = Object.fromEntries(
                Object.entries(sRefresh.fixedValues).filter(([aName]) => sTargets.has(aName) && !sNextMapping.includes(aName)),
            );
            sManualMapping = true;
            rememberSources(sCurrentNames);
            update({ schema, mapping: sNextMapping, fixedValues: sNextFixed, existingTagMode: sNextTagMode });
        } else {
            rememberSources(sState.columns.map(({ name }) => name));
            update({ schema, mapping: matchColumns(sState.columns, schema), fixedValues: {}, existingTagMode: 'column' });
        }
        return sTurn === sSchemaTurn;
    } catch (aError) {
        if (sTurn === sSchemaTurn) update({ schemaError: failureOf(aError) });
        return false;
    }
};
export const pickTable = async (aTable: CatalogTable) => {
    sRestoreTurn++;
    await pickTableInternal(aTable);
};

/** A check belongs to the exact columns and table it read, including when it is still running. */
const updateColumns = (aChange: Partial<ImportState>) => {
    sChecks.end();
    update({ ...aChange, check: undefined });
};

/** Sends a column of the file to a column of the table. Answers the file's column that had it. */
export const mapColumn = (aSource: number, aTarget: string): string | undefined => {
    sManualMapping = true;
    const sHad = aTarget ? sState.mapping.findIndex((aName, i) => aName === aTarget && i !== aSource) : -1;
    const sNextFixed = { ...sState.fixedValues };
    let sNextTagMode = sState.existingTagMode;
    if (aTarget) {
        delete sNextFixed[aTarget];
        if (tagColumnOf(sState.schema)?.name === aTarget) sNextTagMode = 'column';
    }
    updateColumns({
        mapping: sState.mapping.map((aName, i) => (i === aSource ? aTarget : i === sHad ? '' : aName)),
        fixedValues: sNextFixed,
        existingTagMode: sNextTagMode,
    });
    return sState.columns[sHad]?.name;
};

/** Sets a fixed constant value for an unmapped existing-table column, clearing any file column mapped to it. */
export const setFixedValue = (aColumnName: string, aValue: string) => {
    sManualMapping = true;
    const sNextMapping = sState.mapping.map((aName) => (aName === aColumnName ? '' : aName));
    const sIsTag = tagColumnOf(sState.schema)?.name === aColumnName;
    updateColumns({
        mapping: sNextMapping,
        fixedValues: { ...sState.fixedValues, [aColumnName]: aValue },
        ...(sIsTag ? { existingTagMode: 'fixed' as const } : {}),
    });
};

/** Removes a fixed constant value from an existing-table column. */
export const removeFixedValue = (aColumnName: string) => {
    sManualMapping = true;
    const sNextFixed = { ...sState.fixedValues };
    delete sNextFixed[aColumnName];
    const sIsTag = tagColumnOf(sState.schema)?.name === aColumnName;
    updateColumns({ fixedValues: sNextFixed, ...(sIsTag && sState.existingTagMode === 'fixed' ? { existingTagMode: 'column' as const } : {}) });
};

/** Chooses how an existing TAG table fills its tag name column (`column`, `fixed`, or `filename`). */
export const setExistingTagMode = (aMode: TagNameMode) => {
    const sTag = tagColumnOf(sState.schema);
    if (!sTag) return;
    sManualMapping = true;
    const sNextFixed = { ...sState.fixedValues };
    const sNextMapping = aMode === 'column' ? sState.mapping : sState.mapping.map((aName) => (aName === sTag.name ? '' : aName));
    if (aMode === 'fixed') sNextFixed[sTag.name] = sNextFixed[sTag.name] ?? '';
    else delete sNextFixed[sTag.name];
    updateColumns({ existingTagMode: aMode, mapping: sNextMapping, fixedValues: sNextFixed });
};

export const setIsNew = (isNew: boolean) => {
    if (isNew) sRestoreTurn++;
    updateColumns({ isNew, ...(isNew ? { writeMode: 'append' as const } : {}) });
    if (isNew) return;
    // After a failed refresh, switching back can retry the list but cannot reuse the old selection.
    if (sRefreshChoice && sState.tables.status === 'error') void readTables();
    else if (sState.tables.status === 'ok' && sState.table && !sState.schema && !sState.schemaError) void pickTable(sState.table);
};
export const setNewTable = (aChange: Partial<NewTable>) => {
    if (aChange.columns) {
        const sOld = new Map(sState.newTable.columns.map((aColumn) => [aColumn.source, aColumn]));
        for (const { source, name, role, type, size, scale } of aChange.columns) {
            const sPrev = sOld.get(source);
            if (!sPrev || sPrev.name !== name || sPrev.role !== role || sPrev.type !== type || sPrev.size !== size || sPrev.scale !== scale)
                sEditedNewCols.add(sNewMappedNames[source]);
        }
    }
    updateColumns({ newTable: { ...sState.newTable, ...aChange } });
};
export const setNewTagMode = (aMode: TagNameMode) => {
    const { newTable } = sState;
    const sColumns =
        aMode === 'column' ? newTable.columns : newTable.columns.map((aColumn) => (aColumn.role === 'tag' ? { ...aColumn, role: 'data' as const } : aColumn));
    setNewTable({ tagMode: aMode, tagName: aMode === 'fixed' ? (newTable.tagName ?? '') : null, columns: sColumns });
};
export const setKind = (kind: NewTableKind) => {
    sEditedNewCols.clear();
    sNewMappedNames = [];
    const { newTable, columns } = sState;
    const sNext: NewTable = { ...newTable, kind, columns: [], autoId: false, tagName: null, tagMode: 'column' };
    updateColumns({
        newTable: offerNewColumns(
            sNext,
            columns,
            columns.map(({ name }) => name),
        ),
    });
};
export const setErrorPolicy = (errorPolicy: ErrorPolicy) => update({ errorPolicy });
export const setWriteMode = (writeMode: WriteMode) => update({ writeMode: sState.isNew ? 'append' : writeMode });
export const resetColumns = () => {
    if (sState.isNew) return setKind(sState.newTable.kind);
    sManualMapping = false;
    if (sState.schema) updateColumns({ mapping: matchColumns(sState.columns, sState.schema), fixedValues: {}, existingTagMode: 'column' });
};

/** A table made here goes to the account's own, in the current database. */
const newTablePath = (aName: string) => {
    const sName = aName.trim().toUpperCase();
    return { name: sName, path: pathOf({ database: getCurrentDatabaseName(), user: String(getUserName()).toUpperCase(), name: sName }) };
};
export const newTableSql = (aTable: NewTable, aTagStemBytes = tagStemBytes(sState)) => {
    const sName = aTable.name.trim().toUpperCase() || 'NEW_TABLE';
    return createTableSql(aTable, getCurrentDatabaseName() === 'MACHBASEDB' ? nameSql(sName) : newTablePath(sName).path, aTagStemBytes);
};
export const newTableNameError = ({ newTable, tables }: ImportState) => {
    const sUser = String(getUserName()).toUpperCase();
    return tableNameError(newTable.name, (aName) =>
        tables.list.some(({ name, user, database }) => name === aName && user === sUser && database === getCurrentDatabaseName()),
    );
};

export interface LoadColumn extends TargetColumn {
    source?: number;
    fixed?: string;
    fromFileName?: boolean;
}
/** The table's columns that are written, and where each value comes from. */
export const loadColumns = (aState: ImportState): LoadColumn[] => {
    const { isNew, newTable, schema, mapping, fixedValues, existingTagMode, table } = aState;
    if (isNew) return tableColumns(newTable, tagStemBytes(aState)).filter(({ auto }) => !auto);
    if (!schema) return [];
    const sMapped: LoadColumn[] = mapping.flatMap((aName, source): LoadColumn[] => {
        const sColumn = schema.columns.find(({ name }) => name === aName);
        if (!sColumn) return [];
        return [{ ...parseTargetSpec(sColumn), source }];
    });
    const sUsed = new Set(sMapped.map(({ name }) => name));
    const sTag = table?.kind === 'TAG' ? tagColumnOf(schema) : undefined;
    if (sTag && existingTagMode === 'filename' && !sUsed.has(sTag.name)) {
        sUsed.add(sTag.name);
        sMapped.unshift({ ...parseTargetSpec(sTag), fromFileName: true });
    }
    const sTargets = targetColumns(schema);
    for (const [aName, aValue] of Object.entries(fixedValues)) {
        if (sUsed.has(aName)) continue;
        const sColumn = sTargets.find(({ name }) => name === aName);
        if (!sColumn) continue;
        sUsed.add(aName);
        sMapped.push({ ...parseTargetSpec(sColumn), fixed: aValue });
    }
    return sMapped;
};

/** The table the load writes to, for the data explorer. */
export const loadTarget = ({ isNew, table, load }: ImportState) => {
    const { database, user } = !isNew && table ? table : { database: getCurrentDatabaseName(), user: String(getUserName()).toUpperCase() };
    return { database, user, table: load!.table };
};

/** What keeps the step from being finished, or nothing. */
export const mappingError = (aState: ImportState): Words | undefined => {
    const { isNew, newTable, schema, mapping, fixedValues, existingTagMode, options, files } = aState;
    const sTime = pickedTime(options);
    const sNulls = nullValuesOf(options);
    // Validate every fixed constant column and filename tag stem up front
    const validateGenerated = (aColumns: readonly LoadColumn[]): Words | undefined => {
        for (const sColumn of aColumns) {
            if (sColumn.fromFileName) {
                for (const { file } of files) {
                    const sCheck = convert(fileTagStem(file.name), sColumn, sTime, sNulls);
                    if ('reason' in sCheck) return (t) => `${sColumn.name}: ${say(sCheck.reason, t)}`;
                }
            } else if (sColumn.fixed !== undefined) {
                const sCheck = convert(sColumn.fixed, sColumn, sTime, sNulls);
                if ('reason' in sCheck) return (t) => `${sColumn.name}: ${say(sCheck.reason, t)}`;
            }
        }
        return undefined;
    };
    if (isNew) return columnsError(newTable) ?? validateGenerated(loadColumns(aState));
    if (!schema) return undefined;
    // Reject duplicate assignments (e.g. a column mapped both from the file and as a fixed/filename target)
    const sReserved = reservedTargets(aState);
    const sConflict = mapping.find((aName) => aName && sReserved.has(aName));
    if (sConflict) return (t) => t('workspace.import.column-name.twice.error', { name: sConflict });
    const sLoad = loadColumns(aState);
    const sCovered = new Set(sLoad.map(({ name }) => name));
    const sMissing = schema.columns.flatMap(({ name, flag, type }) => {
        const sNeeded = neededFor(flag, type);
        return sNeeded && !sCovered.has(name) ? [{ name, what: NEEDED[sNeeded] }] : [];
    });
    if (sMissing.length)
        return (t) => t('workspace.import.missing.mapping.error', { columns: sMissing.map(({ name, what }) => `${name} (${what(t)})`).join(', ') });
    const sGeneratedError = validateGenerated(sLoad);
    if (sGeneratedError) return sGeneratedError;
    if (existingTagMode === 'fixed' && tagColumnOf(schema) && !(tagColumnOf(schema)!.name in fixedValues))
        return (t) => t('workspace.import.missing.tag-name.error');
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
/** For a time that is in no file: a fixed value, a file's name. */
const pickedTime = ({ timeFormat, timeZone, customTimePattern }: ImportOptions): TimeReading => ({
    format: timeFormat,
    zone: timeZone,
    customPattern: customTimePattern,
});
/**
 * How a column's times are read: a file with types of its own knows, and only its clock times take the zone. In another,
 * each column of each file is read as it is written, until the user picks the format.
 */
export const timeOf = (aState: ImportState, aSource: number, aFile?: ImportFile): TimeReading => {
    const { options, picked } = aState;
    const sTold = toldFormat(aState, aSource, aFile);
    const format = isTyped(aState) ? (sTold ?? 'iso') : (!picked.timeFormat && sTold) || options.timeFormat;
    const sIsUnix = !['iso', 'compact', 'custom'].includes(format);
    // the user has not said that it is this unit
    const borrowed = sIsUnix && !isTyped(aState) && picked.timeFormat === undefined && !ownFormat(aState, aSource, aFile);
    return { ...pickedTime(options), format, borrowed };
};
/** A clock's time without a zone is in the files, or may be. */
export const hasClockTimes = (aState: ImportState) => {
    const { options, columns, files, picked } = aState;
    const sColumns = [columns, ...files.map(({ described = [] }) => described)].flat();
    if (isTyped(aState)) return sColumns.some(({ clock, timeFormat, told }) => clock === 'local' || (!clock && (timeFormat ?? told) === 'compact'));
    const sFormats = [options.timeFormat, ...(picked.timeFormat ? [] : sColumns.map(({ told }) => told))];
    return sFormats.some((aFormat) => aFormat === 'iso' || aFormat === 'compact' || aFormat === 'custom');
};

const readAs = (aText: string, aFormat: TimeFormat): TimeReadAs => {
    if (aFormat !== 'iso' && aFormat !== 'custom') return aFormat === 'compact' ? 'zone' : aFormat;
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
    const sDefaultTime = pickedTime(aState.options);
    const sNulls = nullValuesOf(aState.options);
    const sTagStem = fileTagStem(aFile.file.name);
    // blanks are a value where the file has types: only a CSV writes nothing so
    const sIsTyped = isTyped(aState);
    const isBlank = (aText: string, { type, needed }: LoadColumn) =>
        sIsTyped && !needed && aText !== '' && !aText.trim() && (type === 'VARCHAR' || type === 'TEXT') && !isConfiguredNull(aText, sNulls);
    return (aRow: readonly string[]): Row => {
        if (aRow.length !== sWidth) return { column: '', value: '', reason: wrongWidth(aRow.length, sWidth) };
        const values: (string | null)[] = [];
        for (const sColumn of sColumns) {
            const { source, fixed, fromFileName } = sColumn;
            if (fromFileName) {
                const sConverted = convert(sTagStem, sColumn, sDefaultTime, sNulls);
                if ('reason' in sConverted) return { column: sColumn.name, value: sTagStem, reason: sConverted.reason };
                values.push(sConverted.value);
            } else if (source === undefined) {
                const sConverted = convert(fixed ?? '', sColumn, sDefaultTime, sNulls);
                if ('reason' in sConverted) return { column: sColumn.name, value: fixed ?? '', reason: sConverted.reason };
                values.push(sConverted.value);
            } else {
                const sConverted = convert(aRow[source], sColumn, sTimes[source], sNulls, isBlank(aRow[source], sColumn));
                if ('reason' in sConverted) return { column: aState.columns[source].name, value: aRow[source], reason: sConverted.reason };
                values.push(sConverted.value);
            }
        }
        return { values };
    };
};

const listedEntry = async (aStage: string, aPath: string, aList: { files: readonly StageEntry[]; isCut: boolean }) => {
    const sFound = aList.files.find(({ path }) => path === aPath);
    if (sFound || !aList.isCut) return sFound;
    const sOne = await readStageEntry(aStage, aPath);
    if (!sOne.ok) throw new StatementError(sOne.unanswered ? undefined : sOne.reason);
    return sOne.data;
};

/** Rows are told by their number: a stage's file that has changed since would give others under the same ones. */
const assertUnchanged = async (aFiles: readonly Pick<ImportFile, 'file'>[]) => {
    const sLocalFiles = aFiles.map(({ file }) => file).filter((aFile): aFile is File => !isStageSource(aFile));
    for (const sFile of sLocalFiles) {
        if (sFile.size > 0) await sFile.slice(0, 1).arrayBuffer();
    }
    const sFiles = aFiles.map(({ file }) => file).filter(isStageSource);
    if (!sFiles.length) return;
    const sListed = await listStageEntries(sFiles[0].stage);
    if (!sListed.ok) throw new StatementError(sListed.unanswered ? undefined : sListed.reason);
    for (const sFile of sFiles) {
        const sNow = await listedEntry(sFile.stage, sFile.path, sListed.data);
        if (!sNow) throw new FileFormatError((t) => t('workspace.import.file.stage-gone.error', { file: sFile.name }));
        if (!isSameFile(stageSourceOf(sNow), sFile)) throw new FileFormatError((t) => t('workspace.import.file.stage-changed.error', { file: sFile.name }));
    }
};

/** How long the check waits for the earlier loads, once it has read the files. */
const EARLIER_MS = 3000;

/** Reads every row as it would be saved. Nothing is written. */
const runCheck = async () => {
    const sSignal = sChecks.next();
    const isStale = () => sSignal.aborted;
    const sFrom = sState;
    const { isNew, table, files, options, columns } = sFrom;
    const sNames = columns.map(({ name }) => name);
    const sNulls = nullValuesOf(options);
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
        for (const sEntry of files) {
            const { file } = sEntry;
            const read = rowReader(sFrom, sEntry);
            const sReadings = sTimes.map((aColumn) => ({ column: aColumn, source: aColumn.source!, time: timeOf(sFrom, aColumn.source!, sEntry) }));
            for await (const { rows, lines, bytes } of readRows(file, fileOptions(options, sEntry), sNames, sSignal)) {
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
                        const sNs = convert(aRow[source], column, time, sNulls);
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
    clearing: 'running',
    running: 'running',
    stopping: 'stopping',
    stopped: 'cancelled',
    failed: 'failed',
    done: 'completed',
};
export const jobStatus = (aLoad: LoadState): ImportJobStatus => {
    if (isLoading(aLoad)) return JOB_STATUS[aLoad.status];
    if (sumOf(aLoad, 'unknown') || aLoad.cleared === 'unknown') return 'review';
    return aLoad.status === 'done' && sumOf(aLoad, 'left') + sumOf(aLoad, 'refused') ? 'partial' : JOB_STATUS[aLoad.status];
};
const specOf = (aState: ImportState, aLoad?: Pick<LoadState, 'cleared' | 'cause'>): ImportSpec => ({
    version: 1,
    options: aState.options,
    picked: aState.picked,
    columns: aState.columns.map(({ name }) => name),
    mapping: Object.fromEntries(loadColumns(aState).flatMap(({ source, name }) => (source === undefined ? [] : [[aState.columns[source].name, name]]))),
    ...(!aState.isNew && Object.keys(aState.fixedValues).length ? { fixedValues: aState.fixedValues } : {}),
    ...(!aState.isNew && aState.existingTagMode !== 'column' ? { existingTagMode: aState.existingTagMode } : {}),
    ...(aState.errorPolicy !== 'skip' ? { errorPolicy: aState.errorPolicy } : {}),
    ...(!aState.isNew && aState.writeMode !== 'append' ? { writeMode: aState.writeMode } : {}),
    ...(aLoad?.cleared ? { cleared: aLoad.cleared } : {}),
    ...(aLoad?.cause ? { cause: aLoad.cause } : {}),
    newTable: aState.isNew ? aState.newTable : undefined,
});

/** Writes how the load is now into Load history. Nothing waits for it. */
const record = () => {
    if (!sRecord?.snapshot || !sState.load) return;
    const { snapshot: sSnapshot } = sRecord;
    const { files } = sSnapshot;
    const { load } = sState;
    const sNow = Date.now();
    const sFirst = files[0].file;
    sRecord.put({
        id: load.job,
        status: jobStatus(load),
        stage: isStageSource(sFirst) ? sFirst.stage : undefined,
        ...loadTarget({ ...sSnapshot, load }),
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
        spec: specOf(sSnapshot, load),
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

/** A replace may resume long after clearing. Check the identity and every column we will write on each run. */
const verifyLiveTable = async (aState: ImportState) => {
    const { table } = aState;
    const changed = () => new FileFormatError((t) => t('workspace.import.table.changed.error', { table: tableDisplayPath(aState) }));
    const sProbe = typeof verifyDatabases === 'function' ? verifyDatabases : typeof refreshDatabases === 'function' ? refreshDatabases : ensureCurrentDatabase;
    const [, sList] = await Promise.all([sProbe(), listCatalogTables()]);
    const sLive = table && findTable(sList, table);
    if (!table || !sLive || !sameTableVersion(sLive, table) || sLive.writable === false || !isDatabaseWritable(sLive.databaseId)) throw changed();
    const sLiveSchema = await readSchema(sLive);
    if (!isDatabaseWritable(sLive.databaseId)) throw changed();
    const sLiveColumns = targetColumns(sLiveSchema).map(parseTargetSpec);
    const sColumns = loadColumns(aState);
    if (!sColumns.length) throw changed();
    for (const { name, type, size, scale, needed } of sColumns) {
        const sLiveCol = sLiveColumns.find((aColumn) => aColumn.name === name);
        if (!sLiveCol || sLiveCol.type !== type || sLiveCol.size !== size || sLiveCol.scale !== scale || sLiveCol.needed !== needed) throw changed();
        if (type === 'DECIMAL' && (sLiveCol.size === undefined || sLiveCol.scale === undefined)) throw changed();
    }
};

const run = async () => {
    // Keep the checked inputs together for every file. Only progress and stop requests change during a run.
    const sSnapshot = sState;
    if (sRecord) sRecord.snapshot = sSnapshot;
    const sSignal = sLoads.next();
    const isStale = () => sSignal.aborted;
    const { isNew, newTable, table, columns, files, options, writeMode, errorPolicy } = sSnapshot;
    const sJob = sSnapshot.load!.job;
    const isStopping = () => sState.load?.job === sJob && sState.load.status === 'stopping';
    const sNames = columns.map(({ name }) => name);
    const sColumns = loadColumns(sSnapshot).map(({ name, type }) => ({ sql: nameSql(name), isTime: type === 'DATETIME' }));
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

    try {
        await assertUnchanged(files);
    } catch (aError) {
        if (isStopping()) return end({ status: 'stopped' });
        if (isStale()) return;
        return end({ status: 'failed', cause: 'file', reason: readFailure(aError) });
    }
    if (isStale()) return isStopping() ? end({ status: 'stopped' }) : undefined;

    if (isNew && sState.load!.created !== 'yes') {
        let created = sState.load!.created;
        try {
            // it may have been made by the request that was not answered
            if (created === 'unknown' && !(await listCatalogTables()).some((aTable) => pathOf(aTable) === sState.load!.path)) created = 'no';
            if (created === 'no') await runStatement(newTableSql(newTable, tagStemBytes(sSnapshot)));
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

    if (!isNew && table && writeMode === 'replace') {
        const cleared = sState.load!.cleared;
        try {
            await verifyLiveTable(sSnapshot);
        } catch (aError) {
            if (isStopping()) return end({ status: 'stopped' });
            if (isStale()) return;
            if (aError instanceof FileFormatError) return end({ status: 'failed', cause: 'table-changed', reason: aError.words });
            return end({ status: 'failed', cause: 'table-check', cleared, reason: failureOf(aError) });
        }
        if (isStale()) return isStopping() ? end({ status: 'stopped' }) : undefined;
        if (cleared !== 'yes') {
            try {
                await runStatement(clearTableSql(table.kind, sState.load!.path));
            } catch (aError) {
                if (isStale()) return;
                const sIsUnanswered = aError instanceof NoAnswerError;
                const reason = failureOf(sIsUnanswered ? new NoAnswerError() : aError);
                return end({ status: 'failed', cause: 'clear', cleared: sIsUnanswered ? 'unknown' : cleared, reason });
            }
            if (isStale()) return;
            patch({ cleared: 'yes', status: 'running' });
            record();
        }
    }

    /** Sends a batch and counts it. Answers false when the load ends here. */
    const send = async (
        aFile: number,
        aBatch: { rows: InsertRow[]; source: (readonly string[])[]; lines: number[]; readAt: number[]; left: Problem[]; read: number },
    ): Promise<boolean> => {
        const { rows, source, lines, readAt, left, read: sRead } = aBatch;
        const name = files[aFile].file.name;
        const sAbort = errorPolicy === 'abort';
        const sStart = performance.now();
        let sFailed: Partial<LoadState> | undefined;
        let sRefusedRows: Awaited<ReturnType<typeof insertRows>> = [];
        let sUnknown = 0;
        if (rows.length) {
            try {
                sIsSending = true;
                sRefusedRows = await insertRows({ path: sState.load!.path, columns: sColumns, ...(sAbort ? { stopOnError: true } : {}) }, rows).finally(
                    () => (sIsSending = false),
                );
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
        // Under abort mode, the server stops immediately at the first refused row; rows after it were never tried.
        const sAbortRefused = sAbort && !sUnknown && sRefusedRows.length > 0 ? sRefusedRows[0] : undefined;
        const sEffectiveRefused = sAbortRefused ? [sAbortRefused] : sRefusedRows;
        // An invalid row that triggered the flush is still ahead of the stop point.
        const sEffectiveLeft = sAbortRefused ? [] : left;
        const sSaved = sUnknown ? 0 : sAbortRefused ? sAbortRefused[0] : rows.length - sEffectiveRefused.length;
        const sAdvance = sAbortRefused ? readAt[sAbortRefused[0]] : sRead;
        const sProblems = [
            ...sEffectiveLeft,
            ...sEffectiveRefused.map(([aAt, reason]): Problem => ({ file: name, line: lines[aAt], column: '', value: '', reason })),
        ];
        for (const [aAt, reason] of sEffectiveRefused)
            if (sRefused.length < MAX_REFUSED) sRefused.push({ file: aFile, line: lines[aAt], reason, row: source[aAt] });
        sPlace = { file: aFile, rows: sPlace.rows + sAdvance };
        patch({
            ms: sState.load!.ms + sMs,
            problems: [...sState.load!.problems, ...sProblems].slice(0, MAX_PROBLEMS),
            unknownRows: sUnknown ? [...sState.load!.unknownRows, { file: aFile, from: lines[0], to: lines[lines.length - 1] }] : sState.load!.unknownRows,
        });
        patchFile(aFile, (aNow) => ({
            saved: aNow.saved + sSaved,
            refused: aNow.refused + sEffectiveRefused.length,
            left: aNow.left + sEffectiveLeft.length,
            unknown: aNow.unknown + sUnknown,
        }));
        // In abort mode, any single rejected or invalid row halts the load immediately.
        if (!sFailed && sAbort && (sEffectiveRefused.length > 0 || sEffectiveLeft.length > 0))
            sFailed = { status: 'failed', cause: 'refused', reason: sEffectiveRefused[0]?.[1] ?? sEffectiveLeft[0]?.reason };
        // the same reason would come back for every row to the end of the file
        if (!sFailed && rows.length && !sSaved && (rows.length >= MIN_BATCH || !savedRows(sState.load!)))
            sFailed = { status: 'failed', cause: 'refused', reason: sEffectiveRefused[0][1] };
        if (sFailed) {
            end(sFailed);
            return false;
        }
        if (sRecord?.isDue()) record();
        return true;
    };

    for (let sAt = sPlace.file; sAt < files.length; sAt++) {
        if (sAt !== sPlace.file) sPlace = { file: sAt, rows: 0 };
        patchFile(sAt, () => ({ status: 'run' }));
        const read = rowReader(sSnapshot, files[sAt]);
        const newBatch = () => ({
            rows: [] as InsertRow[],
            source: [] as (readonly string[])[],
            lines: [] as number[],
            readAt: [] as number[],
            left: [] as Problem[],
            read: 0,
        });
        let sBatch = newBatch();
        let sChars = 0;
        let sSkip = sPlace.rows;
        const sStartRows = sPlace.rows;
        let sReadFromFile = 0;
        try {
            for await (const { rows, lines } of readRows(files[sAt].file, fileOptions(options, files[sAt]), sNames, sSignal)) {
                if (isStale()) return isStopping() ? end({ status: 'stopped' }) : undefined;
                for (let i = 0; i < rows.length; i++) {
                    if (sSkip) {
                        sSkip -= 1;
                        continue;
                    }
                    const sRow = read(rows[i]);
                    sBatch.read += 1;
                    sReadFromFile += 1;
                    if ('values' in sRow) {
                        sBatch.rows.push(sRow.values);
                        sBatch.source.push(rows[i]);
                        sBatch.lines.push(lines[i]);
                        sBatch.readAt.push(sBatch.read);
                        for (const sValue of sRow.values) sChars += sValue?.length ?? 4;
                    } else {
                        sBatch.left.push({ file: files[sAt].file.name, line: lines[i], ...sRow });
                        if (errorPolicy === 'abort') {
                            if (!(await send(sAt, sBatch))) return;
                            sBatch = newBatch();
                            sChars = 0;
                        }
                    }
                    if (sBatch.rows.length < sBatchSize && sChars < MAX_BATCH_CHARS && sBatch.left.length < MAX_BATCH) continue;
                    if (!(await send(sAt, sBatch))) return;
                    sBatch = newBatch();
                    sChars = 0;
                    if (sState.load!.status === 'stopping') return end({ status: 'stopped' });
                }
            }
            if (sStartRows === 0 && files[sAt].rows > 0 && sReadFromFile === 0) throw new FileFormatError((t) => t('workspace.import.file.cut-short.error'));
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
    if (sState.load || sState.check?.status !== 'done' || mappingError(sState) || !loadColumns(sState).length) return;
    const { isNew, newTable, table, check, files, errorPolicy, writeMode } = sState;
    if (check.ok <= 0 || (errorPolicy === 'abort' && check.left > 0)) return;
    const { name, path } = isNew ? newTablePath(newTable.name) : { name: table!.name, path: pathOf(table!) };
    const sWriteMode: WriteMode = isNew ? 'append' : writeMode;
    sListTurn++;
    sSchemaTurn++;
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
            status: isNew ? 'creating' : sWriteMode === 'replace' ? 'clearing' : 'running',
            path,
            table: name,
            total: check.ok,
            files: files.map(({ file, rows }) => ({ name: file.name, rows, saved: 0, left: 0, refused: 0, unknown: 0, status: 'wait' })),
            created: isNew ? 'no' : undefined,
            cleared: !isNew && sWriteMode === 'replace' ? 'no' : undefined,
            errorPolicy,
            writeMode: sWriteMode,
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
    const { created, cleared } = sState.load;
    const sNextStatus = created && created !== 'yes' ? 'creating' : cleared && cleared !== 'yes' ? 'clearing' : 'running';
    update({ load: { ...sState.load, status: sNextStatus, cause: undefined, reason: undefined } });
    void run();
};
export const stopLoad = () => {
    if (sState.load?.status !== 'running') return;
    update({ load: { ...sState.load, status: 'stopping' } });
    record();
    // waiting for the file, not for rows that are sent: nothing more is read
    if (!sIsSending) sLoads.end();
};
/** No row is saved and none may be (and no existing data was cleared): the choices can still be changed. */
export const canGoBack = (aLoad: LoadState) =>
    aLoad.status === 'failed' &&
    aLoad.created !== 'unknown' &&
    aLoad.cleared !== 'yes' &&
    aLoad.cleared !== 'unknown' &&
    !aLoad.unknownRows.length &&
    !savedRows(aLoad);
/** Back to the columns. A table made for this load is there now, and is the one chosen. */
export const backFromLoad = async () => {
    const { created, path, cause } = sState.load!;
    const sPrevNew = sState.isNew ? sState.newTable : undefined;
    const sPrevSourceNames = sState.columns.map(({ name }) => name);
    const sPrevFlattened = sState.options.flattenJson;
    const sPrevIsJson = firstIsJson();
    const sRefresh = created !== 'yes' && !sState.isNew && (cause === 'table-changed' || cause === 'table-check');
    const sMyRestoreTurn = ++sRestoreTurn;
    sRefused = [];
    sRecord = undefined;
    if (sRefresh && sState.table) {
        // Keep the identity and manual choices for retry, but offer no table or schema until the server confirms write access.
        sRefreshChoice = {
            table: sState.table,
            mapping: sState.mapping,
            fixedValues: sState.fixedValues,
            existingTagMode: sState.existingTagMode,
            manual: sManualMapping,
            sourceNames: sPrevSourceNames,
            flattened: sPreviewFlattened,
            isJson: sPreviewJsonSource,
        };
        sSchemaTurn++;
        update({ load: undefined, check: undefined, step: 1, tables: { status: 'loading', list: [] }, table: undefined, ...emptySchema() });
    } else update({ load: undefined, check: undefined, step: 1 });
    const sBatch = sState.batchId;
    const sStartSchemaTurn = sSchemaTurn;
    const sListOk = await readTables();
    if (!sListOk || sRestoreTurn !== sMyRestoreTurn || sState.batchId !== sBatch || sState.load || sSchemaTurn !== sStartSchemaTurn) return;
    const sMade = created === 'yes' && sState.tables.list.find((aTable) => pathOf(aTable) === path);
    if (!sMade) return;
    update({ isNew: false });
    const sPickOk = await pickTableInternal(sMade);
    if (!sPickOk || sRestoreTurn !== sMyRestoreTurn || sState.batchId !== sBatch || sState.load || sState.isNew || sState.step === 2) return;
    if (!sPrevNew || sState.table !== sMade || !sState.schema) return;
    const sTargets = new Set(targetColumns(sState.schema).map(({ name }) => name));
    const { names } = currentSourceNames(sPrevSourceNames, sPrevIsJson, sPrevFlattened);
    const sBySource = targetsBySource(
        sPrevNew.columns.map(({ source }) => names[source]),
        sPrevNew.columns.map(({ role, name }) => (role === 'skip' ? '' : name.trim().toUpperCase())),
    );
    // While the next first file has no preview, keep the old source order for offerColumns to remap.
    const sCurrentNames = sState.columns.length ? sState.columns.map(({ name }) => name) : sPrevSourceNames;
    const sNextMapping = sCurrentNames.map((name) => {
        const sTarget = sBySource.get(name);
        return sTarget && sTargets.has(sTarget) ? sTarget : '';
    });
    const sTagCol = sMade.kind === 'TAG' ? tagColumnOf(sState.schema) : undefined;
    const sPrevTagMode = sTagCol ? effectiveTagMode(sPrevNew) : 'column';
    const sNextFixed: Record<string, string> = {};
    if (sTagCol && sPrevTagMode === 'fixed') sNextFixed[sTagCol.name] = (sPrevNew.tagName ?? '').trim();
    sManualMapping = true;
    rememberSources(sCurrentNames);
    updateColumns({
        mapping: sPrevTagMode === 'column' || !sTagCol ? sNextMapping : sNextMapping.map((aName) => (aName === sTagCol.name ? '' : aName)),
        existingTagMode: sPrevTagMode,
        fixedValues: sNextFixed,
    });
};

// ---------- a load done again ----------

/** Puts in the table and the columns used last time, now that the files are read. */
const repeatChoices = async ({ database, user, table, files: sSpecFiles, spec }: ImportAgain) => {
    const sErrorPolicy = spec.errorPolicy ?? 'skip';
    const sInitialColumns = sState.columns;
    const sSpecFlattened = !!spec.options?.flattenJson;
    const sSpecIsJson = sSpecFiles.length && !isTxtFile(sSpecFiles[0]) ? isJsonFile(sSpecFiles[0]) : firstIsJson();
    const sMyRestoreTurn = ++sRestoreTurn;
    update({ step: 1, viewing: false, again: undefined, errorPolicy: sErrorPolicy });
    const sBatch = sState.batchId;
    const sStartSchemaTurn = sSchemaTurn;
    const sListOk = await readTables();
    if (!sListOk || sRestoreTurn !== sMyRestoreTurn || sState.batchId !== sBatch || sState.load || sSchemaTurn !== sStartSchemaTurn) return;
    const sTable = findTable(sState.tables.list, { database, user, name: table });
    if (!sTable) {
        // it was never made, or is gone: made again as it was
        const { newTable, columns } = spec;
        if (sState.columns !== sInitialColumns) return;
        if (newTable && columns?.length === sInitialColumns.length && columns.every((aName, i) => aName === sInitialColumns[i].name)) {
            sEditedNewCols = new Set(columns);
            return updateColumns({ isNew: true, newTable, errorPolicy: sErrorPolicy });
        }
        return showTranslatedToast(Toast.error, (t) => t('workspace.setup.table-missing.error'), { id: 'import-files' });
    }
    update({ isNew: false });
    const sPickOk = await pickTableInternal(sTable);
    if (!sPickOk || sRestoreTurn !== sMyRestoreTurn || sState.batchId !== sBatch || sState.load || sState.isNew || sState.step === 2) return;
    const { mapping = {}, fixedValues = {}, existingTagMode, errorPolicy = 'skip', writeMode = 'append', newTable: sSpecNew } = spec;
    if (sState.table !== sTable || !sState.schema) return;
    const sTargets = targetColumns(sState.schema).map(({ name }) => name);
    const sTagCol = sTable.kind === 'TAG' ? tagColumnOf(sState.schema) : undefined;
    const sDerivedTagMode: TagNameMode = sTagCol && existingTagMode ? existingTagMode : sTagCol && sSpecNew ? effectiveTagMode(sSpecNew) : 'column';
    const sReserved = reservedTargets({ table: sTable, schema: sState.schema, fixedValues, existingTagMode: sDerivedTagMode });
    const sCurrentColumns = sState.columns.length ? sState.columns : sInitialColumns;
    const sCurrentNames = sCurrentColumns.map(({ name }) => name);
    // The record lists all source columns, but stores targets only for the ones that were loaded.
    const sSaved = { ...Object.fromEntries((spec.columns ?? []).map((aName) => [aName, ''])), ...mapping };
    const { names, changedPaths } = currentSourceNames(Object.keys(sSaved), sSpecIsJson, sSpecFlattened);
    const sBySource = targetsBySource(names, Object.values(sSaved));
    const sUseSaved = (changedPaths && names.length > 0) || sCurrentNames.some((aName) => sBySource.has(aName));
    const sNextMappingRaw = sUseSaved
        ? sCurrentNames.map((aName) => {
              const sTarget = sBySource.get(aName);
              return sTarget && sTargets.includes(sTarget) ? sTarget : '';
          })
        : matchColumns(sCurrentColumns, sState.schema, sReserved);
    const sNextMapping = sTagCol && sDerivedTagMode !== 'column' ? sNextMappingRaw.map((aName) => (aName === sTagCol.name ? '' : aName)) : sNextMappingRaw;
    const sMergedFixed: Record<string, string> = { ...fixedValues };
    if (sTagCol && sDerivedTagMode === 'fixed' && !(sTagCol.name in sMergedFixed) && sSpecNew?.tagName !== null && sSpecNew?.tagName !== undefined)
        sMergedFixed[sTagCol.name] = sSpecNew.tagName.trim();
    const sNextFixed = Object.fromEntries(Object.entries(sMergedFixed).filter(([aName]) => sTargets.includes(aName) && !sNextMapping.includes(aName)));
    sManualMapping = sUseSaved;
    rememberSources(sCurrentNames);
    updateColumns({ mapping: sNextMapping, fixedValues: sNextFixed, existingTagMode: sDerivedTagMode, errorPolicy, writeMode });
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
    const sFiles: StageSource[] = [];
    for (const { path = '', size, modified = 0 } of aFiles) {
        const sNow = sListed?.ok ? await listedEntry(aStage, path, sListed.data).catch(() => undefined) : undefined;
        if (sState.again !== sAgain) return;
        // A missing file reports its read error during the scan.
        sFiles.push(stageSourceOf(sNow ?? { stage: aStage, path, size, modified }));
    }
    await addFiles(sFiles);
};

// ---------- the rows that are not saved ----------

const csvLine = (aCells: readonly (string | number)[]) =>
    `${aCells.map((aCell) => (/[",\r\n]/.test(String(aCell)) ? `"${String(aCell).replace(/"/g, '""')}"` : aCell)).join(',')}\r\n`;

/** The rows that are left out, whole, with why: as a CSV file to mend and load again. */
export const leftOutCsv = async (): Promise<Blob> => {
    const sFrom = sState;
    const { files, options, columns, load } = sFrom;
    const sNames = columns.map(({ name }) => name);
    const sRefusedAt = new Map(sRefused.map((aRow) => [`${aRow.file}:${aRow.line}`, aRow.reason]));
    const t = i18n.t.bind(i18n);
    const sHeads = [t('workspace.import.problems.file.label'), t('workspace.import.problems.line.label'), t('workspace.import.problems.reason.label')];
    const sParts = ['\uFEFF', csvLine([...sHeads, ...sNames])];
    const sUnsaid = t('workspace.import.problem.unknown.error');
    for (const [sAt, sEntry] of files.entries()) {
        const { file } = sEntry;
        const read = rowReader(sFrom, sEntry);
        const sUnknown = load?.unknownRows.filter((aRows) => aRows.file === sAt) ?? [];
        for await (const { rows, lines } of readRows(file, fileOptions(options, sEntry), sNames)) {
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
