import { getColumnIndexInfo, getTableInfo, getTableList } from './api';
import { fetchQuery, fetchTqlWithoutConsole } from './database';
import { clocksOf, isLocalTime, isTextFile, stageSource, type FileRef, type StageColumn } from './stages';
import { NoAnswerError, StatementError } from './sysTable';
import {
    buildRetentionQuery,
    CheckIndexFlag,
    CheckTableFlag,
    DATA_NUMBER_TYPE,
    describeTablePrivilege,
    E_COLUMN_FLAG,
    E_TABLE_INFO,
    filterVisibleTableRows,
    GettColumnFlag,
    hasTablePermission,
    parseTablePrivilege,
    TABLE_PERMISSION,
} from '@/components/side/DBExplorer/utils';
import { getUserName, isCurUserEqualAdmin } from '@/utils';
import { getColumnType } from '@/utils/dashboardUtil';
import { isMountedTableName, isStatViewReadable, qualifyThreePart } from '@/utils/qualifiedTableName';
import { sqlContains, sqlString } from '@/utils/queryText';
import { nameSql } from '@/components/screens/import/newTable';
import { buildDateBinTimeExpression, buildRollupAwareAggregationSql, createRollupAggregationMetric } from '@/utils/rollupQueryBuilder';
import { tagStatAxisColumns } from '@/utils/tagStatColumns';

// What the data explorer (#1610) reads. Every statement over a table's rows is limited to the picked tags and the
// shown range, one tag at a time: the engine reads one tag's range in order, and nothing outside it (EXPLAIN FULL on
// 8.7.3: 172,800 rows in the range, 172,801 fetched, 46 ms for 1,921 bins).

export type CatalogTableKind = 'TAG' | 'LOG' | 'TRANSACTION' | 'LOOKUP' | 'VOLATILE' | 'FIXED' | 'KV' | 'VIEW';

export interface CatalogTable {
    database: string;
    databaseId: string;
    user: string;
    name: string;
    id: string;
    kind: CatalogTableKind;
    /** This account may read its rows. */
    readable: boolean;
    /** This account may insert rows. */
    writable?: boolean;
}

export interface CatalogColumn {
    name: string;
    /** As it is written in DDL: VARCHAR(80), DOUBLE. */
    type: string;
    flag: number;
    /** What the column is for; empty for an ordinary one. */
    role: string;
    numeric: boolean;
    meta: boolean;
}

/** What a table's rows are ordered by, when they are: a time, or a distance (a tag table's own unit). */
export interface CatalogAxis {
    column: string;
    kind: 'time' | 'distance';
}

export interface CatalogIndex {
    name: string;
    kind: string;
    columns: string[];
}

export interface CatalogSchema {
    columns: CatalogColumn[];
    indexes: CatalogIndex[];
    axis?: CatalogAxis;
    /** The tag name's column (a tag table's only). */
    tag?: string;
    /** A metadata column holding each tag's unit. */
    unit?: string;
    /** The columns as the server lists them: name, type number, length, id, flag. Dashboards keep these. */
    listed: unknown[][];
}

/** From and to, both included: epoch ms on a time axis, the column's own numbers on a distance axis. */
export type CatalogRange = readonly [number, number];

export interface CatalogExtent {
    rows: number;
    range?: CatalogRange;
}

export interface CatalogTag {
    name: string;
    /** Absent when the server keeps no statistics for it (a mounted database, a very long name). */
    rows?: number;
    range?: CatalogRange;
    unit?: string;
}

/** One interval of a series: where it starts, its count and values, and the first and last row in it. */
export interface CatalogBin {
    at: number;
    count: number;
    average: number;
    min: number;
    max: number;
    first: number;
    last: number;
}

export interface CatalogRows {
    columns: string[];
    types: string[];
    rows: unknown[][];
    ms: number;
}

const ask = async (aSql: string): Promise<{ columns: string[]; types: string[]; rows: any[][] }> => {
    const { svrState, svrData, svrReason, svrUnanswered } = await fetchQuery(aSql);
    if (!svrState) throw new (svrUnanswered ? NoAnswerError : StatementError)(typeof svrReason === 'string' ? svrReason : undefined);
    return { columns: svrData?.columns ?? [], types: svrData?.types ?? [], rows: svrData?.rows ?? [] };
};
const answered = (aResponse: any): any[][] => {
    if (!aResponse?.success) throw new StatementError(aResponse?.data?.reason ?? aResponse?.reason);
    return aResponse.data?.rows ?? [];
};

const pathSql = (...aNames: string[]) => aNames.map(nameSql).join('.');
export const pathOf = (aTable: CatalogTable) => pathSql(aTable.database, aTable.user, aTable.name);
/** The table's own `_X_META`, `V$X_STAT`: beside it, under a name made from its name. */
const beside = (aTable: CatalogTable, aName: string) => pathSql(aTable.database, aTable.user, aName);
const fullName = (aTable: CatalogTable) => qualifyThreePart(aTable.database, aTable.user, aTable.name);

export const isSameCatalogTable = (a: Pick<CatalogTable, 'database' | 'user' | 'name'>, b: Pick<CatalogTable, 'database' | 'user' | 'name'>) =>
    a.database === b.database && a.user === b.user && a.name === b.name;

// ---------- the catalog ----------

export const listCatalogTables = async (): Promise<CatalogTable[]> => {
    const sResponse: any = await getTableList();
    const sMe = String(getUserName() ?? '').toUpperCase();
    const sAdmin = isCurUserEqualAdmin();
    return filterVisibleTableRows(answered(sResponse))
        .filter((aRow) => Number(aRow[E_TABLE_INFO.TB_FLAG]) === 0)
        .map((aRow) => {
            const user = String(aRow[E_TABLE_INFO.USER_NM]);
            const sOwnerOrAdmin = sAdmin || user.toUpperCase() === sMe;
            const sPrivilege = parseTablePrivilege(aRow[E_TABLE_INFO.PRIV]);
            return {
                database: String(aRow[E_TABLE_INFO.DB_NM]),
                databaseId: String(aRow[E_TABLE_INFO.DB_ID]),
                user,
                name: String(aRow[E_TABLE_INFO.TB_NM]),
                id: String(aRow[E_TABLE_INFO.TB_ID]),
                kind: CheckTableFlag(Number(aRow[E_TABLE_INFO.TB_TYPE])) as CatalogTableKind,
                readable: sOwnerOrAdmin || hasTablePermission(sPrivilege, TABLE_PERMISSION.SELECT),
                writable: sOwnerOrAdmin || hasTablePermission(sPrivilege, TABLE_PERMISSION.INSERT),
            };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
};

/** VARCHAR(80), VECTOR(8), DOUBLE[8], DECIMAL(10, 2); the other types' length is their own size in bytes. */
const typeText = (aType: string, aLength: number, aDecimal?: { precision: number; scale: number }) => {
    if (aType === 'DECIMAL' && aDecimal) return `DECIMAL(${aDecimal.precision}, ${aDecimal.scale})`;
    if (aType.endsWith('[]')) return `${aType.slice(0, -1)}${aLength}]`;
    return /^(VARCHAR|BINARY|VECTOR)$/.test(aType) && aLength > 0 ? `${aType}(${aLength})` : aType;
};

/** Columns whose name has the text in it, as `table id` → names: the side panel's search. */
export const findCatalogColumns = async (aText: string): Promise<Set<string>> => {
    const { rows } = await ask(`SELECT DISTINCT DATABASE_ID, TABLE_ID FROM M$SYS_COLUMNS WHERE NAME LIKE ${sqlContains(aText)} AND NAME <> '_RID'`);
    return new Set(rows.map(([aDatabaseId, aTableId]) => `${aDatabaseId}:${aTableId}`));
};

const axisOf = (aName: string, aIsTime: boolean): CatalogAxis => ({ column: aName, kind: aIsTime ? 'time' : 'distance' });

/** Every tag table's base column at once, as `database id:table id`: a list of tables reads its last values with it. */
export const readBaseAxes = async (): Promise<Map<string, CatalogAxis>> => {
    const { rows } = await ask(`SELECT DATABASE_ID, TABLE_ID, NAME, TYPE FROM M$SYS_COLUMNS WHERE BITAND(FLAG, ${E_COLUMN_FLAG.BASETIME}) > 0`);
    return new Map(
        rows.map(([aDatabaseId, aTableId, aName, aType]) => [`${aDatabaseId}:${aTableId}`, axisOf(aName, getColumnType(Number(aType)) === 'datetime')]),
    );
};
export const LOG_AXIS: CatalogAxis = { column: '_ARRIVAL_TIME', kind: 'time' };

export const readSchema = async (aTable: CatalogTable): Promise<CatalogSchema> => {
    const [sColumnRows, sIndexRows] = await Promise.all([
        getTableInfo(aTable.databaseId, aTable.id).then(answered),
        getColumnIndexInfo(aTable.databaseId, aTable.id).then(answered),
    ]);
    const sDecimals = new Map<string, { precision: number; scale: number }>();
    if (sColumnRows.some(([, aType]) => getColumnType(Number(aType)) === 'decimal')) {
        const { rows } = await ask(`SELECT NAME, PRECISION, SCALE FROM M$SYS_COLUMNS WHERE TABLE_ID = ${aTable.id} AND DATABASE_ID = ${aTable.databaseId}`);
        for (const [sName, sPrecision, sScale] of rows) {
            const precision = Number(sPrecision);
            const scale = Number(sScale);
            if (Number.isInteger(precision) && precision > 0 && sScale != null && sScale !== '' && Number.isInteger(scale) && scale >= 0 && scale <= precision)
                sDecimals.set(sName, { precision, scale });
        }
    }
    const columns = sColumnRows
        .filter(([aName]) => aName !== '_RID')
        .map(([aName, aType, aLength, , aFlag]): CatalogColumn => {
            const sType = getColumnType(Number(aType));
            if (sType === 'decimal' && !sDecimals.has(aName)) throw new StatementError(`Missing DECIMAL precision or scale for ${aName}.`);
            return {
                name: aName,
                type: typeText(sType.toUpperCase(), Number(aLength), sDecimals.get(aName)),
                flag: Number(aFlag),
                role: GettColumnFlag(Number(aFlag), Number(aType)),
                numeric: DATA_NUMBER_TYPE.includes(sType),
                meta: (Number(aFlag) & E_COLUMN_FLAG.METACOLUMN) > 0,
            };
        });
    const sIndexes = new Map<string, CatalogIndex>();
    for (const [aColumn, aName, aType] of sIndexRows) {
        const sIndex: CatalogIndex = sIndexes.get(aName) ?? { name: aName, kind: CheckIndexFlag(aType, KIND_TYPES[aTable.kind]), columns: [] };
        sIndex.columns.push(aColumn);
        sIndexes.set(aName, sIndex);
    }
    const sBase = columns.find(({ flag }) => aTable.kind === 'TAG' && (flag & E_COLUMN_FLAG.BASETIME) > 0);
    return {
        columns,
        listed: sColumnRows,
        indexes: [...sIndexes.values()],
        axis: sBase ? axisOf(sBase.name, sBase.type === 'DATETIME') : aTable.kind === 'LOG' ? LOG_AXIS : undefined,
        tag: aTable.kind === 'TAG' ? columns.find(({ flag }) => (flag & E_COLUMN_FLAG.TAGNAME) > 0)?.name : undefined,
        unit: columns.find(({ meta, name }) => meta && /^units?$/i.test(name))?.name,
    };
};
const KIND_TYPES: Partial<Record<CatalogTableKind, number>> = { TRANSACTION: 8 };

/** The columns worth charting: numbers that are neither the axis nor a tag's metadata; the summarized one first. */
export const valueColumns = ({ columns, axis }: CatalogSchema): CatalogColumn[] =>
    columns
        .filter(({ numeric, meta, name }) => numeric && !meta && name !== axis?.column)
        .sort((a, b) => Number((b.flag & E_COLUMN_FLAG.SUMMARIZED) > 0) - Number((a.flag & E_COLUMN_FLAG.SUMMARIZED) > 0));

// ---------- where a table's rows are ----------

/** An axis value from the server: nanoseconds become ms, rounded outwards so the range keeps its first and last row. */
const fromServer = (aAxis: CatalogAxis['kind'], aValue: unknown, aRound: (aNumber: number) => number = Number) =>
    aAxis === 'time' ? aRound(Number(aValue) / 1e6) : Number(aValue);
const toRange = (aAxis: CatalogAxis['kind'], aFrom: unknown, aTo: unknown): CatalogRange | undefined =>
    aFrom == null || aTo == null ? undefined : [fromServer(aAxis, aFrom, Math.floor), fromServer(aAxis, aTo, Math.ceil)];

/** An axis value as SQL. TO_DATE reads text in the server's own zone, so a time goes as a number. */
export const axisValue = (aAxis: CatalogAxis['kind'], aValue: number) =>
    aAxis === 'time' ? `FROM_TIMESTAMP(${BigInt(Math.round(aValue * 1000)) * 1000n})` : String(aValue);

/** How many rows, and from when to when. The engine keeps both, so nothing is scanned; a view has to run for it and is left out. */
export const readExtent = async (aTable: CatalogTable, aAxis?: CatalogAxis): Promise<CatalogExtent> => {
    const sColumn = aAxis && nameSql(aAxis.column);
    const sRow = (await ask(`SELECT COUNT(*)${sColumn ? `, MIN(${sColumn}), MAX(${sColumn})` : ''} FROM ${pathOf(aTable)}`)).rows[0] ?? [];
    return { rows: Number(sRow[0] ?? 0), range: aAxis && toRange(aAxis.kind, sRow[1], sRow[2]) };
};

export const TAG_LIST_LIMIT = 10_000;

/** What the server keeps about each tag. A mounted database has nothing kept; another one's tags are listed without it when it cannot be read. */
const readTagStats = async (aTable: CatalogTable, aColumns: string, aRest: string) => {
    const sView = `V$${aTable.name}_STAT`;
    if (isStatViewReadable(fullName(aTable))) return ask(`SELECT ${aColumns} FROM ${pathSql(aTable.user, sView)}${aRest}`);
    if (isMountedTableName(fullName(aTable))) return undefined;
    return ask(`SELECT ${aColumns} FROM ${beside(aTable, sView)}${aRest}`).catch(() => undefined);
};

/** The tags whose name has the text in it, in name order, up to TAG_LIST_LIMIT, with what the server keeps about each. */
export const listTags = async (aTable: CatalogTable, aSchema: CatalogSchema, aText = '', aNames?: readonly string[]): Promise<CatalogTag[]> => {
    if (!aSchema.tag || !aSchema.axis) return [];
    const sTag = nameSql(aSchema.tag);
    const sAxis = aSchema.axis.kind;
    const where = (aColumn: string) =>
        aNames ? ` WHERE ${aColumn} IN (${aNames.map(sqlString).join(', ')})` : aText ? ` WHERE ${aColumn} LIKE ${sqlContains(aText)}` : '';
    const sStat = tagStatAxisColumns(sAxis);
    // Two reads put together here: the statistics view leaves out very long names, and joining the two in one
    // statement brought the 8.7.3 server down.
    const [sNames, sStats] = await Promise.all([
        ask(
            `SELECT ${sTag}${aSchema.unit ? `, ${nameSql(aSchema.unit)}` : ''} FROM ${beside(aTable, `_${aTable.name}_META`)}${where(sTag)} ORDER BY ${sTag} LIMIT ${TAG_LIST_LIMIT}`,
        ),
        readTagStats(aTable, `NAME, ROW_COUNT, ${sStat.min}, ${sStat.max}`, `${where('NAME')} LIMIT ${TAG_LIST_LIMIT}`),
    ]);
    const sKnown = new Map((sStats?.rows ?? []).map((aRow) => [aRow[0], aRow]));
    return sNames.rows.map(([name, unit]) => {
        const sRow = sKnown.get(name);
        return { name, unit: unit || undefined, ...(sRow ? { rows: Number(sRow[1]), range: toRange(sAxis, sRow[2], sRow[3]) } : {}) };
    });
};

export const countTags = async (aTable: CatalogTable): Promise<number> =>
    Number((await ask(`SELECT COUNT(*) FROM ${beside(aTable, `_${aTable.name}_META`)}`)).rows[0]?.[0] ?? 0);

// ---------- rows and values ----------

export interface RowsQuery {
    table: CatalogTable;
    schema: CatalogSchema;
    columns: readonly string[];
    tags?: readonly string[];
    range?: CatalogRange;
}

const conditions = ({ schema, tags, range }: Pick<RowsQuery, 'schema' | 'tags' | 'range'>): string[] => [
    ...(schema.tag && tags?.length
        ? [tags.length > 1 ? `${nameSql(schema.tag)} IN (${tags.map(sqlString).join(', ')})` : `${nameSql(schema.tag)} = ${sqlString(tags[0])}`]
        : []),
    ...(schema.axis && range
        ? [`${nameSql(schema.axis.column)} BETWEEN ${axisValue(schema.axis.kind, range[0])} AND ${axisValue(schema.axis.kind, range[1])}`]
        : []),
];

/** The rows as one statement, for the SQL editor and the file. */
export const rowsSql = (aQuery: RowsQuery): string => {
    const sWhere = conditions(aQuery);
    return `SELECT ${aQuery.columns.map(nameSql).join(', ')}\nFROM ${pathOf(aQuery.table)}${sWhere.length ? `\nWHERE ${sWhere.join('\n  AND ')}` : ''}`;
};

/** The rows the grid shows as one statement: of a tagged table the newest of all the tags, one tag after another at the same time; of any other table in the order the statement gives them. */
export const newestRowsSql = (aQuery: RowsQuery, aLimit: number): string => {
    const { tag, axis } = aQuery.schema;
    const sOrder = tag && axis ? `\nORDER BY ${nameSql(axis.column)} DESC${aQuery.tags?.length === 1 ? '' : `, ${nameSql(tag)}`}` : '';
    return `${rowsSql(aQuery)}${sOrder}\nLIMIT ${aLimit};`;
};

/** The newest rows (the first ones, for a table with no order). Each tag is read backwards from its end, and stops at the limit. */
export const readLatestRows = async (aQuery: RowsQuery, aLimit: number): Promise<CatalogRows> => {
    const sStart = performance.now();
    const { table, schema, tags } = aQuery;
    const sHint = schema.tag ? `SELECT /*+ SCAN_BACKWARD(${nameSql(table.name)}) */ ` : 'SELECT ';
    const sResults = await Promise.all(
        (schema.tag && tags?.length ? tags.map((aTag) => [aTag]) : [undefined]).map((aTags) =>
            ask(`${rowsSql({ ...aQuery, tags: aTags }).replace(/^SELECT /, sHint)} LIMIT ${aLimit}`),
        ),
    );
    const sAt = schema.axis ? aQuery.columns.indexOf(schema.axis.column) : -1;
    const sRows = sResults.flatMap(({ rows }) => rows);
    return {
        columns: sResults[0].columns,
        types: sResults[0].types,
        rows: (sResults.length > 1 && sAt >= 0 ? sRows.sort((a, b) => b[sAt] - a[sAt]) : sRows).slice(0, aLimit),
        ms: performance.now() - sStart,
    };
};

export interface SeriesQuery {
    table: CatalogTable;
    schema: CatalogSchema & { tag: string; axis: CatalogAxis };
    tag: string;
    value: string;
    range: CatalogRange;
}

/** A tag's newest value; undefined when it has none. */
export const readLatestValue = async (aTable: CatalogTable, aSchema: CatalogSchema, aTag: string, aValue: string): Promise<unknown> =>
    (
        await ask(
            `SELECT /*+ SCAN_BACKWARD(${nameSql(aTable.name)}) */ ${nameSql(aValue)} FROM ${pathOf(aTable)} WHERE ${nameSql(aSchema.tag!)} = ${sqlString(aTag)} LIMIT 1`,
        )
    ).rows[0]?.[0];

/** A tag's last value in the range; undefined when it has none. */
export const readLastValue = async ({ table, schema, tag, value, range }: SeriesQuery): Promise<unknown> => {
    const v = nameSql(value);
    const sWhere = [...conditions({ schema, tags: [tag], range }), `${v} IS NOT NULL`].join(' AND ');
    return (await ask(`SELECT /*+ SCAN_BACKWARD(${nameSql(table.name)}) */ ${v} FROM ${pathOf(table)} WHERE ${sWhere} LIMIT 1`)).rows[0]?.[0];
};

/** Where a series' rows are, as SQL: a tag of a table, or a file. */
interface SeriesSource {
    from: string;
    where: readonly string[];
    axis: CatalogAxis['kind'];
    /** The axis and the value. */
    x: string;
    v: string;
}
const sourceOf = ({ table, schema, tag, value, range }: SeriesQuery): SeriesSource => ({
    from: pathOf(table),
    where: conditions({ schema, tags: [tag], range }),
    axis: schema.axis.kind,
    x: nameSql(schema.axis.column),
    v: nameSql(value),
});

/** An interval of the axis as SQL: `aStep` in ms, or in the distance's unit. */
const binOf = ({ axis, x }: SeriesSource, aStep: number) =>
    axis === 'distance'
        ? `FLOOR(${x} / ${aStep}) * ${aStep}`
        : aStep % 1000
          ? `DATE_BIN('msec', ${aStep}, ${x})`
          : buildDateBinTimeExpression(x, 'sec', aStep / 1000);

const binsOf = async (aSource: SeriesSource, aStep: number): Promise<CatalogBin[]> => {
    const { from, where, axis, x, v } = aSource;
    const { rows } = await ask(
        `SELECT ${binOf(aSource, aStep)} AS BIN_AT, COUNT(${v}), SUM(${v}), MIN(${v}), MAX(${v}), MIN(${x}), MAX(${x}) FROM ${from} WHERE ${where.join(' AND ')} GROUP BY BIN_AT ORDER BY BIN_AT`,
    );
    const at = (aCell: unknown) => fromServer(axis, aCell);
    return rows
        .filter(([, aCount]) => Number(aCount) > 0)
        .map(([aBin, aCount, aSum, min, max, aFirst, aLast]) => ({
            at: at(aBin),
            count: aCount,
            average: aSum / aCount,
            min,
            max,
            first: at(aFirst),
            last: at(aLast),
        }));
};
const pointsOf = async ({ from, where, axis, x, v }: SeriesSource, aLimit: number): Promise<[number, number][]> =>
    (await ask(`SELECT ${x}, ${v} FROM ${from} WHERE ${where.join(' AND ')} ORDER BY ${x} LIMIT ${aLimit}`)).rows.map(([aAt, aValue]) => [
        fromServer(axis, aAt),
        aValue,
    ]);

/** One tag's range in intervals; an interval with no value is not there. */
export const readBins = (aQuery: SeriesQuery, aStep: number) => binsOf(sourceOf(aQuery), aStep);

/** The same, from the table's rollup where it is ready and from its rows after that. A rollup does not keep the first and last row. */
export const readRollupBins = async ({ table, schema, tag, value, range }: SeriesQuery, aStep: number): Promise<CatalogBin[]> => {
    const v = nameSql(value);
    const metric = (aggregator: string, outputAlias: string) => createRollupAggregationMetric({ aggregator, outputAlias, valueExpression: v });
    const { rows } = await ask(
        buildRollupAwareAggregationSql({
            sourceMode: 'split',
            tableName: qualifyThreePart(table.database, table.user, table.name),
            timeColumn: nameSql(schema.axis.column),
            timeRange: { start: axisValue('time', range[0]), end: axisValue('time', range[1]) },
            baseConditions: conditions({ schema, tags: [tag] }),
            intervalType: aStep % 60_000 ? 'sec' : 'min',
            intervalValue: aStep % 60_000 ? aStep / 1000 : aStep / 60_000,
            metrics: [metric('count', 'N'), metric('avg', 'A'), metric('min', 'LO'), metric('max', 'HI')],
        }),
    );
    return rows
        .filter(([, aCount]) => Number(aCount) > 0)
        .map(([at, count, average, min, max]) => ({ at: Number(at), count, average, min, max, first: Number(at), last: Number(at) + aStep }));
};

/** One tag's rows in the range as [axis, value], in order. */
export const readPoints = (aQuery: SeriesQuery, aLimit: number) => pointsOf(sourceOf(aQuery), aLimit);

export interface CatalogStats {
    count: number;
    average?: number;
    min?: number;
    max?: number;
    deviation?: number;
}

export const readStats = async ({ table, schema, tag, value, range }: SeriesQuery): Promise<CatalogStats> => {
    const v = nameSql(value);
    const [aCount, aAverage, aMin, aMax, aDeviation] =
        (
            await ask(
                `SELECT COUNT(${v}), AVG(${v}), MIN(${v}), MAX(${v}), STDDEV(${v}) FROM ${pathOf(table)} WHERE ${conditions({ schema, tags: [tag], range }).join(' AND ')}`,
            )
        ).rows[0] ?? [];
    return { count: Number(aCount ?? 0), average: aAverage ?? undefined, min: aMin ?? undefined, max: aMax ?? undefined, deviation: aDeviation ?? undefined };
};

/** How many of the range's values fall in each of `aBars` equal parts from its minimum to its maximum. */
export const readHistogram = async ({ table, schema, tag, value, range }: SeriesQuery, aMin: number, aMax: number, aBars: number): Promise<number[]> => {
    const sCounts = new Array<number>(aBars).fill(0);
    const v = nameSql(value);
    const { rows } = await ask(
        `SELECT FLOOR((${v} - (${aMin})) / ${(aMax - aMin) / aBars}) AS BAR, COUNT(*) FROM ${pathOf(table)} WHERE ${conditions({ schema, tags: [tag], range }).join(' AND ')} AND ${v} IS NOT NULL GROUP BY BAR`,
    );
    // the maximum itself falls one past the last bar
    for (const [aBar, aCount] of rows) sCounts[Math.max(0, Math.min(aBars - 1, Number(aBar)))] += Number(aCount);
    return sCounts;
};

// ---------- a file of a stage ----------

export interface FileQuery {
    file: FileRef;
    /** The column its rows are placed in time by. */
    time?: StageColumn;
    range?: CatalogRange;
    /** Ms to add to what the server makes of a time without a zone (FileExtent). */
    shift?: number;
}

/** DATE_BIN and a comparison take an instant only: a time without a zone is read as one of the server's own zone. */
const fileTime = (aColumn: StageColumn) => (isLocalTime(aColumn) ? `CAST(${nameSql(aColumn.name)} AS DATETIME)` : nameSql(aColumn.name));
const fileConditions = ({ time, range, shift = 0 }: FileQuery) =>
    time && range ? [`${fileTime(time)} BETWEEN ${axisValue('time', range[0] - shift)} AND ${axisValue('time', range[1] - shift)}`] : [];

/** The file's rows as one statement, in the file's order. */
export const fileRowsSql = (aQuery: FileQuery) => {
    const [sWhere] = fileConditions(aQuery);
    return `SELECT *\nFROM ${stageSource(aQuery.file)}${sWhere ? `\nWHERE ${sWhere}` : ''}`;
};
export const readFileRows = async (aQuery: FileQuery, aLimit: number): Promise<CatalogRows> => {
    const sStart = performance.now();
    return { ...(await ask(`${fileRowsSql(aQuery)} LIMIT ${aLimit}`)), ms: performance.now() - sStart };
};

const ZONE_ROWS = 50;
/** The file's first rows as the server reads them, and the columns whose times name no zone. */
const readPlainHead = async (aFile: FileRef, aLimit: number) => {
    const [sHead, sText] = await Promise.all([
        readFileRows({ file: aFile }, aLimit),
        isTextFile(aFile) ? ask(`SELECT * FROM ${stageSource(aFile, 'all_varchar=true')} LIMIT ${ZONE_ROWS}`) : undefined,
    ]);
    const sColumns = sHead.columns.map((name, i) => ({ name, type: sHead.types[i] }));
    return { sHead, clocks: sText ? clocksOf(sColumns, sText.rows) : [] };
};
/** The file with `clocks`, for a query that shows its times as the file writes them; as it was when it cannot be read. */
export const withClocks = async (aFile: FileRef): Promise<FileRef> => {
    if (!isTextFile(aFile)) return aFile;
    const sRead = await readPlainHead(aFile, 1).catch(() => undefined);
    return { ...aFile, clocks: sRead?.clocks };
};
/** The file's first rows, its times as the file writes them; `clocks` goes with the file into every other query. */
export const readFileHead = async (aFile: FileRef, aLimit: number): Promise<CatalogRows & Pick<FileRef, 'clocks'>> => {
    const { sHead, clocks } = await readPlainHead(aFile, aLimit);
    return clocks.length ? { ...(await readFileRows({ file: { ...aFile, clocks } }, aLimit)), clocks } : sHead;
};

export interface FileExtent extends CatalogExtent {
    /** What brings a time without a zone back to the clock the file shows, whatever the server's zone is. */
    shift: number;
}
/** How many rows, and from when to when. Reads the whole file. */
export const readFileExtent = async (aFile: FileRef, aTime?: StageColumn): Promise<FileExtent> => {
    const sTime = aTime && fileTime(aTime);
    const [aRows, aFrom, aTo, aShown] =
        (await ask(`SELECT COUNT(*)${sTime ? `, MIN(${sTime}), MAX(${sTime}), MIN(${nameSql(aTime.name)})` : ''} FROM ${stageSource(aFile)}`)).rows[0] ?? [];
    const range = toRange('time', aFrom, aTo);
    const shift =
        aTime && isLocalTime(aTime) && range ? Math.round((new Date(String(aShown).slice(0, 19).replace(' ', 'T')).getTime() - range[0]) / 60_000) * 60_000 : 0;
    return { rows: Number(aRows ?? 0), range: range && [range[0] + shift, range[1] + shift], shift };
};

export type FileSeriesQuery = Required<FileQuery> & { value: string };
const fileSource = (aQuery: FileSeriesQuery): SeriesSource => ({
    from: stageSource(aQuery.file),
    where: fileConditions(aQuery),
    axis: 'time',
    x: fileTime(aQuery.time),
    v: nameSql(aQuery.value),
});
/** A column of the file over the range, in intervals. A decimal comes as text. */
export const readFileBins = async (aQuery: FileSeriesQuery, aStep: number): Promise<CatalogBin[]> =>
    (await binsOf(fileSource(aQuery), aStep)).map(({ at, count, average, min, max, first, last }) => ({
        at: at + aQuery.shift,
        count,
        average,
        min: Number(min),
        max: Number(max),
        first: first + aQuery.shift,
        last: last + aQuery.shift,
    }));
export const readFilePoints = async (aQuery: FileSeriesQuery, aLimit: number): Promise<[number, number][]> =>
    (await pointsOf(fileSource(aQuery), aLimit)).filter(([, aValue]) => aValue !== null).map(([aAt, aValue]) => [aAt + aQuery.shift, Number(aValue)]);
/** The column's last value in the range. Reads the whole file. */
export const readFileLastValue = async (aQuery: FileSeriesQuery): Promise<number | undefined> => {
    const { from, where, x, v } = fileSource(aQuery);
    const [sRow] = (await ask(`SELECT ${v} FROM ${from} WHERE ${[...where, `${v} IS NOT NULL`].join(' AND ')} ORDER BY ${x} DESC LIMIT 1`)).rows;
    return sRow && Number(sRow[0]);
};

// ---------- the table as a whole ----------

export interface CatalogRollup {
    name: string;
    source: string;
    /** Milliseconds. */
    interval: number;
    column: string;
    enabled: boolean;
    /** Rows of the source it has not taken in yet. */
    behind: number;
}

export const readRollups = async (aTable: CatalogTable): Promise<CatalogRollup[]> =>
    (
        await ask(
            'SELECT C.ROLLUP_TABLE, C.SOURCE_TABLE, C.INTERVAL_TIME, C.COLUMN_NAME, C.ENABLED, B.TABLE_END_RID - C.END_RID' +
                ' FROM M$SYS_TABLES A, V$STORAGE_TAG_TABLES B, V$ROLLUP C' +
                ` WHERE A.DATABASE_ID = C.DATABASE_ID AND A.DATABASE_ID = ${aTable.databaseId} AND A.NAME = C.SOURCE_TABLE AND A.USER_ID = C.USER_ID` +
                ` AND C.USER_ID = (SELECT USER_ID FROM M$SYS_USERS WHERE NAME = ${sqlString(aTable.user)}) AND A.ID = B.ID AND C.ROOT_TABLE = ${sqlString(aTable.name)}`,
        )
    ).rows
        // a source kept in several partitions answers a row for each
        .reduce<CatalogRollup[]>((aList, [name, source, aInterval, column, aEnabled, aBehind]) => {
            const sSame = aList.find((aRollup) => aRollup.name === name);
            if (sSame) sSame.behind += Number(aBehind ?? 0);
            else aList.push({ name, source, interval: Number(aInterval), column, enabled: Number(aEnabled) === 1, behind: Number(aBehind ?? 0) });
            return aList;
        }, [])
        .sort((a, b) => a.interval - b.interval);

export interface CatalogRetention {
    policy: string;
    /** Seconds. */
    keeps: number;
    checks: number;
    state: string;
    deletedAt?: number;
}

export const readRetention = async ({ name, user, databaseId }: CatalogTable): Promise<CatalogRetention[]> => {
    const { svrState, svrData, svrReason } = await fetchTqlWithoutConsole(buildRetentionQuery({ tableName: name, userName: user, databaseId }));
    if (!svrState) throw new StatementError(svrReason);
    return (svrData?.rows ?? []).map(([policy, keeps, checks, state, aDeleted]: any[]) => ({
        policy,
        keeps: Number(keeps),
        checks: Number(checks),
        state: String(state ?? ''),
        deletedAt: Number(aDeleted) > 0 ? Number(aDeleted) / 1e6 : undefined,
    }));
};

/** Bytes its own files take on disk, rollups left out; undefined where the server measures none, and for a mounted database, whose ids are not of this one. */
export const readStorage = async (aTable: CatalogTable): Promise<number | undefined> => {
    if (aTable.kind === 'VIEW' || isMountedTableName(fullName(aTable))) return undefined;
    const sIds = [aTable.id];
    if (aTable.kind === 'TAG') {
        const sPrefix = `_${aTable.name}_`;
        const { rows } = await ask(
            `SELECT ID, NAME FROM M$SYS_TABLES WHERE DATABASE_ID = ${aTable.databaseId} AND USER_ID = (SELECT USER_ID FROM M$SYS_USERS WHERE NAME = ${sqlString(aTable.user)}) AND NAME LIKE ${sqlContains(sPrefix)}`,
        );
        for (const [aId, aName] of rows) if (aName.startsWith(sPrefix) && /^(DATA_\d+|META)$/.test(aName.slice(sPrefix.length))) sIds.push(String(aId));
    }
    const sSize = (await ask(`SELECT SUM(STORAGE_USAGE) FROM V$STORAGE_TABLES WHERE ID IN (${sIds.join(', ')})`)).rows[0]?.[0];
    // it answers 0 for a table that has rows: LOG, LOOKUP, VOLATILE
    return Number(sSize) || undefined;
};

/** Accounts given something on this table itself. What an account may do in the whole database is not told apart here. */
export const readGrants = async (aTable: CatalogTable): Promise<{ user: string; can: string }[]> =>
    (
        await ask(
            `SELECT USER_NAME, PRIV FROM M$SYS_USER_ACCESS WHERE DB_NAME = ${sqlString(aTable.database)} AND OWNER_NAME = ${sqlString(aTable.user)} AND TABLE_NAME = ${sqlString(aTable.name)} ORDER BY USER_NAME`,
        )
    ).rows
        .map(([user, aPrivilege]) => ({ user, can: describeTablePrivilege(aPrivilege) }))
        .filter(({ can }) => can);

export const readViewSql = async (aTable: CatalogTable): Promise<string> =>
    String(
        (
            await ask(
                `SELECT VIEW_SQL FROM M$SYS_VIEWS WHERE DB_NAME = ${sqlString(aTable.database)} AND USER_NAME = ${sqlString(aTable.user)} AND VIEW_NAME = ${sqlString(aTable.name)}`,
            )
        ).rows[0]?.[0] ?? '',
    );
