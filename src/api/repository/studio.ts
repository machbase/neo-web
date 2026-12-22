import { nameSql } from '@/components/screens/import/newTable';
import { detectTimeFormat, parseTime, zoneOffset } from '@/components/screens/import/importTime';
import { isNumericType } from '@/utils/isNumericType';
import type { StageFileRef } from '@/recoil/stages';
import { sqlContains, sqlString } from '@/utils/queryText';
import { getColumnType } from '@/utils/dashboardUtil';
import { E_COLUMN_FLAG } from '@/components/side/DBExplorer/utils';
import {
    axisValue,
    countTags,
    isSameCatalogTable,
    listCatalogTables,
    listTags,
    pathOf,
    readSchema,
    valueColumns,
    type CatalogRange,
    type CatalogSchema,
    type CatalogTable,
    type CatalogTag,
} from './catalog';
import { isInstant, isLocalTime, isTextFile, readStageHead, stageSource, ZONE, type StageColumn } from './stages';
import { readData, readRows, StatementError } from './sysTable';

// What the analysis studio (#1610) reads: a tag of a table and a file of a stage as the same thing, a time and a value.
// Each is cut into the same intervals by itself, and the intervals are joined, all by the server.

export interface StudioTagRef {
    database: string;
    user: string;
    table: string;
    tag: string;
}
/** `value` and `time` are columns; absent, the first that will do. */
export type StudioSource = (StageFileRef | StudioTagRef) & { value?: string; time?: string };
export type StudioFile = StageFileRef & { value?: string; time?: string };
export const isFileSource = (aSource: StageFileRef | StudioTagRef): aSource is StageFileRef => 'path' in aSource;
/** The same tag or file, whichever of its columns is looked at. */
export const sourceKey = (aSource: StageFileRef | StudioTagRef) =>
    JSON.stringify(isFileSource(aSource) ? [aSource.stage, aSource.path] : [aSource.database, aSource.user, aSource.table, aSource.tag]);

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
    'no-time': 'This file has no time column to compare by.',
    'time-missing': 'This file has no such time column.',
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

// ---------- a tag ----------

let sListing: Promise<CatalogTable[]> | undefined;
/** Several sources are looked up at once: they share one list. */
const listTables = () => (sListing ??= listCatalogTables().finally(() => (sListing = undefined)));

const describeTag = async (aSource: StudioTagRef & { value?: string }): Promise<SourceInfo> => {
    const sTable = (await listTables()).find((aTable) => isSameCatalogTable(aTable, { ...aSource, name: aSource.table }));
    if (!sTable) return fail('table-missing');
    if (!sTable.readable) return fail('denied');
    const sSchema = await readSchema(sTable);
    const { tag, axis } = sSchema;
    if (!tag || axis?.kind !== 'time') return fail('not-by-time');
    const sValues = valueColumns(sSchema).map(({ name }) => name);
    if (!sValues.length) return fail('no-number');
    const value = aSource.value ?? sValues[0];
    if (!sValues.includes(value)) return fail('number-missing', value);
    const [sTag] = await listTags(sTable, sSchema, '', [aSource.tag]);
    if (!sTag) return fail('tag-missing');
    const sql = { from: pathOf(sTable), where: `${nameSql(tag)} = ${sqlString(aSource.tag)}`, t: nameSql(axis.column), v: nameSql(value) };
    const sInfo = { values: sValues, times: [axis.column], value, time: axis.column, unit: sTag.unit, rows: sTag.rows, sql };
    if (sTag.rows !== undefined) return { ...sInfo, range: sTag.rows ? sTag.range : undefined };
    // a mounted database, or a very long name: the server keeps no statistics of it
    const [aFrom, aTo] = (await readRows(`SELECT MIN(${sql.t}), MAX(${sql.t}) FROM ${sql.from} WHERE ${sql.where}`))[0] ?? [];
    return { ...sInfo, range: aFrom == null ? undefined : [Math.floor(aFrom / 1e6), Math.ceil(aTo / 1e6)] };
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
const fileSource = (aFile: StageFileRef) => (isTextFile(aFile) ? stageSource(aFile).replace(/\)$/, `, 'null_values=""')`) : stageSource(aFile));
const UNIT_NS = { s: 1_000_000_000, ms: 1_000_000, us: 1000, ns: 1 } as const;
const HEAD_ROWS = 50;

const timeColumns = async (aFile: StageFileRef, aColumns: readonly StageColumn[], aRows: readonly unknown[][]): Promise<TimeColumn[]> => {
    const sample = (aFrom: readonly unknown[][], aIndex: number) =>
        aFrom
            .map((aRow) => aRow[aIndex])
            .filter((aCell) => aCell != null && aCell !== '')
            .map(String);
    // the server takes a text file's times without a zone for UTC, and does not tell: the text itself does
    let sTexts: readonly unknown[][] | undefined;
    if (isTextFile(aFile) && aColumns.some(isInstant)) {
        const sHead = await readStageHead(aFile, HEAD_ROWS, 'all_varchar=true');
        if (!sHead.ok) throw new StatementError(sHead.reason);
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

const describeFile = async (aFile: StudioFile, aZone: string): Promise<SourceInfo> => {
    const from = fileSource(aFile);
    const { columns: sNames = [], types = [], rows = [] } = await readData(`SELECT * FROM ${from} LIMIT ${HEAD_ROWS}`);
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
    const [aCount, aFirst, aLast] = (await readRows(`SELECT COUNT(*), MIN(${sTime.sql}), MAX(${sTime.sql}) FROM ${from} WHERE ${v} IS NOT NULL`))[0] ?? [];
    let range: CatalogRange | undefined;
    let t = sTime.sql;
    if (aFirst != null && aLast != null) {
        if (sTime.isClock) {
            // as if the clock were UTC's
            const [sFrom, sTo] = [aFirst, aLast].map((aText) => Number(parseTime(String(aText), 'iso', 'UTC')) / 1e6);
            t = clockSql(sTime.sql, aZone, [sFrom, sTo]);
            range = [Math.floor(sFrom - clockOffset(aZone, sFrom)), Math.ceil(sTo - clockOffset(aZone, sTo))];
        } else range = [Math.floor(aFirst / 1e6), Math.ceil(aLast / 1e6)];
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
export const describeSource = (aSource: StudioSource, aZone: string): Promise<SourceInfo> =>
    isFileSource(aSource) ? describeFile(aSource, aZone) : describeTag(aSource);

// ---------- one source over a period ----------

const between = ({ where, t, v }: SourceSql, [aFrom, aTo]: CatalogRange) =>
    [where, `${t} BETWEEN ${axisValue('time', aFrom)} AND ${axisValue('time', aTo)}`, `${v} IS NOT NULL`].filter(Boolean).join(' AND ');

export interface StudioStats {
    count: number;
    average?: number;
    min?: number;
    max?: number;
    /** The first and last value's time, in ms. */
    first?: number;
    last?: number;
}
/** Of the values themselves, not of their averages. */
export const readSourceStats = async (aSql: SourceSql, aRange: CatalogRange): Promise<StudioStats> => {
    const { from, t, v } = aSql;
    const [aCount, aAverage, aMin, aMax, aFirst, aLast] =
        (await readRows(`SELECT COUNT(*), AVG(${v}), MIN(${v}), MAX(${v}), MIN(${t}), MAX(${t}) FROM ${from} WHERE ${between(aSql, aRange)}`))[0] ?? [];
    return {
        count: Number(aCount ?? 0),
        average: number(aAverage),
        min: number(aMin),
        max: number(aMax),
        first: aFirst == null ? undefined : aFirst / 1e6,
        last: aLast == null ? undefined : aLast / 1e6,
    };
};

// ---------- several, at the same times ----------

export interface AlignQuery {
    /** `range` is the part of the period whose intervals the source fills; absent, all of it. */
    sources: readonly { name: string; sql: SourceSql; range?: CatalogRange }[];
    /** Up to its end, and not at it: an interval that starts there is the next period's. */
    range: CatalogRange;
    /** Ms. */
    step: number;
    /** A moment an interval starts at, in ms. */
    origin: number;
    /** The first one's intervals stay when another has nothing in them. */
    keepsBase: boolean;
}

const LETTERS = ['A', 'B', 'C', 'D'];

/** One source in intervals. An average alone, for the difference. */
const binsSql = (
    { sql, range: aOwn }: AlignQuery['sources'][number],
    { range, step, origin }: Pick<AlignQuery, 'range' | 'step' | 'origin'>,
    aIsAverageOnly = false,
) => {
    const sBin = step % 1000 ? `'msec', ${step}` : `'second', ${step / 1000}`;
    const { from, where, t, v } = sql;
    const [sFrom, sTo] = (aOwn ?? range).map((aAt) => axisValue('time', aAt));
    const sWhere = [where, `${t} >= ${sFrom}`, `${t} < ${sTo}`, `${v} IS NOT NULL`].filter(Boolean).join(' AND ');
    return (
        `SELECT DATE_BIN(${sBin}, ${t}, ${origin ? `${origin}000000` : 0}) AS T, AVG(${v}) AS V${aIsAverageOnly ? '' : `, MIN(${v}) AS LO, MAX(${v}) AS HI`}\n` +
        `    FROM ${from}\n    WHERE ${sWhere}\n    GROUP BY T`
    );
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
            const sAll = ['', '_MIN', '_MAX'].map((aEnd) => `${sName}${aEnd}`.toUpperCase());
            if (sAll.some((aText) => sTaken.has(aText))) continue;
            sAll.forEach((aText) => sTaken.add(aText));
            return sName;
        }
    });
};

/** Every source's average, minimum and maximum in the same intervals, and how far the first two are apart. */
export const alignedSql = (aQuery: AlignQuery): string => {
    const sNames = columnNames(aQuery.sources.map(({ name }) => name));
    const sColumns = sNames.map((aName, i) => {
        const sLetter = LETTERS[i];
        return `${sLetter}.V AS ${nameSql(aName)}, ${sLetter}.LO AS ${nameSql(`${aName}_MIN`)}, ${sLetter}.HI AS ${nameSql(`${aName}_MAX`)}`;
    });
    if (sNames.length > 1) sColumns.push('A.V - B.V AS DIFFERENCE');
    return (
        `SELECT A.T AS TIME,\n    ${sColumns.join(',\n    ')}\n` +
        `${joined(
            aQuery.sources.map((aSource) => binsSql(aSource, aQuery)),
            aQuery.keepsBase ? 'LEFT OUTER JOIN' : 'JOIN',
        )}\nORDER BY A.T`
    );
};

export interface AlignedValue {
    average: number;
    min: number;
    max: number;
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
export const readAligned = async (aQuery: AlignQuery): Promise<Aligned> => {
    const sStart = performance.now();
    const { rows = [] } = await readData(alignedSql(aQuery));
    return {
        rows: rows.map(([aAt, ...aCells]) => ({
            at: aAt / 1e6,
            values: aQuery.sources.map((_, i) => {
                const [average, min, max] = aCells.slice(i * 3, i * 3 + 3);
                return average == null ? undefined : { average: Number(average), min: Number(min), max: Number(max) };
            }),
        })),
        ms: performance.now() - sStart,
    };
};

/** The first two sources' averages apart, in intervals of their own: shorter than the chart's, so its largest is not averaged away. */
export const differenceSql = (aQuery: AlignQuery): string =>
    `SELECT A.T AS TIME, A.V - B.V AS DIFFERENCE\n${joined(
        aQuery.sources.slice(0, 2).map((aSource) => binsSql(aSource, aQuery, true)),
        'JOIN',
    )}\nORDER BY A.T`;
export const readDifference = async (aQuery: AlignQuery): Promise<[number, number][]> =>
    (await readRows(differenceSql(aQuery))).map(([aAt, aValue]) => [aAt / 1e6, Number(aValue)]);

// ---------- tags to choose from ----------

/** A tag table ordered by time, with as much of its columns as finding its tags takes. */
export interface TagTable {
    table: CatalogTable;
    schema: CatalogSchema;
}

/** The tag tables this account reads. Their columns come in one answer, however many they are. */
export const listTagTables = async (): Promise<TagTable[]> => {
    const { TAGNAME, BASETIME, METACOLUMN } = E_COLUMN_FLAG;
    const [sTables, sRows] = await Promise.all([
        listTables(),
        readRows(`SELECT DATABASE_ID, TABLE_ID, NAME, TYPE, FLAG FROM M$SYS_COLUMNS WHERE BITAND(FLAG, ${TAGNAME + BASETIME + METACOLUMN}) > 0`),
    ]);
    const sSchemas = new Map<string, CatalogSchema>();
    for (const [aDatabaseId, aTableId, aName, aType, aFlag] of sRows) {
        const sKey = `${aDatabaseId}:${aTableId}`;
        const sSchema = sSchemas.get(sKey) ?? { columns: [], indexes: [], listed: [] };
        sSchemas.set(sKey, sSchema);
        if (aFlag & TAGNAME) sSchema.tag = aName;
        else if (aFlag & BASETIME) sSchema.axis = { column: aName, kind: getColumnType(Number(aType)) === 'datetime' ? 'time' : 'distance' };
        else if (/^units?$/i.test(aName)) sSchema.unit = aName;
    }
    return sTables.flatMap((table) => {
        const schema = sSchemas.get(`${table.databaseId}:${table.id}`);
        return table.kind === 'TAG' && table.readable && schema?.tag && schema.axis?.kind === 'time' ? [{ table, schema }] : [];
    });
};

export const countTableTags = ({ table }: TagTable) => countTags(table);

/** The first tags whose name has the text in it, in name order; every tag's when there is none. */
export const findTags = async ({ table, schema }: TagTable, aText: string, aLimit: number): Promise<CatalogTag[]> => {
    const sTag = nameSql(schema.tag!);
    const sMeta = pathOf({ ...table, name: `_${table.name}_META` });
    const sNames = (
        await readRows(`SELECT ${sTag} FROM ${sMeta}${aText ? ` WHERE ${sTag} LIKE ${sqlContains(aText)}` : ''} ORDER BY ${sTag} LIMIT ${aLimit}`)
    ).map(([aName]) => String(aName));
    return sNames.length ? listTags(table, schema, '', sNames) : [];
};
