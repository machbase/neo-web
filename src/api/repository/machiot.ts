import { checkRollupSession } from '@/dashboardRuntime/boardStartup';
import { readRollupSnapshot, rollupSql } from '@/dashboardRuntime/rollupTables';
import { getRequestSession } from '@/api/core/requestSession';
import request from '@/api/core';
import type { AxiosProgressEvent, AxiosRequestConfig } from 'axios';
import { sqlContains, sqlIdentifier, sqlIdentifierPath, sqlQueryUrl, sqlString, tqlString } from '@/utils/queryText';
import { ensureCurrentDatabase, requireCurrentDatabase } from '@/api/repository/currentDatabase';
import { getCurrentDatabaseId, hasLogicalDatabases } from '@/utils/currentDatabaseState';
import { Toast } from '@/design-system/components/Toast';
import { getRollupMatch, getUserName, isCurUserEqualAdmin } from '@/utils';
import { ADMIN_ID } from '@/utils/constants';
import { getInterval } from '@/utils/DashboardQueryParser';
import { toSqlValueExpressionForAggregator, jsonValueFieldToNumericSql } from '@/utils/dashboardJsonValue';
import { readDashboardExtent } from '@/utils/dashboardExtentQuery';
import { createBlockTimeMinMaxFetcher, type EmptyExtent } from '@/utils/dashboardTimeMinMax';
import { canUseTagAnalyzerRollup } from '@/utils/tagAnalyzerFields';
import { DATETIME_COLUMN_TYPE } from '@/utils/timeFieldColumns';
import { TagzCsvParser } from '@/utils/tqlCsvParser';
import {
    buildRawTimeExpression,
    buildRollupAwareAggregationSql,
    buildRollupTimeExpression,
    createJsonRollupAggregationMetric,
    createRollupAggregationMetric,
} from '@/utils/rollupQueryBuilder';
import { getBaseJsonRollupValue } from '@/utils/rollupColumnCandidates';
// import { getTimeZoneValue } from '@/utils/utils';

/**
 * POST a TQL script.
 *
 * `aParams` becomes the request query string, which TQL exposes to the script
 * as `$.params`. Pass it through axios' `params` option — NEVER by hand-appending
 * `?k=v` to the url: the request interceptor matches `/api/tql/pkg` (and `/dsh`,
 * `/taz`) with a `$`-anchored regex and then rewrites `config.url` to
 * `/api/tql`, so a manually appended query would both break the match (losing
 * the `X-Console-Id` handling) and be discarded by the rewrite.
 *
 * Callers that build a script out of untrusted values (package names, file
 * paths) must pass those values here rather than interpolate them into `aData` —
 * a `SCRIPT("js", {...})` body is a code context.
 */
/** When a response began to arrive, and when all of it was here (performance.now()). */
export interface ResponseTimes {
    begun?: number;
    done?: number;
    /** Told how much of it is here so far, in bytes: a caller may have had enough. */
    onProgress?: (aBytes: number) => void;
}

/** `aTimes` is filled in as the response comes. */
const getTqlChart = (aData: string, aType?: 'dsh' | 'pkg', signal?: AbortSignal, aParams?: Record<string, string>, aTimes?: ResponseTimes) => {
    return request({
        method: 'POST',
        url: `/api/tql${aType ? '/' + aType : ''}`,
        data: aData,
        signal,
        params: aParams,
        ...(aTimes && {
            onDownloadProgress: ({ event, loaded }: AxiosProgressEvent) => {
                // a refused login is answered first, and the request is sent again
                const sStatus = (event?.target as XMLHttpRequest | undefined)?.status ?? 0;
                if (sStatus < 400) aTimes.begun ??= performance.now();
                aTimes.onProgress?.(loaded);
            },
            // the first thing done with a whole response, before any of it is read; the text goes on as it is
            transformResponse: (aText: unknown) => {
                aTimes.done = performance.now();
                return aText;
            },
        }),
    });
};

export const getTqlScripts = (aFullPath: string, signal?: AbortSignal) => {
    const sTargetPath = aFullPath.split('/').filter((aPath: string) => aPath !== '');
    return request({
        method: 'GET',
        url: `/api/tql/${sTargetPath.join('/')}`,
        signal,
        headers: { 'X-Tql-Output': 'json' },
    });
};

const getChartMinMaxData = async (aTable: string, aTag: string) => {
    return await request({
        method: 'GET',
        url: encodeURIComponent(`/api/tables/${aTable}/tags/${aTag}/stat?timeformat=ns`),
    });
};
const getChartData = async (aTagTables: string, option: boolean, range: number, time: number) => {
    return await request({
        method: 'GET',
        url: `/api/chart?${aTagTables}&time=${time}&range=${range}s&format=${'json'}&timeformat=ns${option ? `&transform=${option}` : ''}`,
    });
};

const postTerminalSize = async (aTerminalId: number, aSize: { cols: number; rows: number }, options?: Pick<AxiosRequestConfig, 'signal' | 'canRetryFileRequest'>) => {
    await request({
        method: 'POST',
        url: `/api/term/${aTerminalId}/windowsize`,
        data: JSON.parse(JSON.stringify({ cols: aSize.cols, rows: aSize.rows })),
        ...options,
    });
};
const fetchData = async (aSql: string, aFormat: string, aTimezone: any, aLimit?: any) => {
    const sSQL = `INPUT(SQL(${tqlString(aSql)}))\nDROP(${aLimit * 50 - 50})\nTAKE(50)\nOUTPUT(JSON(timeformat(${tqlString(aFormat)}), tz(${tqlString(aTimezone)})))`;
    return await request({
        method: 'POST',
        url: `/api/tql`,
        data: sSQL,
    });
};
const fetchTableName = async (aTable: string) => {
    let DBName = '';
    let sTableName = aTable;
    let sUserName = ADMIN_ID.toUpperCase();
    const sTableInfos = aTable.split('.');
    // A name with no database part means the database this session is in — which is -1 only on
    // pre-v8.7 servers. A three-part name names a logical database on v8.7 (V$DATABASES) and a
    // mounted backup on older ones, which is the only multi-database concept they had.
    const session = getRequestSession();
    await ensureCurrentDatabase();
    if (session !== getRequestSession()) return { success: false };
    if (aTable.indexOf('.') === -1 || sTableInfos.length < 3) {
        DBName = String(getCurrentDatabaseId());
        if (sTableInfos.length === 2) {
            sUserName = sTableInfos[0];
            sTableName = sTableInfos[sTableInfos.length - 1];
        }
    } else {
        DBName = hasLogicalDatabases()
            ? `(select DATABASE_ID from V$DATABASES WHERE NAME = ${sqlString(sTableInfos[0])})`
            : `(select BACKUP_TBSID from V$STORAGE_MOUNT_DATABASES WHERE MOUNTDB = ${sqlString(sTableInfos[0])})`;
        sTableName = sTableInfos[sTableInfos.length - 1];
        sUserName = sTableInfos[1];
    }
    const sSql = `SELECT MC.NAME AS NM, MC.TYPE AS TP, MC.FLAG AS FLAG FROM M$SYS_TABLES MT, M$SYS_COLUMNS MC, M$SYS_USERS MU WHERE MT.DATABASE_ID = MC.DATABASE_ID AND MT.ID = MC.TABLE_ID AND MT.USER_ID = MU.USER_ID AND MU.NAME = UPPER(${sqlString(sUserName)}) AND MC.DATABASE_ID = ${DBName} AND MT.NAME = ${sqlString(sTableName)} AND MC.NAME <> '_RID' ORDER BY MC.ID`;

    const sData = await request({
        loginSession: session,
        method: 'GET',
        url: sqlQueryUrl(sSql),
    });

    return session === getRequestSession() ? sData : { success: false };
};

const fetchCalculationData = async (params: any) => {
    const { Table, TagNames, Start, End, CalculationMode, Count, IntervalType, IntervalValue, Rollup, colName, RollupList } = params;
    const sCurrentUserName = getUserName();
    const sTableName = isCurUserEqualAdmin() ? Table : Table.split('.').length === 1 ? sCurrentUserName + '.' + Table : Table;
    const sName = sqlIdentifier(colName.name);
    const sTime = sqlIdentifier(colName.time);
    const sValue = toSqlValueExpressionForAggregator(colName.value, CalculationMode, colName.jsonKey);
    const sRollup = Rollup && canUseTagAnalyzerRollup(colName);
    const sUseNumericBaseTime = Boolean(colName?.timeBaseTime) && Number(colName?.timeType) !== DATETIME_COLUMN_TYPE;
    const sInterval = getInterval(IntervalType, IntervalValue);
    const sRollupMatch = sRollup && !sUseNumericBaseTime ? getRollupMatch(RollupList, sTableName, sInterval, colName.value, colName.jsonKey) : undefined;
    const sNanoSec = 1000000;
    let sStartTime = Start,
        sEndTime = End;
    const sCheckStartTime = Start?.toString()?.includes('.');
    const sCheckEndTime = End?.toString()?.includes('.');
    const sTimeRange = (End - Start) / 2;

    if (!sUseNumericBaseTime) {
        if (sCheckStartTime) sStartTime = Start * sNanoSec;
        if (sCheckEndTime) sEndTime = End * sNanoSec;
        if (Start.toString().length === 13) sStartTime = Start * sNanoSec - sTimeRange;
        if (End.toString().length === 13) sEndTime = End * sNanoSec + sTimeRange;
    }

    const getTimeBucketColumn = () => {
        const sInterval = getInterval(IntervalType, IntervalValue) * (sUseNumericBaseTime ? 1 : 1000000);
        if (!sInterval) return sTime;
        return `${sTime} / ${sInterval} * ${sInterval}`;
    };

    const getRawTimeExpression = () => {
        return sUseNumericBaseTime ? getTimeBucketColumn() : buildRawTimeExpression(sTime, IntervalType, IntervalValue);
    };

    const getSourceMode = (): 'raw' | 'rollup' => {
        if (!sRollupMatch) return 'raw';
        if (CalculationMode === 'first' || CalculationMode === 'last') {
            return sRollupMatch.extType ? 'rollup' : 'raw';
        }
        return 'rollup';
    };

    const getMetric = (aSourceMode: 'raw' | 'rollup') => {
        const sBaseJsonRollupValue = aSourceMode === 'rollup' && CalculationMode !== 'cnt' ? getBaseJsonRollupValue(colName.value, colName.jsonKey, sRollupMatch) : undefined;
        if (sBaseJsonRollupValue) {
            return createJsonRollupAggregationMetric({
                aggregator: CalculationMode,
                outputAlias: 'VALUE',
                jsonColumn: sqlIdentifier(sBaseJsonRollupValue.column),
                jsonPath: sBaseJsonRollupValue.path,
                timeExpression: sTime,
            });
        }

        if (CalculationMode === 'cnt') {
            return createRollupAggregationMetric({
                aggregator: 'count',
                outputAlias: 'VALUE',
                valueExpression: sValue,
            });
        }

        return createRollupAggregationMetric({
            aggregator: CalculationMode,
            outputAlias: 'VALUE',
            valueExpression: sValue,
            timeExpression: sTime,
        });
    };

    const sSourceMode = getSourceMode();
    const sOuterTimeExpression = sUseNumericBaseTime ? `mTime as time` : `to_timestamp(mTime) / 1000000.0 as time`;

    const sMainQuery = buildRollupAwareAggregationSql({
        sourceMode: sSourceMode,
        tableName: sTableName,
        timeColumn: sTime,
        timeRange: {
            start: sStartTime,
            end: sEndTime,
        },
        baseConditions: [`${sName} in (${sqlString(TagNames)})`],
        intervalType: IntervalType,
        intervalValue: IntervalValue,
        rollupTimeExpression: buildRollupTimeExpression(sTime, IntervalType, IntervalValue),
        rawTimeExpression: getRawTimeExpression(),
        outerTimeExpression: sOuterTimeExpression,
        outerGroupBy: sUseNumericBaseTime ? 'GROUP BY mTime' : undefined,
        metrics: [getMetric(sSourceMode)],
        limit: Count * 1,
    });

    // UTC+${-1 * (getTimeZoneValue() / 60)}
    // const sTimezone = String(-1 * (getTimeZoneValue() / 60));

    const sLastQuery = `SQL(${tqlString(sMainQuery)})\nCSV()`;
    const sData = await request({
        method: 'POST',
        url: '/api/tql/taz',
        data: sLastQuery,
    });

    // const queryString = `/machbase?q=${encodeURIComponent(sMainQuery)}`;
    // const sData = await request({
    //     method: 'GET',
    //     url: queryString,
    // });

    let sConvertData;
    if (sData.status >= 400) {
        if (typeof sData.data === 'object') {
            Toast.error(sData.data.reason);
        } else {
            Toast.error(sData.data);
        }
    } else {
        if (typeof sData.data === 'string') {
            sConvertData = {
                ...sData,
                data: {
                    column: ['TIME', 'VALUE'],
                    rows: TagzCsvParser(sData.data),
                },
            };
        }
    }
    return sConvertData;
};

const fetchRawData = async (params: any) => {
    const { Table, TagNames, Start, End, Direction, Count, colName, sampleValue, UseSampling } = params;
    let sOrderBy = '1';
    const sNanoSec = 1000000;
    let sStartTime = Start,
        sEndTime = End;
    const sCheckStartTime = Start.toString().includes('.');
    const sCheckEndTime = End.toString().includes('.');
    const sTimeRange = (End - Start) / 2;

    const sNameCol = sqlIdentifier(colName.name);
    const sTimeCol = sqlIdentifier(colName.time);
    const sValueCol = colName.jsonKey ? jsonValueFieldToNumericSql(colName.value, colName.jsonKey) : sqlIdentifier(colName.value);
    const sUseNumericBaseTime = Boolean(colName?.timeBaseTime) && Number(colName?.timeType) !== DATETIME_COLUMN_TYPE;

    if (!sUseNumericBaseTime) {
        if (sCheckStartTime) sStartTime = Start * sNanoSec;
        if (sCheckEndTime) sEndTime = End * sNanoSec;
        if (Start.toString().length === 13) sStartTime = Start * sNanoSec - sTimeRange;
        if (End.toString().length === 13) sEndTime = End * sNanoSec + sTimeRange;
    }

    // if (Start.length < 19) {
    //     sStart = Start.substring(0, 10) + ' 00:00:00 000:000:000';
    // } else if (Start.length < 22) {
    //     sStart = Start.substring(0, 10) + ' ' + Start.substring(11, 19) + ' 000:000:000';
    // } else {
    //     sStart = Start.substring(0, 10) + ' ' + Start.substring(11, 19) + ' ' + Start.substring(20, 23) + ':000:000';
    // }

    // if (End.length < 19) {
    //     sEnd = End.substring(0, 10) + ' 23:59:59 999:999:999';
    // } else if (End.length < 22) {
    //     sEnd = End.substring(0, 10) + ' ' + End.substring(11, 19) + ' 000:000:000';
    // } else {
    //     sEnd = End.substring(0, 10) + ' ' + End.substring(11, 19) + ' ' + End.substring(20, 23) + ':000:000';
    // }

    if (Direction == 1) {
        sOrderBy = '1 desc';
    } else if (Direction == 2) {
        sOrderBy = '1';
    }

    // const sTimeQ = `(${sTimeCol}/1000000)` + ' as date';
    const sTimeQ = (sUseNumericBaseTime ? sTimeCol : `to_timestamp(${sTimeCol}) / 1000000.0`) + ' as date';
    const sValueQ = sValueCol + ' as value';

    let sQuery = `SELECT${
        UseSampling ? '/*+ SAMPLING(' + sampleValue + ') */' : ''
    } ${sTimeQ}, ${sValueQ} FROM ${sqlIdentifierPath(Table)} WHERE ${sNameCol} = ${sqlString(TagNames)} AND ${sTimeCol} BETWEEN ${sStartTime} AND ${sEndTime}`;

    if (sOrderBy !== '') {
        sQuery = sQuery + ' ORDER BY ' + sOrderBy;
    }

    if (sampleValue) {
        if (sampleValue) {
            sQuery = 'select * from (' + sQuery + ') LIMIT ' + 200000;
        }
    } else {
        if (Count > 0) {
            sQuery = sQuery + ' LIMIT ' + Count;
        }
    }

    // const queryString = `/machbase?q=${encodeURIComponent(sQuery)}&timeformat=ns`;
    const sLastQuery = `SQL(${tqlString(sQuery)})\nCSV()`;

    const sData = await request({
        method: 'POST',
        url: '/api/tql/taz',
        data: sLastQuery,
    });

    let sConvertData;
    if (sData.status >= 400) {
        if (typeof sData.data === 'object') {
            Toast.error(sData.data.reason);
        } else {
            Toast.error(sData.data);
        }
    } else {
        if (typeof sData.data === 'string') {
            sConvertData = {
                ...sData,
                data: {
                    column: ['TIME', 'VALUE'],
                    rows: TagzCsvParser(sData.data),
                },
            };
        }
    }
    return sConvertData;
};

// Keep the same login for the view and any scan that follows a failed view.
const requestMinMaxQuery = (session: number) => async (sql: string) => {
    if (session !== getRequestSession()) return;
    const response = await request({ method: 'GET', url: sqlQueryUrl(sql), loginSession: session });
    return session === getRequestSession() ? response : undefined;
};
export const fetchMountTimeMinMax = (target: any, empty?: EmptyExtent, session = getRequestSession()) =>
    readDashboardExtent(target, true, requestMinMaxQuery(session), Toast.error, empty);
export const fetchTimeMinMax = (target: any, empty?: EmptyExtent, session = getRequestSession()) =>
    readDashboardExtent(target, false, requestMinMaxQuery(session), Toast.error, empty);

export const fetchDashboardJsonColumnSamples = async (aTable: string, aColumn: string) => {
    const sQuery = `select ${sqlIdentifier(aColumn)} from ${sqlIdentifierPath(aTable)} where ${sqlIdentifier(aColumn)} is not null limit 50`;
    return await request({
        method: 'GET',
        url: sqlQueryUrl(sQuery),
    });
};

const fetchRollupData = async (params: any) => {
    const { Table } = params;

    const sData = await request({
        method: 'GET',
        url: `/machiot/rollup`,
        data: {
            Table,
        },
    });
    if (sData.status >= 400) {
        if (typeof sData.data === 'object') {
            Toast.error(sData.data.reason);
        } else {
            Toast.error(sData.data);
        }
    }
    return sData;
};

const fetchTablesData = async () => {
    const sData = await request({
        method: 'GET',
        url: `/api/tables`,
    });
    if (sData.status >= 400) {
        if (typeof sData.data === 'object') {
            Toast.error(sData.data.reason);
        } else {
            Toast.error(sData.data);
        }
    }

    return sData;
};

const fetchTags = async (table: string) => {
    const sData = await request({
        method: 'GET',
        url: `/api/tables/${table}/tags`,
    });
    if (sData.status >= 400) {
        if (typeof sData.data === 'object') {
            Toast.error(sData.data.reason);
        } else {
            Toast.error(sData.data);
        }
    }
    return sData;
};
const fetchRollUp = async (table: string) => {
    const sData = await request({
        method: 'GET',
        url: `/machiot/rollup/${table}`,
    });
    if (sData.status >= 400) {
        if (typeof sData.data === 'object') {
            Toast.error(sData.data.reason);
        } else {
            Toast.error(sData.data);
        }
    }
    return sData;
};
const fetchOnRollupTable = async (table: string) => {
    const sData = await request({
        method: 'GET',
        url: sqlQueryUrl(`select * from v$rollup where root_table = ${sqlString(table)} and ENABLED = 1 `),
    });
    if (sData.status >= 400) {
        if (typeof sData.data === 'object') {
            Toast.error(sData.data.reason);
        } else {
            Toast.error(sData.data);
        }
    }
    return sData;
};
const getRollupTableList = async (version: string) => {
    const session = getRequestSession();
    const db = await requireCurrentDatabase();
    checkRollupSession(session, getRequestSession());
    const sql = rollupSql(version, db.id !== '-1');
    const response = await request({ method: 'GET', url: sqlQueryUrl(sql), loginSession: session });
    checkRollupSession(session, getRequestSession());
    return readRollupSnapshot(response, version, db);
};

/**
 * getTagList
 * @param aTable target table
 * @param aFilter search text
 * @param aPage pagination num [1 ~ 9999....]
 * @returns
 */
export const getTagPagination = async (aTable: string, aFilter: string, aPage: number, aColName: string) => {
    const DEFAULT_LIMIT = 10;
    const sFilter = aFilter ? `${sqlIdentifier(aColName)} like ${sqlContains(aFilter)}` : '';
    const sLimit = `${(aPage - 1) * DEFAULT_LIMIT}, ${DEFAULT_LIMIT}`;
    const sTableName = getMetaTableName(aTable);
    const sData = await request({
        method: 'GET',
        url:
            sqlQueryUrl(`select * from ${sqlIdentifierPath(sTableName)}${sFilter !== '' ? ' where ' + sFilter + ` ORDER BY ${sqlIdentifier(aColName)} ` : ` ORDER BY ${sqlIdentifier(aColName)} `} LIMIT ${sLimit}`),
    });
    if (sData.status >= 400) {
        if (typeof sData.data === 'object') {
            Toast.error(sData.data.reason);
        } else {
            Toast.error(sData.data);
        }
    }
    return sData;
};

const getMetaTableName = (aTableName: string) => {
    const sSplitName = aTableName.split('.');
    const sTableName = '_' + sSplitName?.at(-1) + '_META';
    sSplitName.pop();
    sSplitName.push(sTableName);
    return sSplitName.join('.');
};

export const getTagTotal = async (aTable: string, aFilter: string, aColName: string) => {
    const sTableName = getMetaTableName(aTable);
    const sFilter = aFilter ? `${sqlIdentifier(aColName)} like ${sqlContains(aFilter)}` : '';
    const sData = await request({
        method: 'GET',
        url: sqlQueryUrl(`select count(*) from ${sqlIdentifierPath(sTableName)}${sFilter !== '' ? ' where ' + sFilter : ''}`),
    });
    if (sData.status >= 400) {
        if (typeof sData.data === 'object') {
            Toast.error(sData.data.reason);
        } else {
            Toast.error(sData.data);
        }
    }
    return sData;
};

/**
 * The block time-extent reader for this tree, bound to its transports.
 *
 * Call this instead of branching on `isMountedTableName` at the call site — the branch needs the
 * database catalogue to have been fetched first, and this is where that await lives. See
 * `createBlockTimeMinMaxFetcher`.
 */
export const fetchBlockTimeMinMax = (...args: Parameters<ReturnType<typeof createBlockTimeMinMaxFetcher>>) => {
    const session = getRequestSession();
    return createBlockTimeMinMaxFetcher({
        ensureCurrentDatabase,
        fetchTimeMinMax: (target, empty) => fetchTimeMinMax(target, empty, session),
        fetchMountTimeMinMax: (target, empty) => fetchMountTimeMinMax(target, empty, session),
    })(...args);
};

export {
    fetchCalculationData,
    fetchRawData,
    fetchTablesData,
    fetchRollupData,
    fetchTableName,
    fetchTags,
    fetchRollUp,
    fetchOnRollupTable,
    fetchData,
    postTerminalSize,
    getChartData,
    getChartMinMaxData,
    getTqlChart,
    getRollupTableList,
};

export { fetchRollupVersion } from './database';
