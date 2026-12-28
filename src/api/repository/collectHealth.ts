import { CheckTableFlag, E_COLUMN_FLAG, E_TABLE_INFO, E_TABLE_TYPE } from '@/components/side/DBExplorer/utils';
import { toEpochMs } from '@/components/newBoard/serverMetrics';
import { isNumericType } from '@/utils/isNumericType';
import { isNeoInternalTable } from '@/utils/internalTable';
import { isStatViewReadable, qualifyThreePart } from '@/utils/qualifiedTableName';
import { sqlIdentifier, sqlIdentifierPath, sqlString } from '@/utils/queryText';
import { tagStatAxisColumns } from '@/utils/tagStatColumns';
import { DATETIME_COLUMN_TYPE } from '@/utils/timeFieldColumns';
import { getTableInfo, getTableList } from './api';
import { readRows, requestError } from './sysTable';

// What the collection health screen reads of the tag tables (#1610). `V$<TABLE>_STAT` holds one row for each tag, kept by
// the engine as rows arrive (a tenth of a second behind them), so all the tags of a table cost one short read.

export interface TagTable {
    database: string;
    user: string;
    table: string;
    id: number;
    databaseId: number;
}

export interface TagStat {
    tag: string;
    rows: number;
    first: number;
    /** The newest time stamped on a row. */
    newest: number;
    /** The time stamped on the row that was written last. Older than `newest` while past data is being loaded. */
    written: number;
}

export interface TagStatsRead {
    tags: TagStat[];
    /** The server's clock: ages are counted from it, not from this computer's. */
    now: number;
    /** How far apart the table's rows usually are (ms), where it can be told. */
    usual?: number;
}

const BASE_COLUMNS = `BITAND(FLAG, ${E_COLUMN_FLAG.BASETIME}) <> 0`;

/** The tag tables this account may read, that are ordered by time, and whose statistics can be asked for from this session. */
export const readTagTables = async (): Promise<TagTable[]> => {
    const sList: any = await getTableList();
    if (sList?.success !== true) throw requestError(sList);
    const sTables: TagTable[] = (sList.data?.rows ?? [])
        .filter((aRow: any[]) => CheckTableFlag(aRow[E_TABLE_INFO.TB_TYPE]) === E_TABLE_TYPE.TAG && !isNeoInternalTable(aRow[E_TABLE_INFO.TB_NM]))
        .map((aRow: any[]) => ({
            database: aRow[E_TABLE_INFO.DB_NM],
            user: aRow[E_TABLE_INFO.USER_NM],
            table: aRow[E_TABLE_INFO.TB_NM],
            id: aRow[E_TABLE_INFO.TB_ID],
            databaseId: aRow[E_TABLE_INFO.DB_ID],
        }))
        .filter(({ database, user, table }: TagTable) => isStatViewReadable(qualifyThreePart(database, user, table)));
    if (!sTables.length) return [];
    const sBase = new Map(
        (await readRows(`SELECT TABLE_ID, TYPE FROM M$SYS_COLUMNS WHERE DATABASE_ID = ${sTables[0].databaseId} AND ${BASE_COLUMNS}`)).map(([id, type]) => [
            id,
            type,
        ]),
    );
    return sTables.filter(({ id }) => sBase.get(id) === DATETIME_COLUMN_TYPE);
};

export const readTagStats = async ({ user, table }: TagTable): Promise<TagStatsRead> => {
    const { min, max, recent } = tagStatAxisColumns('time');
    const sRows = await readRows(`SELECT NAME, ROW_COUNT, ${min}, ${max}, ${recent}, NOW FROM ${sqlIdentifierPath(user, `V$${table}_STAT`)}`);
    return {
        tags: sRows.map(([tag, rows, first, newest, written]) => ({
            tag,
            rows,
            first: toEpochMs(first),
            newest: toEpochMs(newest),
            written: toEpochMs(written),
        })),
        now: sRows.length ? toEpochMs(sRows[0][5]) : Date.now(),
    };
};

/** The rows of a tag that fall in one step of the hour. */
export interface HourBucket {
    first: number;
    last: number;
    rows: number;
    average: number | null;
    min: number | null;
    max: number | null;
}

export interface TagHour {
    /** Epoch ms. */
    from: number;
    to: number;
    /** The value column that is charted; undefined when the table has no column of numbers. */
    column?: string;
    buckets: HourBucket[];
    /** The newest value up to `to`, of any age. */
    latest?: number;
    /** Between neighbouring rows, in ms. Undefined when there are too few rows, or too many to compare one by one. */
    intervals?: { usual: number; longest: number; gaps: number };
}

export const HOUR_MS = 3_600_000;
export const HOUR_STEP_SECONDS = 15;
/** Rows farther apart than this many usual intervals have a gap between them, as in the data explorer. */
export const GAP_FACTOR = 5;
/** Comparing each row with the one before it takes about a second for this many. */
const MAX_COMPARED_ROWS = 2_000_000;

const median = (aNumbers: number[]) => aNumbers.sort((a, b) => a - b)[Math.floor(aNumbers.length / 2)];

/** How far apart the rows usually are (ms): within a step when it holds more than one, otherwise from step to step. */
export const usualInterval = (aBuckets: readonly HourBucket[]): number | undefined => {
    const sWithin = aBuckets.filter(({ rows, first, last }) => rows > 1 && last > first).map(({ rows, first, last }) => (last - first) / (rows - 1));
    return median(sWithin.length ? sWithin : aBuckets.slice(1).map(({ first }, i) => first - aBuckets[i].last));
};

const columnNames = async ({ databaseId, id }: TagTable) => {
    const sInfo: any = await getTableInfo(String(databaseId), String(id));
    if (sInfo?.success !== true) throw requestError(sInfo);
    const sColumns: { name: string; type: number; flag: number }[] = (sInfo.data?.rows ?? []).map(([name, type, , , flag]: any[]) => ({ name, type, flag }));
    const flagged = (aFlag: E_COLUMN_FLAG) => sColumns.find(({ flag }) => (flag & aFlag) !== 0)?.name;
    const sNumbers = sColumns.filter(({ name, type, flag }) => isNumericType(type) && !(flag & E_COLUMN_FLAG.METACOLUMN) && !name.startsWith('_'));
    return {
        tag: sqlIdentifier(flagged(E_COLUMN_FLAG.TAGNAME) ?? 'NAME'),
        time: sqlIdentifier(flagged(E_COLUMN_FLAG.BASETIME) ?? 'TIME'),
        value: (sNumbers.find(({ flag }) => (flag & E_COLUMN_FLAG.SUMMARIZED) !== 0) ?? sNumbers[0])?.name,
    };
};

/** Tags asked, and rows of each. */
const SAMPLED_TAGS = 5;
const SAMPLED_ROWS = 50;

/** How far apart a table's rows usually are (ms), told by the newest rows of a few of its tags; undefined when they cannot tell. */
export const readUsualInterval = async (aTable: TagTable, aTags: readonly TagStat[]): Promise<number | undefined> => {
    // of one or two rows, the time between them may be anything
    const sKnown = aTags.filter(({ rows }) => rows > 2);
    if (!sKnown.length) return undefined;
    const { tag, time } = await columnNames(aTable);
    const sCount = Math.min(SAMPLED_TAGS, sKnown.length);
    const sUsual = await Promise.all(
        Array.from({ length: sCount }, async (_, i) => {
            const sTag = sKnown[Math.floor((i * sKnown.length) / sCount)].tag;
            const sTimes = (
                await readRows(
                    `SELECT /*+ SCAN_BACKWARD(${sqlIdentifier(aTable.table)}) */ ${time} FROM ${sqlIdentifierPath(aTable.database, aTable.user, aTable.table)} WHERE ${tag} = ${sqlString(sTag)} LIMIT ${SAMPLED_ROWS}`,
                )
            ).map(([aTime]) => toEpochMs(aTime));
            return median(sTimes.slice(1).map((aTime, k) => sTimes[k] - aTime).filter((aStep) => aStep > 0));
        }),
    );
    return median(sUsual.filter((aOne): aOne is number => aOne !== undefined));
};

/** One tag's last hour up to `aTo`: what its chart and its intervals need, worked out by the server. */
export const readTagHour = async (aTable: TagTable, aTag: string, aTo: number): Promise<TagHour> => {
    const { tag, time, value } = await columnNames(aTable);
    const sTo = Math.round(aTo);
    const sFrom = sTo - HOUR_MS;
    const sTable = sqlIdentifierPath(aTable.database, aTable.user, aTable.table);
    const sUpTo = `${tag} = ${sqlString(aTag)} AND ${time} <= FROM_TIMESTAMP(${sTo}000000)`;
    const sWhere = `${sUpTo} AND ${time} >= FROM_TIMESTAMP(${sFrom}000000)`;
    const sValue = value && sqlIdentifier(value);
    const [sRows, sLatest] = await Promise.all([
        readRows(
            `SELECT DATE_BIN('second', ${HOUR_STEP_SECONDS}, ${time}, 0) AT_TIME, MIN(${time}), MAX(${time}), COUNT(*)${sValue ? `, AVG(${sValue}), MIN(${sValue}), MAX(${sValue})` : ''}` +
                ` FROM ${sTable} WHERE ${sWhere} GROUP BY AT_TIME ORDER BY AT_TIME`,
        ),
        sValue ? readRows(`SELECT /*+ SCAN_BACKWARD(${sqlIdentifier(aTable.table)}) */ ${sValue} FROM ${sTable} WHERE ${sUpTo} LIMIT 1`) : [],
    ]);
    const sBuckets = sRows.map(
        ([, first, last, rows, average = null, min = null, max = null]): HourBucket => ({
            first: toEpochMs(first),
            last: toEpochMs(last),
            rows,
            average,
            min,
            max,
        }),
    );
    const sUsual = usualInterval(sBuckets);
    const sCount = sBuckets.reduce((aSum, { rows }) => aSum + rows, 0);
    const sHour: TagHour = { from: sFrom, to: sTo, column: value, buckets: sBuckets, latest: sLatest[0]?.[0] ?? undefined };
    if (!sUsual || sCount > MAX_COMPARED_ROWS) return sHour;
    const [sLongest, sGaps] = (
        await readRows(
            `SELECT MAX(T - P), SUM(CASE WHEN T - P > ${Math.round(sUsual * GAP_FACTOR * 1e6)} THEN 1 ELSE 0 END) FROM (SELECT T, LAG(T, 1) OVER (PARTITION BY TAG ORDER BY T) P` +
                ` FROM (SELECT ${tag} TAG, TO_TIMESTAMP(${time}) T FROM ${sTable} WHERE ${sWhere}))`,
        )
    )[0];
    return { ...sHour, intervals: { usual: sUsual, longest: Number(sLongest) / 1e6, gaps: Number(sGaps) } };
};
