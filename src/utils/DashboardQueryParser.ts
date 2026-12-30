import type { SeriesSlot, Alias, Query } from './dashboardTypes/seriesSlot';
import { msToNsString, msToUsString } from './msToNsString';
import { parseEpochMilliseconds } from '@/utils/epochMilliseconds';
import moment from 'moment';
import { getRollupMatch, isRollupExt } from '@/dashboardRuntime/rollupMatch';
import { ADMIN_ID, CombineTableUser, getChartSeriesName } from './dashboardTypes/sqlTypes';
export { CombineTableUser, SqlResDataType } from './dashboardTypes/sqlTypes';
import { DEFAULT_VARIABLE_LIST, type VARIABLE_TYPE } from './dashboardTypes/defaultVariables';
import { ChartType, E_CHART_TYPE } from '@/type/eChart';
import TQL from './TqlGenerator';
import { DSH_CACHE_TIME, DSH_CHART_VALUE_VALUE_SCRIPT_MODULE, DSH_JSON_MS_TIMEFORMAT } from './TqlGenerator/constants';
import type { TransformBlockType } from './dashboardTypes/transformTypes';
import { resolveFullTypingQuery } from './fullTypingDateBin';
import { GetFilterWhere, collapsedFilters } from './dashboardConditions';
import { ChartDataType, CheckAllowedTransformChartType, E_BLOCK_TYPE, TRX_PARSER } from './Chart/TransformDataParser';
import { isFirstOrLastAggregator, isValueOrNoneAggregator, isCountAllAggregator, getAggregatorSqlFunction, getDiffSqlFunction } from './aggregatorConstants';
import { FakeSrc } from './TQL/TqlQueryHelper';
import { tqlString } from '@/utils/queryText';
import { toSqlColumnName, toSqlTableName, type ValueKind } from '@/utils/dashboardSqlName';
import {
    buildRawTimeExpression,
    buildRollupAwareAggregationSql,
    buildRollupTimeExpression,
    createJsonRollupAggregationMetric,
    createRollupAggregationMetric,
} from './rollupQueryBuilder';
import { parseJsonValueField, toSqlValueExpression, toSqlValueExpressionForAggregator } from './dashboardJsonValue';
import { isNumericBaseTimeBlock } from './timeFieldColumns';
import { isTaglessTableType } from './dashboardTableKind';
import { getBaseJsonRollupValue } from './rollupColumnCandidates';
import { variableKeyRegExp, variableMatcher, type VariableMatcher } from '@/utils/dashboardVariableText';

interface BlockTimeType {
    axis?: 'time' | 'distance';
    exactMilliseconds?: boolean;
    interval: {
        IntervalType: string;
        IntervalValue: number;
    };
    start: any;
    end: any;
}

const toNumericMs = (value: string | number): string | number =>
    typeof value === 'string' ? (parseEpochMilliseconds(value) ?? value) : value;

const timeConverter = (aTime: string | number, aReturnTypeString: boolean) => {
    const resolved = toNumericMs(aTime);
    if (aReturnTypeString) {
        const sTmpTime = new Date(resolved);
        return moment(sTmpTime).format('YYYY-MM-DD HH:mm:ss');
    } else return Math.floor((resolved as number) / 1000);
};
/**
 * `{{period}}` / TQL `$period`: the x-axis interval as value + unit letter (`10m`). A panel saved with
 * no unit (an old or hand-edited board) has no letter to add; `10 + undefined` came out as `NaN` or
 * `undefined` in the query (#1566), so such a period is empty instead.
 */
export const periodText = (aInterval: { IntervalType?: string; IntervalValue?: number | string } | undefined): string => {
    const sUnit = String(aInterval?.IntervalType ?? '');
    const sValue = aInterval?.IntervalValue;
    if (!sUnit || sValue === undefined || sValue === null || sValue === '') return '';
    return `${sValue}${sUnit[0]}`;
};
const hasSubSecond = (value: string | number) => typeof value === 'number' && Number.isFinite(value) && value % 1000 !== 0;

export const variableValueConverter = (aValue: string, aTime: BlockTimeType) => {
    const start = toNumericMs(aTime.start);
    const end = toNumericMs(aTime.end);
    const exactStart = aTime.axis === 'distance' || (aTime.exactMilliseconds ?? hasSubSecond(start));
    const exactEnd = aTime.axis === 'distance' || (aTime.exactMilliseconds ?? hasSubSecond(end));
    switch (aValue) {
        case '{{from_str}}':
            return timeConverter(start, true);
        case '{{from_s}}':
            return timeConverter(start, false);
        case '{{from_ms}}':
            return exactStart ? Number(start) : (timeConverter(start, false) as number) * 1000;
        case '{{from_us}}':
            return exactStart ? msToUsString(Number(start)) : (timeConverter(start, false) as number) * 1000000;
        case '{{from_ns}}':
            return exactStart ? msToNsString(Number(start)) : (timeConverter(start, false) as number) * 1000000000;
        case '{{to_str}}':
            return timeConverter(end, true);
        case '{{to_s}}':
            return timeConverter(end, false);
        case '{{to_ms}}':
            return exactEnd ? Number(end) : (timeConverter(end, false) as number) * 1000;
        case '{{to_us}}':
            return exactEnd ? msToUsString(Number(end)) : (timeConverter(end, false) as number) * 1000000;
        case '{{to_ns}}':
            return exactEnd ? msToNsString(Number(end)) : (timeConverter(end, false) as number) * 1000000000;
        case '{{period}}':
            return periodText(aTime.interval);
        case '{{period_unit}}':
            return aTime.interval.IntervalType;
        case '{{period_value}}':
            return aTime.interval.IntervalValue;
        default:
            return aValue;
    }
};
// Only the key and the chosen value are read, so the public board's lighter variable type fits too.
type ParsedVariable = Pick<VARIABLE_TYPE, 'key'> & { use: Pick<VARIABLE_TYPE['use'], 'value'> };
export const VariableParserForTql = (variables: ParsedVariable[]) => (variables ?? [])
    .filter(item => item?.key)
    .map(({ key, use }) => ({ key, value: use?.value ?? '', regEx: variableKeyRegExp(key) }));

export const VariableParser = (variables: ParsedVariable[], time: BlockTimeType) => [
    ...VariableParserForTql(variables),
    ...DEFAULT_VARIABLE_LIST.map(({ key }) => ({ key, value: variableValueConverter(key, time), regEx: variableKeyRegExp(key) })),
];
/** Dashboard QUERY PARSER */
export const parseDashboardSeries = (
    aChartType: string,
    aDataType: ChartDataType,
    aBlockList: any,
    aTransformBlockList: TransformBlockType[],
    aRollupList: any,
    aXaxis: any,
    aTime: BlockTimeType,
    aUniqueId?: string,
    aIsSave: boolean = false,
    variables = variableMatcher([]),
    valueKinds?: WeakMap<object, ValueKind>
) => {
    const sQueryBlock = BlockParser(aBlockList, aRollupList, aTime, variables, valueKinds);

    return QueryParser(
        sQueryBlock,
        aTransformBlockList,
        aTime,
        aDataType,
        aChartType as ChartType,
        aXaxis,
        aIsSave,
        aUniqueId,
        aRollupList,
        variables
    );

};

/** Block Parser */
const BlockParser = (aBlockList: any, aRollupList: any, aTime: BlockTimeType, variables: VariableMatcher, valueKinds?: WeakMap<object, ValueKind>) => {
    // opt funnel
    const sBlockFunnelList = aBlockList.map((aBlock: any) => {
        return {
            ...aBlock,
            filter: aBlock.useCustom ? UseFilter(aBlock.filter) : collapsedFilters(aBlock),
            values: aBlock.useCustom ? UseValue(aBlock.values, valueKinds) : GetValues({ ...aBlock, tag: variables.replace(aBlock.tag) }, valueKinds?.get(aBlock)),
        };
    });
    // parse block
    const sParsedBlock = sBlockFunnelList.map((bBlock: any, index: number) => {
        if (bBlock.customFullTyping?.use) {
            return {
                text: resolveFullTypingQuery(aBlockList[index], variables),
                useFullTyping: bBlock.customFullTyping?.use,
                color: bBlock.color,
                isVisible: bBlock.isVisible,
            };
        }
        const sRollupMatch = isNumericBaseTimeBlock(bBlock) ? undefined : getRollupMatch(
            aRollupList,
            bBlock.table,
            getInterval(aTime.interval.IntervalType, aTime.interval.IntervalValue),
            bBlock.values[0]?.value,
            bBlock.values[0]?.jsonKey
        );
        return {
            time: bBlock.time,
            type: bBlock.type,
            userName: bBlock.userName,
            tableName: CombineTableUser(bBlock.table, bBlock?.customTable),
            // The output name below is a series label, not the source tag column.
            filterWhere: GetFilterWhere(bBlock.filter, bBlock.useCustom, bBlock, variables),
            valueList: bBlock.values,
            useRollup: !!sRollupMatch,
            rollupMatch: sRollupMatch,
            useCustom: bBlock.useCustom,
            color: bBlock.color,
            tableInfo: bBlock.tableInfo,
            // carried so numeric-base (distance) detection survives a reload without tableInfo
            timeType: bBlock.timeType,
            timeBaseTime: bBlock.timeBaseTime,
            math: bBlock?.math ?? '',
            isValidMath: bBlock?.isValidMath ?? true,
            duration: bBlock?.duration ?? { from: '', to: '' },
            useFullTyping: bBlock.customFullTyping?.use,
            isVisible: bBlock.isVisible,
            name: bBlock.customFullTyping?.use
                ? 'custom'
                : isTaglessTableType(bBlock.type) && !bBlock.useCustom
                  ? GetCollapsedSeriesName(bBlock)
                : getChartSeriesName({
                      alias: bBlock?.useCustom ? bBlock?.values[0]?.alias : bBlock?.alias,
                      table: bBlock?.table,
                      column: bBlock?.useCustom ? bBlock?.values[0]?.value : bBlock?.value,
                      aggregator: bBlock?.useCustom ? bBlock?.values[0]?.aggregator : bBlock?.aggregator,
                  }),
        };
    });
    return sParsedBlock;
};
export const getInterval = (aType: string, aValue: number) => {
    switch (aType) {
        case 'sec':
            return aValue * 1000;
        case 'min':
            return aValue * 60 * 1000;
        case 'hour':
            return aValue * 60 * 60 * 1000;
        case 'day':
            return aValue * 24 * 60 * 60 * 1000;
        case 'value':
            // distance (numeric base) — raw step, used unscaled by GetTimeBucketColumn (× 1)
            return aValue;
        default:
            return 0;
    }
};
/** @return use filterList */
const UseFilter = (aFilterList: any) => {
    return aFilterList.filter((aFilter: any) => aFilter.useFilter || aFilter.useTyping);
};
/** @return use valueList */
const UseValue = (aValueList: any[], valueKinds?: WeakMap<object, ValueKind>) => {
    return aValueList.map(item => ({ ...item, diff: item.diff || 'none', valueKind: valueKinds?.get(item) }))
        .filter(item => item.value !== '' || item.aggregator === 'count(*)');
};

const GetCollapsedSeriesName = (aTable: any) => {
    if (aTable.alias !== '') return aTable.alias;
    const sName = isTaglessTableType(aTable.type) ? aTable.value : aTable.tag;
    return `${sName}${aTable.aggregator !== 'value' && aTable.aggregator !== 'none' ? '(' + aTable.aggregator + ')' : ''}`;
};

/** Create value list for collapsed block
 * @return ({ value: value, alias: '', aggregator: "aggregator"})
 */
const GetValues = (aTable: any, valueKind?: ValueKind) => {
    const sParsedJsonValue = parseJsonValueField(aTable.value);
    return [
        {
            id: aTable.id,
            alias: GetCollapsedSeriesName(aTable),
            value: sParsedJsonValue?.column ?? aTable.value,
            valueKind,
            jsonKey: aTable.jsonKey || sParsedJsonValue?.path || '',
            diff: aTable.diff,
            aggregator: aTable.aggregator,
        },
    ];
};
function valueSql(item: any, columns: any[], aggregator?: string) {
    const { value, jsonKey, valueKind } = item;
    if (valueKind && !jsonKey && !parseJsonValueField(value)) return toSqlColumnName(value, columns, valueKind);
    return aggregator === undefined ? toSqlValueExpression(value, jsonKey, columns) : toSqlValueExpressionForAggregator(value, aggregator, jsonKey, columns);
}

const GetValueColumn = (aDiff: boolean, aValueList: any, aTableType: string, aTableInfo: any = [], aSelectedTime?: string) => {
    return aValueList.map((aValue: any, aIdx: number) => {
        const sValue = `VALUE${aIdx > 0 ? aIdx + 1 : ''}`;
        if (isValueOrNoneAggregator(aValue.aggregator) || aDiff) return `${valueSql(aValue, aTableInfo)} as ${sValue}`;
        else {
            const sSqlValue = valueSql(aValue, aTableInfo, aValue.aggregator);
            const sFallbackFirstLastTime = aTableType === 'log' ? '_ARRIVAL_TIME' : aTableInfo?.[1]?.[0] ?? 'TIME';
            const sFirstLastTime = toSqlColumnName(aSelectedTime || sFallbackFirstLastTime);
            if (isFirstOrLastAggregator(aValue.aggregator))
                return `${changeAggText(aValue.aggregator)}(${sFirstLastTime} ,${sSqlValue}) as ${sValue}`;
            else return `${changeAggText(aValue.aggregator)}(${sSqlValue}) as ${sValue}`;
        }
    });
};

const GetTimeBucketColumn = (aTime: string, aInterval: { IntervalType: string; IntervalValue: number }, aUseNumericBaseTime = false) => {
    const sInterval = getInterval(aInterval.IntervalType, aInterval.IntervalValue) * (aUseNumericBaseTime ? 1 : 1000000);
    if (!sInterval) return aTime;
    // `col / N * N` buckets only because integer division truncates — true of a nanosecond TIME
    // column, but a distance base column can be FLOAT or DOUBLE, and there the expression is exactly
    // `col`: every row lands in its own bucket and the interval silently does nothing. FLOOR makes
    // the bucket real on both, and is a no-op for a column that was already truncating.
    if (aUseNumericBaseTime) return `FLOOR(${aTime} / ${sInterval}) * ${sInterval}`;
    return `${aTime} / ${sInterval} * ${sInterval}`;
};

const GetTimeColumn = (aUseAgg: boolean, aTable: any, aInterval: { IntervalType: string; IntervalValue: number }, aAggregator: string, aRollupList: any) => {
    const sTime = toSqlColumnName(aTable.time);
    const sUseNumericBaseTime = isNumericBaseTimeBlock(aTable);
    if (!aUseAgg) return sTime;
    if (sUseNumericBaseTime) return GetTimeBucketColumn(sTime, aInterval, true);
    if (aTable.useRollup) {
        if (isFirstOrLastAggregator(changeAggText(aAggregator))) {
            const sIsExtRollup = isRollupExt(
                aRollupList,
                aTable.tableName,
                getInterval(aInterval.IntervalType, aInterval.IntervalValue),
                aTable.valueList[0]?.value,
                aTable.valueList[0]?.jsonKey
            );
            if (sIsExtRollup) {
                return buildRollupTimeExpression(sTime, aInterval.IntervalType, aInterval.IntervalValue);
            } else {
                return buildRawTimeExpression(sTime, aInterval.IntervalType, aInterval.IntervalValue);
            }
        } else {
            return buildRollupTimeExpression(sTime, aInterval.IntervalType, aInterval.IntervalValue);
        }
    } else {
        return buildRawTimeExpression(sTime, aInterval.IntervalType, aInterval.IntervalValue);
    }
};

const GetTimeSelectColumn = (aTimeColumn: string, aUseNumericBaseTime: boolean) => {
    return aUseNumericBaseTime ? aTimeColumn : `TO_TIMESTAMP(${aTimeColumn}) / 1000000`;
};

const GetTimeWhere = (aTimeType: string, aTime: any, aUseNumericBaseTime = false): string => {
    return `${toSqlColumnName(aTimeType)} BETWEEN ${aUseNumericBaseTime ? aTime.start : msToNsString(Number(aTime.start))} AND ${aUseNumericBaseTime ? aTime.end : msToNsString(Number(aTime.end))}`;
};

const UseGroupByTime = (aValueList: any) => {
    const sUseGroupBy = aValueList.reduce((preV: boolean, aValue: any) => {
        return preV || !isValueOrNoneAggregator(aValue.aggregator) ? true : false;
    }, false);
    if (sUseGroupBy) return '';
    else return ', VALUE';
};
const GetAlias = (aValue: any) => {
    if (!aValue) return;
    if (aValue?.alias && aValue?.alias !== '') return aValue.alias;
    else
        return `${aValue.value}${
            aValue.aggregator?.toUpperCase() !== 'value'.toUpperCase() && aValue.aggregator?.toUpperCase() !== 'none'.toUpperCase() ? '(' + aValue.aggregator + ')' : ''
        }`;
};
/**
 * The name a query block's series has in the chart legend: its alias, else the tag (or, expanded, the
 * value column) with the aggregator - `tag-a(avg)`. Lists that pick a series by block show this name so
 * two blocks on the same table and column can be told apart (#1566).
 */
export const getBlockLegendName = (aBlock: any): string => (aBlock?.useCustom ? GetAlias(aBlock?.values?.[0]) : GetCollapsedSeriesName(aBlock)) ?? '';
const UseCountAll = (aValueList: any) => {
    const sUseCountAll = aValueList.reduce((preV: boolean, aValue: any) => {
        return preV || isCountAllAggregator(aValue.aggregator) ? true : false;
    }, false);
    return sUseCountAll;
};
const changeDiffText = (aDiff: string) => {
    return getDiffSqlFunction(aDiff);
};
const changeAggText = (agg: string) => {
    return getAggregatorSqlFunction(agg);
};

const IsArrivalTimeLogQuery = (aQuery: any) => aQuery.type.toLowerCase() === 'log' && aQuery.time.toUpperCase() === '_ARRIVAL_TIME';

const HasCustomDurationClause = (aQuery: any) =>
    aQuery.type.toLowerCase() === 'log' && aQuery.time.toUpperCase() !== '_ARRIVAL_TIME' && (aQuery?.duration?.from !== '' || aQuery?.duration?.to !== '');

const UseDurationClause = (aQuery: any) => {
    return IsArrivalTimeLogQuery(aQuery) || HasCustomDurationClause(aQuery);
};

const GetTimeValueMetricList = (aQuery: any, aSourceMode: 'raw' | 'rollup') => {
    const { tableInfo = [] } = aQuery;
    return aQuery.valueList.map((aValue: any, aIdx: number) => {
        const sAlias = `VALUE${aIdx > 0 ? aIdx + 1 : ''}`;
        const sAggregator = changeAggText(aValue.aggregator);
        const sFallbackTimeExpression = aQuery.type === 'log' ? '_ARRIVAL_TIME' : aQuery.tableInfo?.[1]?.[0] ?? aQuery.time;
        const sTimeExpression = toSqlColumnName(aQuery.time || sFallbackTimeExpression);
        const sBaseJsonRollupValue =
            aSourceMode === 'rollup' && !isCountAllAggregator(aValue.aggregator) ? getBaseJsonRollupValue(aValue.value, aValue.jsonKey, aQuery.rollupMatch) : undefined;

        if (sBaseJsonRollupValue) {
            return createJsonRollupAggregationMetric({
                aggregator: sAggregator,
                outputAlias: sAlias,
                jsonColumn: toSqlColumnName(sBaseJsonRollupValue.column),
                jsonPath: sBaseJsonRollupValue.path,
                timeExpression: sTimeExpression,
            });
        }

        const sValueExpression = isCountAllAggregator(aValue.aggregator) ? undefined : valueSql(aValue, tableInfo, sAggregator);

        return createRollupAggregationMetric({
            aggregator: sAggregator,
            outputAlias: sAlias,
            valueExpression: sValueExpression,
            timeExpression: sTimeExpression,
        });
    });
};

const GetTimeValueAggregationSourceMode = (aQuery: any): 'raw' | 'rollup' => {
    if (!aQuery.useRollup) return 'raw';
    const sAggregator = changeAggText(aQuery.valueList[0]?.aggregator);
    if (!isFirstOrLastAggregator(sAggregator)) return 'rollup';

    return aQuery.rollupMatch?.extType ? 'rollup' : 'raw';
};

const BuildTimeValueAggregationSql = (
    aQuery: any,
    aTime: { interval: any; start: any; end: any },
    aFilterWhere: string
) => {
    const sSourceMode = GetTimeValueAggregationSourceMode(aQuery);
    const sUseNumericBaseTime = isNumericBaseTimeBlock(aQuery);
    const sTimeColumn = toSqlColumnName(aQuery.time);
    const sTimeRange = {
        start: sUseNumericBaseTime ? aTime.start : msToNsString(Number(aTime.start)),
        end: sUseNumericBaseTime ? aTime.end : msToNsString(Number(aTime.end)),
    };

    return buildRollupAwareAggregationSql({
        sourceMode: sSourceMode,
        tableName: aQuery.tableName,
        timeColumn: sTimeColumn,
        timeRange: sTimeRange,
        baseConditions: aFilterWhere !== '' ? [aFilterWhere] : [],
        intervalType: aTime.interval.IntervalType,
        intervalValue: aTime.interval.IntervalValue,
        rollupTimeExpression: buildRollupTimeExpression(sTimeColumn, aTime.interval.IntervalType, aTime.interval.IntervalValue),
        rawTimeExpression: sUseNumericBaseTime ? GetTimeBucketColumn(sTimeColumn, aTime.interval, true) : buildRawTimeExpression(sTimeColumn, aTime.interval.IntervalType, aTime.interval.IntervalValue),
        outerTimeExpression: sUseNumericBaseTime ? 'mTime as TIME' : undefined,
        outerGroupBy: sUseNumericBaseTime ? 'GROUP BY mTime' : undefined,
        metrics: GetTimeValueMetricList(aQuery, sSourceMode),
    });
};

export const mathValueConverter = (aTargetValueIndex: string, aMath: string): string => {
    // check pattern => value(1), value (1), value(0), value (0)
    const pattern3 = /(value)(?:\s)*\((\s)*[0-9](\s)*\)?/gi;
    if (pattern3.test(aMath)) return aMath.replace(pattern3, `value(${aTargetValueIndex}) `);
    // check pattern => value1 value 1
    const pattern4 = /(value)(?:\s)*[0-9]*[0-9]/gi;
    if (pattern4.test(aMath)) return aMath.replace(pattern4, `value(${aTargetValueIndex}) `);
    // check pattern => value\s, value, valuetest...
    const pattern5 = /(value)(?:\s)*(?![a-zAZ])/gi;
    if (pattern5.test(aMath)) return aMath.replace(pattern5, `value(${aTargetValueIndex}) `);
    return aMath;
};
const convertUnit = (unit: any) => {
    return -moment(0).subtract(1, unit).unix() * 1000;
};

const GetDuration = (baseTime: any, aTime: string) => {
    // Default unit sec
    const sUnit = aTime.match(/[a-zA-Z]/g)?.join('') ?? 's';
    // Get number
    const sNumber = Number(aTime.replace(sUnit, ''));
    // Abs number
    const sAbsNumber = Math.abs(sNumber);
    // Check sign (positive negative)
    const sSign = Math.sign(sNumber) >= 0 ? '' : '-';
    const sConvertedUnit = convertUnit(sUnit);
    return baseTime + Number(sSign + sAbsNumber * sConvertedUnit);
};
const GetConbineWhere = (
    aResDataType: ChartDataType,
    aQuery: any,
    aTime: { interval: any; start: any; end: any },
    sTimeWhere: string,
    sFilterWhere: string,
    sGroupBy: string,
    sOrderBy: string,
    sUseAgg: boolean,
    sUseCountAll: boolean,
    sIsVirtualTable: boolean
) => {
    let sReturnWhere: string = '';
    // Use Duration
    if (UseDurationClause(aQuery)) {
        // Check _arrival_time
        if (aQuery.time.toUpperCase() === '_ARRIVAL_TIME') {
            const sDuration = `DURATION FROM FROM_TIMESTAMP(${msToNsString(Number(aTime.start))}) TO FROM_TIMESTAMP(${msToNsString(Number(aTime.end))})`;
            // BAR | LINE | SCATTER
            if (aResDataType === 'TIME_VALUE')
                sReturnWhere = `${sFilterWhere !== '' ? 'WHERE ' + sFilterWhere : ''} ${sDuration} ${sUseAgg ? (sUseCountAll ? 'GROUP BY TIME' : sGroupBy) : ''} ${sOrderBy}`;
            // PIE | GAUGE | LIQUIDFILL
            if (aResDataType === 'NAME_VALUE') sReturnWhere = `${sFilterWhere !== '' ? 'WHERE ' + sFilterWhere : ''} ${sDuration}`;
        }
        // Custom time column
        else {
            const sFromTime = aQuery?.duration?.from ? GetDuration(aTime.start, aQuery?.duration?.from) : aTime.start;
            const sToTime = aQuery?.duration?.to ? GetDuration(aTime.end, aQuery?.duration?.to) : aTime.end;
            const sDuration = `DURATION FROM FROM_TIMESTAMP(${msToNsString(Number(sFromTime))}) TO FROM_TIMESTAMP(${msToNsString(Number(sToTime))})`;
            // BAR | LINE | SCATTER
            if (aResDataType === 'TIME_VALUE')
                sReturnWhere = `WHERE ${sTimeWhere} ${sFilterWhere !== '' ? 'AND ' + sFilterWhere : ''} ${sDuration} ${
                    sUseAgg ? (sUseCountAll ? 'GROUP BY TIME' : sGroupBy) : ''
                } ${sOrderBy}`;
            // PIE | GAUGE | LIQUIDFILL
            if (aResDataType === 'NAME_VALUE') sReturnWhere = `WHERE ${sTimeWhere} ${sFilterWhere !== '' ? 'AND ' + sFilterWhere : ''} ${sDuration}`;
        }
    } else {
        // BAR | LINE | SCATTER
        if (aResDataType === 'TIME_VALUE')
            sReturnWhere = `WHERE ${sTimeWhere} ${sFilterWhere !== '' ? 'AND ' + sFilterWhere : ''} ${sUseAgg ? (sUseCountAll ? 'GROUP BY TIME' : sGroupBy) : ''} ${sOrderBy}`;
        // PIE | GAUGE | LIQUIDFILL
        if (aResDataType === 'NAME_VALUE') {
            if (sIsVirtualTable) sReturnWhere = `${sFilterWhere !== '' ? 'WHERE ' + sFilterWhere : ''}`;
            else sReturnWhere = `WHERE ${sTimeWhere} ${sFilterWhere !== '' ? 'AND ' + sFilterWhere : ''}`;
        }
    }
    return sReturnWhere;
};

const QueryParser = (
    aQueryBlock: any,
    aTransformBlockList: TransformBlockType[],
    aTime: { interval: any; start: any; end: any },
    aResDataType: ChartDataType,
    aChartType: ChartType,
    aXaxis: any,
    aIsSave: boolean,
    aUniqueId?: string,
    aRollupList?: any,
    variables = variableMatcher([])
) => {
    let sInjectionSrc = FakeSrc;
    const sAliasList: Alias[] = [];
    let sResultQuery = aQueryBlock.map((aQuery: any, aIdx: number) => {
        if (aQuery.useFullTyping) {
            sAliasList.push({ name: 'series(' + aIdx.toString() + ')', color: aQuery.color, useQuery: aQuery.isVisible, type: E_BLOCK_TYPE.STD });
            return {
                query: `SQL(${tqlString(aQuery.text)})\n${TQL.SINK._JSON(DSH_JSON_MS_TIMEFORMAT)}`,
                alias: '',
                idx: aIdx,
                time: aTime,
                dataType: aResDataType,
                sql: aQuery.text,
                useQuery: aQuery.isVisible,
            };
        }
        const sUseDiff: boolean = aQuery.valueList[0]?.diff !== 'none';
        const sUseAgg: boolean =
            aQuery.valueList[0]?.aggregator !== '' &&
            aQuery.valueList[0]?.aggregator?.toUpperCase() !== 'none'.toUpperCase() &&
            aQuery.valueList[0]?.aggregator?.toUpperCase() !== 'value'.toUpperCase() &&
            !sUseDiff;
        const sUseNumericBaseTime = isNumericBaseTimeBlock(aQuery);
        const sTimeWhere = GetTimeWhere(aQuery.time, aTime, sUseNumericBaseTime);
        const sFilterWhere = aQuery.filterWhere;
        const sGroupBy = `GROUP BY TIME ${UseGroupByTime(aQuery.valueList)}`;
        const sOrderBy = 'ORDER BY TIME';
        const sAlias = GetAlias(aQuery.valueList[0]);
        const sUseCountAll = UseCountAll(aQuery.valueList);
        const sIsVirtualTable = aQuery.tableName.includes('V$');
        const sConbineWhere = GetConbineWhere(aResDataType, aQuery, aTime, sTimeWhere, sFilterWhere, sGroupBy, sOrderBy, sUseAgg, sUseCountAll, sIsVirtualTable);
        let sSql: string = '';
        let sTql: string = '';

        // Set alias & color (tag)
        sAliasList.push({
            name: sAlias,
            color: aQuery.color,
            useQuery: aQuery.isVisible,
            type: E_BLOCK_TYPE.STD,
        });
        // BAR | LINE | SCATTER
        if (aResDataType === 'TIME_VALUE') {
            const sCanUseAggregationHelper = sUseAgg && !UseDurationClause(aQuery);

            if (sCanUseAggregationHelper) {
                sSql = BuildTimeValueAggregationSql(aQuery, aTime, sFilterWhere);
            } else {
                const sTimeColumn = GetTimeColumn(sUseAgg, aQuery, aTime.interval, aQuery.valueList[0]?.aggregator, aRollupList);
                const sValueColumn = GetValueColumn(sUseDiff, aQuery.valueList, aQuery.type, aQuery.tableInfo, aQuery.time);
                sSql = `SELECT ${GetTimeSelectColumn(sTimeColumn, sUseNumericBaseTime)} as TIME, ${sUseCountAll ? 'count(*)' : `${sValueColumn}`} FROM ${toSqlTableName(aQuery.tableName)} ${sConbineWhere}`;
            }
            if (sUseDiff) sTql += `MAP_${changeDiffText(aQuery.valueList[0]?.diff)}(1, value(1))`;
            if (aQuery?.math && aQuery?.math !== '') sTql += `${sUseDiff ? `\n` : ''}MAPVALUE(2, ${variables.replace(aQuery.math, text => mathValueConverter('1', text), /^value$/i)}, "VALUE")\nPOPVALUE(1)\n`;
        }
        // PIE | GAUGE | LIQUIDFILL
        if (aResDataType === 'NAME_VALUE') {
            const sValueColumn = GetValueColumn(sUseDiff, aQuery.valueList, aQuery.type, aQuery.tableInfo, aQuery.time);
            if (sIsVirtualTable) {
                const sTable = aQuery.tableName.split('.').length > 1 ? aQuery.tableName : ADMIN_ID + '.' + aQuery.tableName;
                sSql = `SELECT ${sUseCountAll ? 'count(*)' : `${sValueColumn}`} FROM ${toSqlTableName(sTable)} ${sConbineWhere}`;
            } else {
                sSql = `SELECT ${sUseCountAll ? 'count(*)' : `${sValueColumn}`} FROM ${toSqlTableName(aQuery.tableName)} ${sConbineWhere}`;
            }

            if (aQuery?.math && aQuery?.math !== '') sTql += `MAPVALUE(1, ${variables.replace(aQuery.math, text => mathValueConverter('0', text), /^value$/i)}, "VALUE")\nPOPVALUE(0)\n`;
            sTql += `MAPVALUE(1, dict("name", ${tqlString(sAlias)}, "value", value(0)))\nPOPVALUE(0)\n`;
        }
        return {
            query: `SQL(${tqlString(sSql)})${sTql !== '' ? '\n' + sTql : ''}\n${TQL.SINK._JSON()}`,
            alias: sAlias,
            idx: aIdx,
            dataType: aResDataType,
            sql: sSql,
            tql: sTql,
            name: aQuery.name,
            time: aTime,
            useQuery: aQuery.isVisible,
        };
    });
    let sV_V_X_AXIS: undefined | string = undefined;
    // An Adv scatter names one of its own series as the x-axis, by index. Nothing renumbers that index
    // when the blocks change, so it can point past the end of the list - deleting the block it named is
    // enough - and a panel that never had xAxisOptions filled in has no index at all. Fall back to the
    // first series so the panel still draws; only bail out if there is no series to fall back to.
    const sBaseXAxisIdx = aXaxis?.[0]?.useBlockList?.[0] ?? 0;
    const sBaseXAxis = sResultQuery[sBaseXAxisIdx] ?? sResultQuery[0];
    if (aChartType === E_CHART_TYPE.ADV_SCATTER && sBaseXAxis) {
        // The x-axis rows are matched against the series rows by their first column, so this fetch
        // has to be on the same scale as the series queries below.
        const sBaseXAxisJsonOpt = [DSH_JSON_MS_TIMEFORMAT, !aIsSave ? TQL.SINK._JSON.Cache(aUniqueId ?? 'UNIQUE_ID', DSH_CACHE_TIME) : ''].filter(Boolean).join(', ');
        sV_V_X_AXIS = TQL.MAP.SCRIPT.RequestDoQuick(JSON.stringify(`SQL(${tqlString(sBaseXAxis.sql)})\n` + TQL.SINK._JSON(sBaseXAxisJsonOpt)), { isSave: aIsSave });
        const sInjectionScript = TQL.MAP.SCRIPT('JS', {
            main: DSH_CHART_VALUE_VALUE_SCRIPT_MODULE.MAIN,
            init: `${DSH_CHART_VALUE_VALUE_SCRIPT_MODULE.INIT}${sV_V_X_AXIS}`,
        });
        if (aQueryBlock.length > 1) sInjectionSrc += '\n' + TQL.MAP.SCRIPT('JS', { main: sV_V_X_AXIS });
        sResultQuery = sResultQuery.map((item: any) => {
            // A typed block returns no `tql` field at all, and `undefined !== ''` spliced the literal
            // string "undefined" into the pipeline between the SQL and the script.
            const sItemTql = item.tql ?? '';
            return {
                ...item,
                query: `SQL(${tqlString(item.sql)})${sItemTql !== '' ? '\n' + sItemTql : ''}\n${sInjectionScript}\n${TQL.SINK._JSON(DSH_JSON_MS_TIMEFORMAT)}`,
            };
        });
    }
    const slots: SeriesSlot[] = sResultQuery.map((query: Query, index: number) => ({
        origin: { kind: 'block', index }, query, alias: sAliasList[index], visible: !!query.useQuery,
    }));
    if (CheckAllowedTransformChartType(aChartType)) {
        (aTransformBlockList ?? []).forEach((transform, index) => {
            const [[alias], [query]] = TRX_PARSER(aChartType, aResDataType, [transform], sResultQuery, sV_V_X_AXIS, aIsSave, variables);
            if (query && alias) slots.push({ origin: { kind: 'transform', index }, query: { ...query, time: aTime }, alias, visible: !!query.useQuery });
        });
    }
    // Use the same original block as the X query, before filtering hidden
    // series. A Transform appended to slots cannot become a fallback X axis.
    const xAxisSeriesName = aChartType === E_CHART_TYPE.ADV_SCATTER ? slots[sBaseXAxis?.idx]?.alias.name : undefined;
    return { slots, injection: sInjectionSrc, ...(xAxisSeriesName !== undefined && { xAxisSeriesName }) };
};
