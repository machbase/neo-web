import { absoluteTimeMilliseconds, isRelativeRangeEdge, resolveDashboardTime } from './bgnEndTimeRange';
import {
    DefaultTagTableOption,
    DefaultLogTableOption,
    DefaultVariableTableOption,
    DefaultViewTableOption,
    DefaultTransactionTableOption,
} from '@/utils/eChartHelper';
import { TABLE_COLUMN_TYPE, DB_STRING_TYPE } from '@/utils/constants';
import { ChartType } from '@/type/eChart';
import moment from 'moment';
export { getChartSeriesName } from '@/utils/dashboardTypes/sqlTypes';
import { GEOMAP_AGGREGATOR_LIST } from './aggregatorConstants';

export const isSpecialTimeValue = isRelativeRangeEdge;

/**
 * Safely format a time value for display
 * @param timeValue - The time value (string timestamp with 'now'/'last', or number timestamp)
 * @param format - Moment format string (default: 'yyyy-MM-DD HH:mm:ss')
 * @returns Formatted time string, or the original special value if it contains 'now'/'last'
 */
export const formatTimeValue = (timeValue: string | number | undefined | null, format: string = 'yyyy-MM-DD HH:mm:ss'): string => {
    if (!timeValue && timeValue !== 0) return '';
    if (isSpecialTimeValue(timeValue)) return timeValue as string;
    const milliseconds = absoluteTimeMilliseconds(timeValue);
    if (milliseconds !== undefined) return moment(milliseconds).format(format);
    if (typeof timeValue !== 'string' && typeof timeValue !== 'number') throw new TypeError('Unreadable time range value');
    // Try to parse as date string
    try {
        return moment(timeValue).format(format);
    } catch (e) {
        return String(timeValue);
    }
};

export enum E_VISUAL_LOAD_ID {
    CHART = 'chartID',
    MAP = 'geomapID',
}
export { CheckObjectKey } from './dashboardTypes/objectKey';
export const PanelIdParser = (id: string | undefined) => {
    return `$${id?.replaceAll('-', '_')}`;
};

export const convertToMachbaseIntervalMs = (intervalMs: number) => {
    let ms = '';
    let unit = '';
    if (intervalMs < 1000) {
        ms = intervalMs.toString();
        unit = 'msec';
    } else if (intervalMs < 60 * 1000) {
        ms = Math.ceil(intervalMs / 1000).toString();
        unit = 'sec';
    } else if (intervalMs < 60 * 60 * 1000) {
        ms = Math.ceil(intervalMs / 1000 / 60).toString();
        unit = 'min';
    } else if (intervalMs < 60 * 60 * 24 * 1000) {
        ms = Math.ceil(intervalMs / 1000 / 60 / 60).toString();
        unit = 'hour';
    } else {
        ms = Math.ceil(intervalMs / 1000 / 60 / 60 / 24).toString();
        unit = 'day';
    }
    return ms + ' ' + unit;
};

export const checkValueBracket = (value: string) => {
    if (value.includes('(') && value.includes(')')) {
        return true;
    } else {
        return false;
    }
};

export const setUnitTime = (aTime: unknown) => {
    const now = Date.now();
    return resolveDashboardTime(aTime, now) ?? now;
};

/**
 * Whether a time range ends at or before it starts. Only edges that mean the same instant to everyone
 * are compared — epoch ms, or 'now' with an optional offset back (now-1h). 'last…' depends on the data and
 * '' on whatever fills it, so a pair with either is left alone. A reversed range was applied as typed
 * and every panel then reported "No data available" for data that was there (#1561).
 * Keep accepting 'now+N' and other legacy inputs outside the original order check (#1563).
 * `allowEqual` accepts a range whose two edges are the same instant, as the Data Viewer always has (#1565).
 */
export const isTimeRangeOutOfOrder = (aStart: unknown, aEnd: unknown, { allowEqual = false }: { allowEqual?: boolean } = {}): boolean => {
    const sIsComparable = (aEdge: unknown) => (typeof aEdge === 'number' && Number.isFinite(aEdge)) || (typeof aEdge === 'string' && /^now(-\d+(\.\d+)?[smhdMy])?$/.test(aEdge));
    if (!sIsComparable(aStart) || !sIsComparable(aEnd)) return false;
    const now = Date.now();
    const start = resolveDashboardTime(aStart, now);
    const end = resolveDashboardTime(aEnd, now);
    return start !== undefined && end !== undefined && (allowEqual ? start > end : start >= end);
};

type BoardTime = { start?: unknown; end?: unknown };
type ResolvedTime = { start: number; end: number };

// A fixed selection is known as soon as it is made, even while the board is
// still loading. Relative expressions must use the window actually resolved
// for this chart. Re-evaluating them here would lose the data clock.
export function selectedBoardTime<T extends ResolvedTime | null | undefined>(time: BoardTime | undefined, resolved: T): ResolvedTime | T {
    const start = absoluteTimeMilliseconds(time?.start);
    const end = absoluteTimeMilliseconds(time?.end);
    return start !== undefined && end !== undefined ? { start, end } : resolved;
}

export function shiftBoardTime(time: BoardTime, bounds: { min: number; max: number }, direction: string) {
    const selected = selectedBoardTime(time, { start: bounds.min, end: bounds.max });
    return shiftTimeRangeBounds(selected.start, selected.end, direction);
}

export const shiftTimeRangeBounds = (aStart: unknown, aEnd: unknown, aDirection: string): { start: number; end: number } => {
    const now = Date.now();
    const sStartNum = resolveDashboardTime(aStart, now) ?? now;
    const sEndNum = resolveDashboardTime(aEnd, now) ?? now;
    const sHalfSpan = (sEndNum - sStartNum) / 2;
    return aDirection === 'l'
        ? { start: sStartNum - sHalfSpan, end: sEndNum - sHalfSpan }
        : { start: sStartNum + sHalfSpan, end: sEndNum + sHalfSpan };
};

export const geomapAggregatorList = GEOMAP_AGGREGATOR_LIST;
export { SEPARATE_DIFF } from './aggregatorConstants';

export const refreshTimeList = ['Off', '3 seconds', '5 seconds', '10 seconds', '30 seconds', '1 minute', '5 minutes', '10 minutes', '1 hour'];

export const refreshTimeOptions = refreshTimeList.map((item) => ({
    value: item,
    label: item,
}));

export const createDefaultTagTableOption = (aUser: string, aTable: any, aTableType: string, aTag: string, aChartType?: string) => {
    let sDefaultTableOpt = undefined;
    if (aTableType === 'tag') sDefaultTableOpt = DefaultTagTableOption;
    else if (aTableType === 'view') sDefaultTableOpt = DefaultViewTableOption;
    else if (aTableType === 'transaction') sDefaultTableOpt = DefaultTransactionTableOption;
    else if (aTableType === 'log') sDefaultTableOpt = DefaultLogTableOption;
    else sDefaultTableOpt = DefaultVariableTableOption;

    sDefaultTableOpt = JSON.parse(JSON.stringify(sDefaultTableOpt));
    if (aChartType === 'Geomap') sDefaultTableOpt.useCustom = true;

    const sOption = [{ ...sDefaultTableOpt, userName: aUser, table: aTable ? aTable[3] : '', type: aTableType, tag: aTag }];
    return sOption;
};

export const decodeFormatterFunction = (aStr: string) => {
    return aStr.replace(/("formatter"\s*:\s*)"(function \(params(?:, api)?\) \{(?:[^"\\]|\\.)*\})"/g, (_, key, source) =>
        key + JSON.parse('"' + source + '"'));
};

/** Shortest refresh period a board or panel timer runs at. */
const MIN_REFRESH_MS = 1000;
/**
 * The refresh period in ms for a stored `timeRange.refresh`, or null when the value gives no usable
 * period. An empty or unreadable value used to come out as 0 or NaN — a timer that re-queried as soon
 * as the last query returned, hundreds of times a second, while the ring showed Off (#1561). Values
 * that give a real period of at least a second keep working whether or not they are on the menu.
 */
export const calcRefreshTime = (aTime: string): number | null => {
    const sTime = String(aTime ?? '').split(' ')[0];
    const sType = String(aTime ?? '').split(' ')[1];
    let sMs: number;
    if (sType === 'seconds') sMs = Number(sTime) * 1000;
    else if (sType === 'minute' || sType === 'minutes') sMs = Number(sTime) * 1000 * 60;
    else sMs = Number(sTime) * 1000 * 60 * 60;
    return Number.isFinite(sMs) && sMs >= MIN_REFRESH_MS ? sMs : null;
};

// Distance (numeric base) interval: a "nice" step (1/2/5 × 10ⁿ) sized so the bucket count tracks the
// pixel width the same way the time axis does (~one bucket per 3px, i.e. width/3), rather than being
// far coarser. IntervalType 'value' is consumed raw by getInterval (no ms/ns scaling), unlike time units.
export const calcNumericInterval = (aBgn: number, aEnd: number, aWidth: number): { IntervalType: string; IntervalValue: number } => {
    const sSpan = Math.abs(aEnd - aBgn);
    const sTargetTicks = Math.max(1, Math.floor((aWidth || 300) / 3));
    const sRaw = sSpan / sTargetTicks;
    if (!Number.isFinite(sRaw) || sRaw <= 0) return { IntervalType: 'value', IntervalValue: 1 };
    const sPow = Math.pow(10, Math.floor(Math.log10(sRaw)));
    const sNorm = sRaw / sPow; // [1, 10)
    const sNice = sNorm <= 1 ? 1 : sNorm <= 2 ? 2 : sNorm <= 5 ? 5 : 10;
    return { IntervalType: 'value', IntervalValue: sNice * sPow };
};

export const calcInterval = (aBgn: number, aEnd: number, aWidth: number, aIsNumericBase = false): { IntervalType: string; IntervalValue: number } => {
    if (aIsNumericBase) return calcNumericInterval(aBgn, aEnd, aWidth);
    const sDiff = aEnd - aBgn;
    const sSecond = Math.floor(sDiff / 1000);
    // A panel squeezed to no width (a very narrow window) gave a 0 here and an Infinity interval in the
    // query, which the server rejects (#1563). Same fallback width as calcNumericInterval.
    const sCalc = sSecond / ((aWidth > 0 ? aWidth : 300) / 3);
    const sRet = { type: 'sec', value: 1 };
    if (sCalc > 60 * 60 * 12) {
        // interval > 12H
        sRet.type = 'day';
        sRet.value = Math.ceil(sCalc / (60 * 60 * 24));
    } else if (sCalc > 60 * 60 * 6) {
        // interval > 6H
        sRet.type = 'hour';
        sRet.value = 12;
    } else if (sCalc > 60 * 60 * 3) {
        // interval > 3H
        sRet.type = 'hour';
        sRet.value = 6;
    } else if (sCalc > 60 * 60) {
        // interval > 1H
        sRet.type = 'hour';
        sRet.value = Math.ceil(sCalc / (60 * 60));
    } else if (sCalc > 60 * 30) {
        // interval > 30M
        sRet.type = 'hour';
        sRet.value = 1;
    } else if (sCalc > 60 * 20) {
        // interval > 20M
        sRet.type = 'min';
        sRet.value = 30;
    } else if (sCalc > 60 * 15) {
        // interval > 15M
        sRet.type = 'min';
        sRet.value = 20;
    } else if (sCalc > 60 * 10) {
        // interval > 10M
        sRet.type = 'min';
        sRet.value = 15;
    } else if (sCalc > 60 * 5) {
        // interval > 5M
        sRet.type = 'min';
        sRet.value = 10;
    } else if (sCalc > 60 * 3) {
        // interval > 3M
        sRet.type = 'min';
        sRet.value = 5;
    } else if (sCalc > 60) {
        // interval > 1M
        sRet.type = 'min';
        sRet.value = Math.ceil(sCalc / 60);
    } else if (sCalc > 30) {
        // interval > 30S
        sRet.type = 'min';
        sRet.value = 1;
    } else if (sCalc > 20) {
        // interval > 20S
        sRet.type = 'sec';
        sRet.value = 30;
    } else if (sCalc > 15) {
        // interval > 15S
        sRet.type = 'sec';
        sRet.value = 20;
    } else if (sCalc > 10) {
        // interval > 10S
        sRet.type = 'sec';
        sRet.value = 15;
    } else if (sCalc > 5) {
        // interval > 5S
        sRet.type = 'sec';
        sRet.value = 10;
    } else if (sCalc > 3) {
        // interval > 3S
        sRet.type = 'sec';
        sRet.value = 5;
    } else {
        sRet.type = 'sec';
        sRet.value = Math.ceil(sCalc);
    }
    if (sRet.value < 1) {
        sRet.value = 1;
    }
    return {
        IntervalType: sRet.type,
        IntervalValue: sRet.value,
    };
};

export const getTableType = (aTypeNumber: number) => {
    switch (aTypeNumber) {
        case 0:
            return 'log';
        case 1:
            return 'fixed';
        case 3:
            return 'volatile';
        case 4:
            return 'lookup';
        case 5:
            return 'kv';
        case 6:
            return 'tag';
        case 7:
            return 'view';
        case 8:
            return 'transaction';
        default:
            return '';
    }
};

export const getColumnType = (columnId: number) => {
    const targetColumn = TABLE_COLUMN_TYPE.find((column) => column.key === columnId);

    if (targetColumn) return targetColumn.value.toLowerCase();
    else return 'unknown ' + `(${columnId})`;
};

export { isNumberTypeColumn } from './dashboardTypes/columnTypes';

export const isStringTypeColumn = (aType: number) => {
    const colType = TABLE_COLUMN_TYPE.find((item) => item.key === aType);
    if (colType && DB_STRING_TYPE.some((item) => item === colType.value)) return true;
    else return false;
};

export const useXAxis = (aType?: ChartType) => {
    switch (aType) {
        case 'line':
        case 'bar':
        case 'scatter':
        case 'advScatter':
            return true;
        default:
            return false;
    }
};
export const useYAxis = (aType?: ChartType) => {
    switch (aType) {
        case 'line':
        case 'bar':
        case 'scatter':
        case 'advScatter':
            return true;
        default:
            return false;
    }
};

export { createWidth as getChartDefaultWidthSize } from '@/utils/dashboardTypes/panelSpecs';
