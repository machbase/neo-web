import request from '../core';
import { nameSql } from '@/components/screens/import/newTable';
import { detectTimeFormat, parseTime, zoneOffset } from '@/components/screens/import/importTime';
import { isNumericType } from '@/utils/isNumericType';
import { ArrayValueError } from '@/utils/arrayValue';
import type { StageFileRef } from '@/recoil/stages';
import { sqlContains, sqlString } from '@/utils/queryText';
import { getColumnType } from '@/utils/dashboardUtil';
import { E_COLUMN_FLAG } from '@/components/side/DBExplorer/utils';
import { exactNumberText } from '@/components/screens/studio/decimal';
import {
    axisValue,
    countTags,
    isSameCatalogTable,
    listCatalogTables,
    listTags,
    LOG_AXIS,
    pathOf,
    readSchema,
    type CatalogRange,
    type CatalogSchema,
    type CatalogTable,
    type CatalogTableKind,
    type CatalogTag,
} from './catalog';
import { type FileRef, isInstant, isLocalTime, isTextFile, readStageHead, stageSource, withFormat, ZONE, type StageColumn } from './stages';
import { NoAnswerError, readRows, StatementError } from './sysTable';

// What the analysis studio (#1610) reads: a tag of a table, a time-ordered table, and a stage file as the same thing —
// a time and a numeric value. Queries run over POST /api/query with rowsArray + ns.str + preserveArrayNumbers so small
// floats, large 64-bit integers, and long SQL statements stay intact, and AbortSignal can cancel slow queries.

export interface StudioTagRef {
    database: string;
    user: string;
    table: string;
    tag: string;
}
export interface StudioTableRef {
    database: string;
    user: string;
    table: string;
}
/** `value` and `time` are columns; absent, the first that will do. */
export type StudioSource = (StageFileRef | StudioTagRef | StudioTableRef) & { value?: string; time?: string };
export type StudioFile = StageFileRef & { value?: string; time?: string };

export const isFileSource = (aSource: StudioSource): aSource is StudioFile => 'path' in aSource;
export const isTagSource = (aSource: StudioSource): aSource is StudioTagRef & { value?: string; time?: string } => 'tag' in aSource;
export const isTableSource = (aSource: StudioSource): aSource is StudioTableRef & { value?: string; time?: string } =>
    !isFileSource(aSource) && !isTagSource(aSource);

/** The underlying tag, table or file, regardless of which value column is picked. */
export const baseSourceKey = (aSource: StudioSource) =>
    JSON.stringify(
        isFileSource(aSource)
            ? ['file', aSource.stage, aSource.path]
            : isTagSource(aSource)
              ? ['tag', aSource.database, aSource.user, aSource.table, aSource.tag]
              : ['table', aSource.database, aSource.user, aSource.table],
    );

/**
 * Identity of a source entry in the studio: includes `value` when specified so two distinct numeric columns of the
 * same tag, table or file can be compared side by side.
 */
export const sourceKey = (aSource: StudioSource) => {
    const sBase = isFileSource(aSource)
        ? [aSource.stage, aSource.path]
        : isTagSource(aSource)
          ? [aSource.database, aSource.user, aSource.table, aSource.tag]
          : ['table', aSource.database, aSource.user, aSource.table];
    return JSON.stringify(aSource.value ? [...sBase, aSource.value] : sBase);
};

/** A source in a statement. */
export interface SourceSql {
    from: string;
    /** Empty when every row is meant. */
    where: string;
    /** The time as an instant, and the value. */
    t: string;
    v: string;
}

export interface SourceInfo {
    values: readonly string[];
    times: readonly string[];
    value: string;
    time: string;
    unit?: string;
    tableKind?: CatalogTableKind;
    /** Absent when the server keeps no number of a tag's rows. */
    rows?: number;
    /** From the first time to the last, in ms; absent when there is no value. */
    range?: CatalogRange;
    /** The zone the times are read in, when the file does not say one. */
    zone?: string;
    sql: SourceSql;
}

/** Why a source cannot be compared, for the screen to put in words. */
export type SourceIssue = 'table-missing' | 'denied' | 'not-by-time' | 'no-number' | 'number-missing' | 'tag-missing' | 'no-time' | 'time-missing';
const ISSUE_TEXTS: Readonly<Record<SourceIssue, string>> = {
    'table-missing': 'This table is no longer there.',
    denied: 'You do not have SELECT permission on this table.',
    'not-by-time': 'This table is not ordered by time.',
    'no-number': 'This source has no number column.',
    'number-missing': 'This source has no such number column.',
    'tag-missing': 'This tag is no longer there.',
    'no-time': 'This source has no time column to compare by.',
    'time-missing': 'This source has no such time column.',
};
export class SourceError extends StatementError {
    constructor(
        readonly issue: SourceIssue,
        readonly column?: string,
    ) {
        super(ISSUE_TEXTS[issue]);
    }
}
const fail = (aIssue: SourceIssue, aColumn?: string): never => {
    throw new SourceError(aIssue, aColumn);
};
const number = (aCell: unknown) => (aCell == null ? undefined : Number(aCell));
const pick = <T extends { name: string }>(aList: readonly T[], aName?: string) => (aName === undefined ? aList[0] : aList.find(({ name }) => name === aName));

// ---------- lossless query over POST /api/query ----------

const isAbortError = (aError: unknown, aSignal?: AbortSignal): boolean => {
    if (aSignal?.aborted) return true;
    if (!aError || typeof aError !== 'object') return false;
    const { code, name } = aError as { code?: unknown; name?: unknown };
    return code === 'ERR_CANCELED' || name === 'CanceledError' || name === 'AbortError';
};

const makeAbortError = () => {
    const sError = new Error('Aborted');
    sError.name = 'AbortError';
    return sError;
};

/** Converts an epoch-nanosecond value (string or number) to milliseconds using BigInt when integral. */
export const nsToMs = (aValue: unknown, aRound: 'floor' | 'ceil' | 'exact' = 'exact'): number => {
    const sText = typeof aValue === 'string' ? aValue.trim() : undefined;
    if (sText && /^-?\d+$/.test(sText)) {
        const sNs = BigInt(sText);
        if (aRound === 'exact') {
            const sMs = sNs / 1_000_000n;
            const sRem = sNs % 1_000_000n;
            return Number(sMs) + Number(sRem) / 1e6;
        }
        const sQuot = sNs / 1_000_000n;
        const sRem = sNs % 1_000_000n;
        if (aRound === 'floor') return Number(sRem < 0n ? sQuot - 1n : sQuot);
        return Number(sRem > 0n ? sQuot + 1n : sQuot);
    }
    const sNum = Number(aValue);
    if (aRound === 'floor') return Math.floor(sNum / 1e6);
    if (aRound === 'ceil') return Math.ceil(sNum / 1e6);
    return sNum / 1e6;
};

interface StudioQueryResult {
    columns: string[];
    types: string[];
    rows: unknown[][];
}

/** Normalizes both rowsArray=true object rows (in data.columns order) and legacy array rows. */
const extractRows = (aData: { columns?: string[]; types?: string[]; rows?: unknown[] }): StudioQueryResult => {
    const columns = Array.isArray(aData.columns) ? aData.columns : [];
    const types = Array.isArray(aData.types) ? aData.types : [];
    const sRaw = Array.isArray(aData.rows) ? aData.rows : [];
    if (!sRaw.length) return { columns, types, rows: [] };
    const sFirst = sRaw[0];
    if (Array.isArray(sFirst)) {
        if (sRaw.some((aRow) => !Array.isArray(aRow))) throw new StatementError('Mixed row formats in query response.');
        if (columns.length && sRaw.some((aRow) => (aRow as unknown[]).length !== columns.length))
            throw new StatementError('Row column count does not match columns.');
        return { columns, types, rows: sRaw as unknown[][] };
    }
    if (!columns.length) throw new StatementError('Missing column list for object rows.');
    if (new Set(columns).size !== columns.length) throw new StatementError('Duplicate column names in query response.');
    const rows = sRaw.map((aRow) => {
        if (!aRow || typeof aRow !== 'object' || Array.isArray(aRow)) throw new StatementError('Mixed row formats in query response.');
        const sObj = aRow as Record<string, unknown>;
        const sKeys = Object.keys(sObj);
        if (sKeys.length !== columns.length || columns.some((aCol) => !(aCol in sObj)))
            throw new StatementError('Row keys do not match columns.');
        return columns.map((aCol) => sObj[aCol]);
    });
    return { columns, types, rows };
};

/** Readable non-TAG table kinds supported as time-ordered general table sources in Analysis studio. */
export const STUDIO_TABLE_KINDS = new Set<CatalogTableKind>(['LOG', 'TRANSACTION', 'VIEW', 'VOLATILE', 'LOOKUP', 'FIXED']);

/** Numeric columns eligible for Analysis studio (including DECIMAL, which Neo supports in AVG/MIN/MAX). */
export const studioNumericColumns = ({ columns, axis }: CatalogSchema) =>
    columns
        .filter(({ numeric, type, meta, name }) => (numeric || isNumericType(type)) && !meta && name !== axis?.column)
        .sort((a, b) => Number((b.flag & E_COLUMN_FLAG.SUMMARIZED) > 0) - Number((a.flag & E_COLUMN_FLAG.SUMMARIZED) > 0));

const parseErrorBody = (aBody: unknown): { success?: unknown; reason?: unknown } | undefined => {
    if (aBody && typeof aBody === 'object') return aBody as { success?: unknown; reason?: unknown };
    if (typeof aBody !== 'string') return undefined;
    try {
        const sParsed = JSON.parse(aBody);
        return sParsed && typeof sParsed === 'object' ? (sParsed as { success?: unknown; reason?: unknown }) : undefined;
    } catch {
        return undefined;
    }
};

/** Executes SQL via POST /api/query with lossless numbers, ns.str timestamps, and AbortSignal cancellation. */
export const queryStudio = async (aSql: string, aSignal?: AbortSignal): Promise<StudioQueryResult> => {
    if (aSignal?.aborted) throw makeAbortError();
    let sResponse: any;
    try {
        sResponse = await request({
            method: 'POST',
            url: '/api/query',
            data: { q: aSql, rowsArray: true, timeformat: 'ns.str' },
            preserveArrayNumbers: true,
            signal: aSignal,
        } as any);
    } catch (aError) {
        if (isAbortError(aError, aSignal)) throw makeAbortError();
        if (aError instanceof ArrayValueError) throw new StatementError(aError.message);
        throw aError;
    }
    if (aSignal?.aborted) throw makeAbortError();
    if (sResponse?.success === true) return extractRows(sResponse.data ?? {});
    if (isAbortError(sResponse, aSignal)) throw makeAbortError();
    const sBody = parseErrorBody(sResponse?.data);
    const sReason =
        (typeof sBody?.reason === 'string' && sBody.reason) ||
        (typeof sResponse?.reason === 'string' && sResponse.reason) ||
        (typeof sResponse?.message === 'string' && sResponse.message) ||
        undefined;
    throw new (typeof (sResponse?.success ?? sBody?.success) === 'boolean' ? StatementError : NoAnswerError)(sReason);
};

// ---------- a tag ----------

let sListing: Promise<CatalogTable[]> | undefined;
/** Several sources are looked up at once: they share one list. */
const listTables = () => (sListing ??= listCatalogTables().finally(() => (sListing = undefined)));

/**
 * Why a table is not among the listed ones: the list leaves out those the account may not read, so the catalog is asked
 * for it by name. Where that is not answered either, it is taken for gone.
 */
const failUnlisted = async ({ database, user, table }: StudioTableRef): Promise<never> => {
    const sIsThere = await readRows(
        'SELECT MT.ID FROM M$SYS_TABLES MT, M$SYS_USERS MU WHERE MT.USER_ID = MU.USER_ID' +
            ` AND MT.DATABASE_NAME = ${sqlString(database)} AND MU.NAME = ${sqlString(user)} AND MT.NAME = ${sqlString(table)}`,
    ).then(
        (aRows) => aRows.length > 0,
        (aError) => {
            if (aError instanceof NoAnswerError) throw aError;
            return false;
        },
    );
    return sIsThere ? fail('denied', table) : fail('table-missing');
};

const describeTag = async (aSource: StudioTagRef & { value?: string }, aSignal?: AbortSignal): Promise<SourceInfo> => {
    const sTable = (await listTables()).find((aTable) => isSameCatalogTable(aTable, { ...aSource, name: aSource.table }));
    if (!sTable) return failUnlisted(aSource);
    if (!sTable.readable) return fail('denied', sTable.name);
    const sSchema = await readSchema(sTable);
    const { tag, axis } = sSchema;
    if (!tag || axis?.kind !== 'time') return fail('not-by-time');
    const sValues = studioNumericColumns(sSchema).map(({ name }) => name);
    if (!sValues.length) return fail('no-number');
    const value = aSource.value ?? sValues[0];
    if (!sValues.includes(value)) return fail('number-missing', value);
    const [sTag] = await listTags(sTable, sSchema, '', [aSource.tag]);
    if (!sTag) return fail('tag-missing');
    const sql = { from: pathOf(sTable), where: `${nameSql(tag)} = ${sqlString(aSource.tag)}`, t: nameSql(axis.column), v: nameSql(value) };
    const sInfo: SourceInfo = {
        values: sValues,
        times: [axis.column],
        value,
        time: axis.column,
        unit: sTag.unit,
        tableKind: sTable.kind,
        rows: sTag.rows,
        sql,
    };
    if (sTag.rows !== undefined) return { ...sInfo, range: sTag.rows ? sTag.range : undefined };
    // a mounted database, or a very long name: the server keeps no statistics of it
    const [aFrom, aTo] = (await queryStudio(`SELECT MIN(${sql.t}) AS FIRST_AT, MAX(${sql.t}) AS LAST_AT FROM ${sql.from} WHERE ${sql.where}`, aSignal)).rows[0] ?? [];
    return { ...sInfo, range: aFrom == null || aTo == null ? undefined : [nsToMs(aFrom, 'floor'), nsToMs(aTo, 'ceil')] };
};

// ---------- a time-ordered general table (LOG, TRANSACTION, VIEW, etc.) ----------

const tableTimeColumns = (aTable: CatalogTable, aSchema: CatalogSchema): string[] => {
    const sNames: string[] = [];
    if (aSchema.axis?.kind === 'time') sNames.push(aSchema.axis.column);
    for (const aColumn of aSchema.columns) {
        if (aColumn.type === 'DATETIME' && !sNames.includes(aColumn.name)) sNames.push(aColumn.name);
    }
    if (aTable.kind === 'LOG' && !sNames.includes(LOG_AXIS.column)) sNames.unshift(LOG_AXIS.column);
    return sNames;
};

const describeTable = async (aSource: StudioTableRef & { value?: string; time?: string }, aSignal?: AbortSignal): Promise<SourceInfo> => {
    const sTable = (await listTables()).find((aTable) => isSameCatalogTable(aTable, { ...aSource, name: aSource.table }));
    if (!sTable) return failUnlisted(aSource);
    if (!sTable.readable) return fail('denied', sTable.name);
    if (sTable.kind === 'TAG') return fail('tag-missing');
    if (!STUDIO_TABLE_KINDS.has(sTable.kind)) return fail('not-by-time');
    const sSchema = await readSchema(sTable);
    const sTimes = tableTimeColumns(sTable, sSchema);
    if (!sTimes.length) return fail(aSource.time ? 'time-missing' : 'no-time', aSource.time);
    const time = aSource.time ?? sTimes[0];
    if (!sTimes.includes(time)) return fail('time-missing', time);
    const sValues = studioNumericColumns(sSchema)
        .map(({ name }) => name)
        .filter((aName) => aName !== time);
    if (!sValues.length) return fail('no-number');
    const value = aSource.value ?? sValues[0];
    if (!sValues.includes(value)) return fail('number-missing', value);
    const from = pathOf(sTable);
    const t = nameSql(time);
    const v = nameSql(value);
    const [aCount, aFrom, aTo] =
        (await queryStudio(`SELECT COUNT(*) AS ROW_COUNT, MIN(${t}) AS FIRST_AT, MAX(${t}) AS LAST_AT FROM ${from} WHERE ${v} IS NOT NULL`, aSignal)).rows[0] ?? [];
    return {
        values: sValues,
        times: sTimes,
        value,
        time,
        tableKind: sTable.kind,
        rows: Number(aCount ?? 0),
        range: aFrom == null || aTo == null ? undefined : [nsToMs(aFrom, 'floor'), nsToMs(aTo, 'ceil')],
        sql: { from, where: '', t, v },
    };
};

// ---------- a file ----------

interface TimeColumn {
    name: string;
    /** The column as an instant, or as the clock it was written from when nothing says which zone's. */
    sql: string;
    isClock?: boolean;
    /** A number, which may as well be an amount. */
    isNumber?: boolean;
}

/**
 * Blanks of a text file are no value; without saying so a column with one is read as text. The option goes in as it is:
 * READ takes its own literal, and `""` written the way sqlString writes it is refused.
 */
const fileSource = (aFile: FileRef) => (isTextFile(aFile) ? stageSource(aFile).replace(/\)$/, `, 'null_values=""')`) : stageSource(aFile));
const UNIT_NS = { s: 1_000_000_000, ms: 1_000_000, us: 1000, ns: 1 } as const;
const HEAD_ROWS = 50;

const timeColumns = async (aFile: FileRef, aColumns: readonly StageColumn[], aRows: readonly unknown[][]): Promise<TimeColumn[]> => {
    const sample = (aFrom: readonly unknown[][], aIndex: number) =>
        aFrom
            .map((aRow) => aRow[aIndex])
            .filter((aCell) => aCell != null && aCell !== '')
            .map(String);
    // the server takes a text file's times without a zone for UTC, and does not tell: the text itself does
    let sTexts: readonly unknown[][] | undefined;
    if (isTextFile(aFile) && aColumns.some(isInstant)) {
        const sHead = await readStageHead(aFile, HEAD_ROWS, 'all_varchar=true');
        if (!sHead.ok) throw new (sHead.unanswered ? NoAnswerError : StatementError)(sHead.reason);
        sTexts = sHead.data.rows;
    }
    const sTimes = aColumns.flatMap((aColumn, i): TimeColumn[] => {
        const { name, type } = aColumn;
        const sName = nameSql(name);
        if (isInstant(aColumn))
            return sTexts && !sample(sTexts, i).some((aText) => ZONE.test(aText))
                ? [{ name, sql: `(${sName} AT TIME ZONE 'UTC')`, isClock: true }]
                : [{ name, sql: sName }];
        if (isLocalTime(aColumn)) return [{ name, sql: sName, isClock: true }];
        if (/^date$/i.test(type)) return [{ name, sql: `CAST(${sName} AS TIMESTAMP WITHOUT TIME ZONE)`, isClock: true }];
        const sValues = sample(aRows, i);
        if (/^string$/i.test(type)) {
            if (!sValues.length || detectTimeFormat(name, sValues) !== 'iso') return [];
            return [
                sValues.some((aText) => ZONE.test(aText))
                    ? { name, sql: `TO_DATE(${sName})` }
                    : { name, sql: `CAST(${sName} AS TIMESTAMP WITHOUT TIME ZONE)`, isClock: true },
            ];
        }
        if (!isNumericType(type)) return [];
        const sFormat = detectTimeFormat(name, sValues);
        if (!sFormat || !(sFormat in UNIT_NS)) return [];
        const sUnit = UNIT_NS[sFormat as keyof typeof UNIT_NS];
        return [{ name, sql: `FROM_TIMESTAMP(${sName}${sUnit > 1 ? ` * ${sUnit}` : ''})`, isNumber: true }];
    });
    return sTimes.sort((a, b) => Number(!!a.isNumber) - Number(!!b.isNumber));
};

const WEEK = 7 * 86_400_000;
/** What the zone's clock is ahead of UTC when it shows this. */
const clockOffset = (aZone: string, aClock: number) => zoneOffset(aZone, aClock - zoneOffset(aZone, aClock));
const offsetText = (aOffset: number) => {
    const sMinutes = Math.round(Math.abs(aOffset) / 60_000);
    return `${aOffset < 0 ? '-' : '+'}${String(Math.floor(sMinutes / 60)).padStart(2, '0')}:${String(sMinutes % 60).padStart(2, '0')}`;
};

/**
 * A clock as an instant. The server does not know the zones by name, so the zone's offsets between the file's first and
 * last time are written out: one of them, or two for each summer in between.
 */
export const clockSql = (aClock: string, aZone: string, [aFrom, aTo]: CatalogRange): string => {
    const sTurns: { at: number; offset: number }[] = [];
    let sOffset = clockOffset(aZone, aFrom);
    const sFirst = sOffset;
    for (let sAt = aFrom; sAt < aTo; ) {
        const sNext = Math.min(aTo, sAt + WEEK);
        const offset = clockOffset(aZone, sNext);
        if (offset !== sOffset) {
            let [sLow, sHigh] = [Math.floor(sAt / 60_000), Math.ceil(sNext / 60_000)];
            while (sHigh - sLow > 1) {
                const sMiddle = (sLow + sHigh) >> 1;
                if (clockOffset(aZone, sMiddle * 60_000) === sOffset) sLow = sMiddle;
                else sHigh = sMiddle;
            }
            sTurns.push({ at: sHigh * 60_000, offset });
            sOffset = offset;
        }
        sAt = sNext;
    }
    const inZone = (aOffset: number) => `${aClock} AT TIME ZONE '${offsetText(aOffset)}'`;
    if (!sTurns.length) return `(${inZone(sFirst)})`;
    const sCases = sTurns.map(({ at }, i) => {
        const sText = new Date(at).toISOString().slice(0, 19).replace('T', ' ');
        return `WHEN ${aClock} < TIMESTAMP WITHOUT TIME ZONE '${sText}' THEN ${inZone(i ? sTurns[i - 1].offset : sFirst)}`;
    });
    return `(CASE ${sCases.join(' ')} ELSE ${inZone(sOffset)} END)`;
};

const describeFile = async (aSource: StudioFile, aZone: string, aSignal?: AbortSignal): Promise<SourceInfo> => {
    const aFile = await withFormat(aSource);
    const from = fileSource(aFile);
    const { columns: sNames, types, rows } = await queryStudio(`SELECT * FROM ${from} LIMIT ${HEAD_ROWS}`, aSignal);
    const columns = sNames.map((name, i): StageColumn => ({ name, type: types[i] }));
    const sTimes = await timeColumns(aFile, columns, rows);
    const sTime = pick(sTimes, aFile.time);
    if (!sTime) return fail(aFile.time ? 'time-missing' : 'no-time', aFile.time);
    // a measured value is more often a fraction than a whole number, and a number that may be a time is the last choice
    const rank = ({ name, type }: StageColumn) => (sTimes.some((aTime) => aTime.name === name) ? 2 : /^(double|float|decimal)/i.test(type) ? 0 : 1);
    const sValues = columns.filter(({ name, type }) => isNumericType(type) && name !== sTime.name).sort((a, b) => rank(a) - rank(b));
    const sValue = pick(sValues, aFile.value);
    if (!sValue) return fail(aFile.value ? 'number-missing' : 'no-number', aFile.value);

    const v = nameSql(sValue.name);
    const [aCount, aFirst, aLast] =
        (await queryStudio(`SELECT COUNT(*) AS ROW_COUNT, MIN(${sTime.sql}) AS FIRST_AT, MAX(${sTime.sql}) AS LAST_AT FROM ${from} WHERE ${v} IS NOT NULL`, aSignal)).rows[0] ?? [];
    let range: CatalogRange | undefined;
    let t = sTime.sql;
    if (aFirst != null && aLast != null) {
        if (sTime.isClock) {
            // as if the clock were UTC's; convert via BigInt so sub-millisecond nanoseconds never drift by 1ms
            const sFirstNs = parseTime(String(aFirst), 'iso', 'UTC');
            const sLastNs = parseTime(String(aLast), 'iso', 'UTC');
            if (sFirstNs && sLastNs) {
                const sFromClock = nsToMs(sFirstNs, 'floor');
                const sToClock = nsToMs(sLastNs, 'ceil');
                t = clockSql(sTime.sql, aZone, [sFromClock, sToClock]);
                const sFirstOffset = BigInt(clockOffset(aZone, sFromClock)) * 1_000_000n;
                const sLastOffset = BigInt(clockOffset(aZone, sToClock)) * 1_000_000n;
                range = [
                    nsToMs(String(BigInt(sFirstNs) - sFirstOffset), 'floor'),
                    nsToMs(String(BigInt(sLastNs) - sLastOffset), 'ceil'),
                ];
            }
        } else range = [nsToMs(aFirst, 'floor'), nsToMs(aLast, 'ceil')];
    }
    return {
        values: sValues.map(({ name }) => name),
        times: sTimes.map(({ name }) => name),
        value: sValue.name,
        time: sTime.name,
        rows: Number(aCount ?? 0),
        range,
        zone: sTime.isClock ? aZone : undefined,
        sql: { from, where: '', t, v },
    };
};

/** Where the source's values are and what they can be. Throws a StatementError that says why, when it cannot be used. */
export const describeSource = (aSource: StudioSource, aZone: string, aSignal?: AbortSignal): Promise<SourceInfo> =>
    isFileSource(aSource) ? describeFile(aSource, aZone, aSignal) : isTagSource(aSource) ? describeTag(aSource, aSignal) : describeTable(aSource, aSignal);

// ---------- one source over a period (half-open [from, to)) ----------

const halfOpen = ({ where, t, v }: SourceSql, [aFrom, aTo]: CatalogRange) =>
    [where, `${t} >= ${axisValue('time', aFrom)}`, `${t} < ${axisValue('time', aTo)}`, `${v} IS NOT NULL`].filter(Boolean).join(' AND ');

export interface StudioStats {
    count: number;
    average?: number;
    min?: number;
    max?: number;
    rawAverage?: string;
    rawMin?: string;
    rawMax?: string;
    /** The first and last value's time, in ms. */
    first?: number;
    last?: number;
}

/** Of the values themselves, not of their averages, over the exact same half-open [from, to) boundary as the bins. */
export const readSourceStats = async (aSql: SourceSql, aRange: CatalogRange, aSignal?: AbortSignal): Promise<StudioStats> => {
    const { from, t, v } = aSql;
    const [aCount, aAverage, aMin, aMax, aFirst, aLast] =
        (
            await queryStudio(
                `SELECT COUNT(*) AS ROW_COUNT, AVG(${v}) AS AVG_VALUE, MIN(${v}) AS MIN_VALUE, MAX(${v}) AS MAX_VALUE, MIN(${t}) AS FIRST_AT, MAX(${t}) AS LAST_AT FROM ${from} WHERE ${halfOpen(aSql, aRange)}`,
                aSignal,
            )
        ).rows[0] ?? [];
    return {
        count: Number(aCount ?? 0),
        average: number(aAverage),
        min: number(aMin),
        max: number(aMax),
        rawAverage: exactNumberText(aAverage),
        rawMin: exactNumberText(aMin),
        rawMax: exactNumberText(aMax),
        first: aFirst == null ? undefined : nsToMs(aFirst, 'exact'),
        last: aLast == null ? undefined : nsToMs(aLast, 'exact'),
    };
};

// ---------- several, at the same times ----------

export type AlignMissing = 'all' | 'drop' | 'keep';
export type DiffMetric = 'avg' | 'max';
export interface AlignDiff {
    base: number;
    targets: readonly number[];
    metric: DiffMetric;
}

export interface AlignQuery {
    /** `range` is the part of the period whose intervals the source fills; absent, all of it. */
    sources: readonly { name: string; sql: SourceSql; range?: CatalogRange }[];
    /** Up to its end, and not at it: an interval that starts there is the next period's. */
    range: CatalogRange;
    /** Ms. */
    step: number;
    /** A moment an interval starts at, in ms. */
    origin: number;
    /** How missing intervals are handled: 'all' keeps any interval present in any source, 'keep' keeps base's, 'drop' keeps common. */
    missing?: AlignMissing;
    /** Legacy flag equivalent to missing: 'keep' vs 'drop' when `missing` is omitted. */
    keepsBase?: boolean;
    /** Baseline difference config (`target - base` for each target); null omits difference columns. Defaults to base=0 vs all others. */
    diff?: AlignDiff | null;
}

const LETTERS = ['A', 'B', 'C', 'D'];

const modeOf = ({ missing, keepsBase }: Pick<AlignQuery, 'missing' | 'keepsBase'>): AlignMissing => missing ?? (keepsBase ? 'keep' : 'drop');

const resolvedDiff = (aQuery: Pick<AlignQuery, 'sources' | 'diff'>): AlignDiff | undefined => {
    const sCount = aQuery.sources.length;
    if (sCount < 2 || aQuery.diff === null) return undefined;
    const sDiff =
        aQuery.diff ?? { base: 0, targets: aQuery.sources.map((_, i) => i).filter((i) => i !== 0), metric: 'avg' as const };
    if (!Number.isInteger(sDiff.base) || sDiff.base < 0 || sDiff.base >= sCount) return undefined;
    const sTargets = sDiff.targets.filter(
        (aAt, aIdx, aArr) => Number.isInteger(aAt) && aAt >= 0 && aAt < sCount && aAt !== sDiff.base && aArr.indexOf(aAt) === aIdx,
    );
    return sTargets.length ? { base: sDiff.base, targets: sTargets, metric: sDiff.metric === 'max' ? 'max' : 'avg' } : undefined;
};

/** One source in intervals. */
const binsSql = (
    { sql, range: aOwn }: AlignQuery['sources'][number],
    { range, step, origin }: Pick<AlignQuery, 'range' | 'step' | 'origin'>,
    aSelect: 'full' | 'avg' | 'max' = 'full',
    aSourceIndex?: number,
) => {
    const sBin = step % 1000 ? `'msec', ${step}` : `'second', ${step / 1000}`;
    const { from, where, t, v } = sql;
    const [sFrom, sTo] = (aOwn ?? range).map((aAt) => axisValue('time', aAt));
    const sWhere = [where, `${t} >= ${sFrom}`, `${t} < ${sTo}`, `${v} IS NOT NULL`].filter(Boolean).join(' AND ');
    const sPrefix = aSourceIndex === undefined ? '' : `${aSourceIndex} AS SRC, `;
    const sFields =
        aSelect === 'avg'
            ? `AVG(${v}) AS V`
            : aSelect === 'max'
              ? `MAX(${v}) AS V`
              : `AVG(${v}) AS V, MIN(${v}) AS LO, MAX(${v}) AS HI, COUNT(${v}) AS C`;
    return `SELECT ${sPrefix}DATE_BIN(${sBin}, ${t}, ${origin ? `${origin}000000` : 0}) AS T, ${sFields}\n    FROM ${from}\n    WHERE ${sWhere}\n    GROUP BY T`;
};

const joined = (aBins: readonly string[], aJoin: string) =>
    aBins.map((aSql, i) => `${i ? `${aJoin} ` : 'FROM '}(\n    ${aSql}\n) ${LETTERS[i]}${i ? ` ON A.T = ${LETTERS[i]}.T` : ''}`).join('\n');

/** The names as columns: letters, digits and underscores, each its own. */
export const columnNames = (aNames: readonly string[]): string[] => {
    const sTaken = new Set(['TIME', 'DIFFERENCE']);
    return aNames.map((aName) => {
        const sPlain =
            aName
                .replace(/[^\p{L}\p{N}]+/gu, '_')
                .replace(/^_+|_+$/g, '')
                .slice(0, 32) || 'source';
        for (let i = 1; ; i++) {
            const sName = i > 1 ? `${sPlain}_${i}` : sPlain;
            const sAll = ['', '_MIN', '_MAX', '_COUNT', '_DIFF'].map((aEnd) => `${sName}${aEnd}`.toUpperCase());
            if (sAll.some((aText) => sTaken.has(aText))) continue;
            sAll.forEach((aText) => sTaken.add(aText));
            return sName;
        }
    });
};

/** Every source's average, minimum, maximum, and valid count in the same intervals, plus each target's difference against the baseline. */
export const alignedSql = (aQuery: AlignQuery): string => {
    const sNames = columnNames(aQuery.sources.map(({ name }) => name));
    const sMode = modeOf(aQuery);
    const sDiff = resolvedDiff(aQuery);
    const sMetricCol = sDiff?.metric === 'max' ? 'HI' : 'V';

    if (sMode === 'all' && aQuery.sources.length > 1) {
        const sColumns = sNames.map((aName, i) =>
            [
                `MAX(CASE WHEN SRC = ${i} THEN V END) AS ${nameSql(aName)}`,
                `MAX(CASE WHEN SRC = ${i} THEN LO END) AS ${nameSql(`${aName}_MIN`)}`,
                `MAX(CASE WHEN SRC = ${i} THEN HI END) AS ${nameSql(`${aName}_MAX`)}`,
                `MAX(CASE WHEN SRC = ${i} THEN C END) AS ${nameSql(`${aName}_COUNT`)}`,
            ].join(', '),
        );
        if (sDiff) {
            for (const aTarget of sDiff.targets)
                sColumns.push(
                    `MAX(CASE WHEN SRC = ${aTarget} THEN ${sMetricCol} END) - MAX(CASE WHEN SRC = ${sDiff.base} THEN ${sMetricCol} END) AS ${nameSql(`${sNames[aTarget]}_DIFF`)}`,
                );
        }
        const sUnion = aQuery.sources.map((aSource, i) => `    ${binsSql(aSource, aQuery, 'full', i).replace(/\n/g, '\n    ')}`).join('\n    UNION ALL\n');
        return `SELECT T AS TIME,\n    ${sColumns.join(',\n    ')}\nFROM (\n${sUnion}\n) U\nGROUP BY T\nORDER BY T`;
    }

    const sColumns = sNames.map((aName, i) => {
        const sLetter = LETTERS[i];
        return `${sLetter}.V AS ${nameSql(aName)}, ${sLetter}.LO AS ${nameSql(`${aName}_MIN`)}, ${sLetter}.HI AS ${nameSql(`${aName}_MAX`)}, ${sLetter}.C AS ${nameSql(`${aName}_COUNT`)}`;
    });
    if (sDiff) {
        for (const aTarget of sDiff.targets)
            sColumns.push(`${LETTERS[aTarget]}.${sMetricCol} - ${LETTERS[sDiff.base]}.${sMetricCol} AS ${nameSql(`${sNames[aTarget]}_DIFF`)}`);
    }
    return (
        `SELECT A.T AS TIME,\n    ${sColumns.join(',\n    ')}\n` +
        `${joined(
            aQuery.sources.map((aSource) => binsSql(aSource, aQuery, 'full')),
            sMode === 'keep' ? 'LEFT OUTER JOIN' : 'JOIN',
        )}\nORDER BY A.T`
    );
};

export interface AlignedValue {
    average: number;
    min: number;
    max: number;
    count?: number;
    rawAverage?: string;
    rawMin?: string;
    rawMax?: string;
}
export interface AlignedRow {
    /** The interval's start, in ms. */
    at: number;
    /** In the sources' order; none where a source has nothing. */
    values: (AlignedValue | undefined)[];
}
export interface Aligned {
    rows: AlignedRow[];
    ms: number;
}

export const readAligned = async (aQuery: AlignQuery, aSignal?: AbortSignal): Promise<Aligned> => {
    const sStart = performance.now();
    const { rows } = await queryStudio(alignedSql(aQuery), aSignal);
    const sCount = aQuery.sources.length;
    const sDiff = resolvedDiff(aQuery);
    const sFixed = 1 + (sDiff ? sDiff.targets.length : 0);
    const sExpectedFull = sFixed + sCount * 4;
    const sExpectedLegacy = sFixed + sCount * 3;
    let sStride = 4;
    if (rows.length) {
        const sLen = rows[0].length;
        if (sCount > 0 && sLen === sExpectedLegacy) sStride = 3;
        else if (sLen !== sExpectedFull) throw new StatementError('Unexpected column count in aligned query response.');
        if (rows.some((aRow) => aRow.length !== sLen)) throw new StatementError('Inconsistent row width in aligned query response.');
    }
    return {
        rows: rows.map(([aAt, ...aCells]) => ({
            at: nsToMs(aAt, 'exact'),
            values: aQuery.sources.map((_, i) => {
                const sSlice = aCells.slice(i * sStride, i * sStride + sStride);
                const [average, min, max, count] = sSlice;
                return average == null
                    ? undefined
                    : {
                          average: Number(average),
                          min: Number(min),
                          max: Number(max),
                          ...(count != null ? { count: Number(count) } : {}),
                          rawAverage: exactNumberText(average),
                          rawMin: exactNumberText(min),
                          rawMax: exactNumberText(max),
                      };
            }),
        })),
        ms: performance.now() - sStart,
    };
};

/** Each target source's average or maximum minus the baseline source, in shorter intervals so peaks are not averaged away. */
export const differenceSql = (aQuery: AlignQuery): string => {
    const sDiff = resolvedDiff(aQuery) ?? { base: 0, targets: [1], metric: 'avg' as const };
    const sSelect = sDiff.metric === 'max' ? 'max' : 'avg';
    const sNames = columnNames(aQuery.sources.map(({ name }) => name));
    const sOrder = [sDiff.base, ...sDiff.targets].map((aIdx) => aQuery.sources[aIdx]);
    const sCols = sDiff.targets.map((aTarget, i) => `${LETTERS[i + 1]}.V - A.V AS ${nameSql(`${sNames[aTarget]}_DIFF`)}`);
    const sJoin = sDiff.targets.length > 1 ? 'LEFT OUTER JOIN' : 'JOIN';
    const sFilter =
        sDiff.targets.length > 1 ? `\nWHERE ${sDiff.targets.map((_, i) => `${LETTERS[i + 1]}.V IS NOT NULL`).join(' OR ')}` : '';
    return `SELECT A.T AS TIME,\n    ${sCols.join(',\n    ')}\n${joined(
        sOrder.map((aSource) => binsSql(aSource, aQuery, sSelect)),
        sJoin,
    )}${sFilter}\nORDER BY A.T`;
};

export type FineDifference = readonly [number, number, string?];

/** Reads per-target fine differences (`target - base`) in one query, omitting intervals where a target has no value. */
export const readDifferences = async (aQuery: AlignQuery, aSignal?: AbortSignal): Promise<FineDifference[][]> => {
    const sDiff = resolvedDiff(aQuery);
    if (!sDiff) return [];
    const { rows } = await queryStudio(differenceSql(aQuery), aSignal);
    const sSeries: FineDifference[][] = sDiff.targets.map(() => []);
    for (const [aAt, ...aCells] of rows) {
        const sAt = nsToMs(aAt, 'exact');
        sDiff.targets.forEach((_, i) => {
            const sVal = aCells[i];
            if (sVal != null) sSeries[i].push([sAt, Number(sVal), exactNumberText(sVal)]);
        });
    }
    return sSeries;
};

// ---------- drilldown raw rows for one bucket ----------

export const DRILL_LIMIT = 200;

export const bucketRowsSql = (aSql: SourceSql, aBucket: CatalogRange, aLimit = DRILL_LIMIT): string =>
    `SELECT ${aSql.t} AS TIME, ${aSql.v} AS VALUE FROM ${aSql.from} WHERE ${halfOpen(aSql, aBucket)} ORDER BY ${aSql.t} LIMIT ${aLimit + 1}`;

export interface BucketRawRow {
    at: number;
    timeNs: string;
    value: number;
    raw: string;
}
export interface BucketRowsResult {
    rows: BucketRawRow[];
    truncated: boolean;
    sql: string;
    ms: number;
}

export const readBucketRows = async (aSql: SourceSql, aBucket: CatalogRange, aLimit = DRILL_LIMIT, aSignal?: AbortSignal): Promise<BucketRowsResult> => {
    const sSql = bucketRowsSql(aSql, aBucket, aLimit);
    const sStart = performance.now();
    const { rows } = await queryStudio(sSql, aSignal);
    const truncated = rows.length > aLimit;
    return {
        rows: rows.slice(0, aLimit).map(([aTime, aVal]) => ({
            at: nsToMs(aTime, 'exact'),
            timeNs: String(aTime ?? ''),
            value: Number(aVal),
            raw: exactNumberText(aVal) ?? String(aVal ?? ''),
        })),
        truncated,
        sql: sSql,
        ms: performance.now() - sStart,
    };
};

// ---------- tags & time tables to choose from ----------

/** A tag table ordered by time, with as much of its columns as finding its tags takes. */
export interface TagTable {
    table: CatalogTable;
    schema: CatalogSchema;
}

/** A readable non-TAG table that has at least one time column and one numeric column. */
export interface TimeTable {
    table: CatalogTable;
    times: readonly string[];
    values: readonly string[];
}

/** The tag tables this account reads. Their columns come in one answer, however many they are. */
export const listTagTables = async (): Promise<TagTable[]> => {
    const { TAGNAME, BASETIME, METACOLUMN } = E_COLUMN_FLAG;
    const [sTables, sResult] = await Promise.all([
        listTables(),
        queryStudio(`SELECT DATABASE_ID, TABLE_ID, NAME, TYPE, FLAG FROM M$SYS_COLUMNS WHERE BITAND(FLAG, ${TAGNAME + BASETIME + METACOLUMN}) > 0`),
    ]);
    const sSchemas = new Map<string, CatalogSchema>();
    for (const [aDatabaseId, aTableId, aName, aType, aFlag] of sResult.rows) {
        const sKey = `${aDatabaseId}:${aTableId}`;
        const sSchema = sSchemas.get(sKey) ?? { columns: [], indexes: [], listed: [] };
        sSchemas.set(sKey, sSchema);
        const sFlag = Number(aFlag);
        if (sFlag & TAGNAME) sSchema.tag = String(aName);
        else if (sFlag & BASETIME) sSchema.axis = { column: String(aName), kind: getColumnType(Number(aType)) === 'datetime' ? 'time' : 'distance' };
        else if (/^units?$/i.test(String(aName))) sSchema.unit = String(aName);
    }
    return sTables.flatMap((table) => {
        const schema = sSchemas.get(`${table.databaseId}:${table.id}`);
        return table.kind === 'TAG' && table.readable && schema?.tag && schema.axis?.kind === 'time' ? [{ table, schema }] : [];
    });
};

/** Readable non-TAG tables (LOG, TRANSACTION, VIEW, VOLATILE, LOOKUP, FIXED) with a time column and numeric columns. */
export const listTimeTables = async (): Promise<TimeTable[]> => {
    const [sTables, sResult] = await Promise.all([
        listTables(),
        queryStudio(`SELECT DATABASE_ID, TABLE_ID, NAME, TYPE, FLAG FROM M$SYS_COLUMNS WHERE NAME <> '_RID'`),
    ]);
    const sByTable = new Map<string, { times: string[]; values: string[] }>();
    for (const [aDatabaseId, aTableId, aName, aType, aFlag] of sResult.rows) {
        const sKey = `${aDatabaseId}:${aTableId}`;
        const sEntry = sByTable.get(sKey) ?? { times: [], values: [] };
        sByTable.set(sKey, sEntry);
        const sName = String(aName);
        const sType = getColumnType(Number(aType));
        const sFlag = Number(aFlag);
        if (sType === 'datetime') sEntry.times.push(sName);
        else if (isNumericType(sType) && !(sFlag & E_COLUMN_FLAG.METACOLUMN)) sEntry.values.push(sName);
    }
    return sTables.flatMap((table) => {
        if (!STUDIO_TABLE_KINDS.has(table.kind) || !table.readable) return [];
        const sCols = sByTable.get(`${table.databaseId}:${table.id}`);
        if (!sCols || !sCols.values.length) return [];
        const times =
            table.kind === 'LOG'
                ? [LOG_AXIS.column, ...sCols.times.filter((aName) => aName !== LOG_AXIS.column)]
                : [...sCols.times];
        return times.length ? [{ table, times, values: sCols.values }] : [];
    });
};

export const countTableTags = ({ table }: TagTable) => countTags(table);

/** The first tags whose name has the text in it, in name order; every tag's when there is none. */
export const findTags = async ({ table, schema }: TagTable, aText: string, aLimit: number): Promise<CatalogTag[]> => {
    const sTag = nameSql(schema.tag!);
    const sMeta = pathOf({ ...table, name: `_${table.name}_META` });
    const sNames = (
        await queryStudio(`SELECT ${sTag} FROM ${sMeta}${aText ? ` WHERE ${sTag} LIKE ${sqlContains(aText)}` : ''} ORDER BY ${sTag} LIMIT ${aLimit}`)
    ).rows.map(([aName]) => String(aName));
    return sNames.length ? listTags(table, schema, '', sNames) : [];
};
