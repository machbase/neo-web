import i18n from '@/i18n';
import { resolveEchartsColor } from '@/design-system/theme';
import { compact, dayClock } from './monitorFormat';
import { MINUTE, type Point } from './metricSeries';
import styles from './Monitor.module.scss';

/** The plot's place in the chart's box: the drag over it is measured from these too. */
export const GRID = { left: 48, right: 16, top: 16, bottom: 28 };
/** Room over the plot for the words of a mark. */
const MARK_TOP = 26;

export interface ChartSeries {
    name: string;
    /** A CSS colour, `var()` included. */
    color: string;
    points: readonly Point[];
}

export interface ChartMark {
    at: number;
    label: string;
}

/** The monitoring charts' own: a line's colour is not the accent's or a state's. Deeper on the light screen (design-system/global.scss). */
export const LINE_COLORS = {
    first: 'var(--series-1, #6f93ff)',
    second: 'var(--series-2, #1fa99a)',
    third: 'var(--series-3, #d97a2b)',
    error: 'var(--series-error, #fa6464)',
} as const;

const AXIS_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440];
/** No two times on the axis are nearer than this. */
const LABEL_WIDTH = 76;

/** Minutes between two times on the axis: the least round step that leaves each its room. */
export const axisStep = (aPeriod: number, aWidth: number): number => {
    const sLeast = (aPeriod / MINUTE) * (LABEL_WIDTH / Math.max(LABEL_WIDTH, aWidth - GRID.left - GRID.right));
    return AXIS_STEPS.find((aStep) => aStep >= sLeast) ?? Math.ceil(sLeast / 1440) * 1440;
};

/** The times that step falls on, counted from midnight. */
export const axisTimes = (aFrom: number, aTo: number, aStep: number): number[] => {
    const sStep = aStep * MINUTE;
    const sMidnight = new Date(aFrom).setHours(0, 0, 0, 0);
    const sTimes: number[] = [];
    for (let sAt = sMidnight + Math.ceil((aFrom - sMidnight) / sStep) * sStep; sAt <= aTo; sAt += sStep) sTimes.push(sAt);
    return sTimes;
};

export const latestValue = (aPoints: readonly Point[]): number | undefined => aPoints.filter(({ value }) => value !== null).at(-1)?.value ?? undefined;

export interface ChartInput {
    series: readonly ChartSeries[];
    from: number;
    to: number;
    format: (aValue: number) => string;
    kind: 'line' | 'bar';
    max?: number;
    least?: number;
    fit?: boolean;
    marks?: readonly ChartMark[];
    seconds?: boolean;
    /** Minutes between two times on the axis (`axisStep`). */
    step: number;
    /** The pointer is over this chart, not over one that moves with it. */
    isPointed: () => boolean;
}

const transparent = (aColor: string, aAlpha: number) => {
    const sParts = /^#(..)(..)(..)$/.exec(aColor);
    return sParts
        ? `rgba(${sParts
              .slice(1)
              .map((aPart) => parseInt(aPart, 16))
              .join(', ')}, ${aAlpha})`
        : aColor;
};

/** The values at the pointer's time. The charts that only move with it tell theirs small, without the time. Built as elements: a name can hold any text. */
const tooltip =
    ({ series, format, seconds, isPointed }: ChartInput, aColors: readonly string[]) =>
    (aParams: any) => {
        const sAt = Number(aParams[0]?.axisValue);
        const sIsPointed = isPointed();
        const sBox = document.createElement('div');
        sBox.className = sIsPointed ? styles.tip : `${styles.tip} ${styles.tipSmall}`;
        if (sIsPointed) sBox.append(dayClock(sAt, Date.now(), seconds));
        series.forEach(({ name, points }, i) => {
            const sValue = points.find(({ at }) => at === sAt)?.value;
            const sLine = document.createElement('div');
            if (sIsPointed || series.length > 1) {
                const sMark = document.createElement('i');
                sMark.style.background = aColors[i];
                sLine.append(sMark);
            }
            const sNumber = document.createElement('b');
            sNumber.textContent = sValue === null || sValue === undefined ? i18n.t('workspace.monitor.no-value.label') : format(sValue);
            sLine.append(sNumber, series.length > 1 ? name : '');
            sBox.append(sLine);
        });
        return sBox;
    };

/** Beside the line at the pointer, on its other side where there is no room. */
export const besidePointer = (aPoint: number[], _params: unknown, _dom: unknown, _rect: unknown, { contentSize, viewSize }: { contentSize: number[]; viewSize: number[] }) => {
    const sRight = aPoint[0] + 10;
    return [sRight + contentSize[0] > viewSize[0] ? aPoint[0] - 10 - contentSize[0] : sRight, 4];
};

export const chartOption = (aInput: ChartInput) => {
    const { series, from, to, kind, max, least, fit, marks = [], step } = aInput;
    const sText = resolveEchartsColor('var(--neo-text-muted, #818181)', '#818181');
    const sPointerColor = resolveEchartsColor('var(--neo-text-tertiary, #a3a3a3)', '#a3a3a3');
    const sWell = resolveEchartsColor('var(--neo-bg-well, #141414)', '#141414');
    const sLineColor = resolveEchartsColor('var(--chart-axis-line, var(--neo-border-color-default, rgba(255, 255, 255, 0.13)))', 'rgba(255, 255, 255, 0.13)');
    const sGridColor = resolveEchartsColor('var(--table-line, color-mix(in srgb, var(--neo-border-color-default, rgba(255, 255, 255, 0.13)) 46%, transparent))', 'rgba(255, 255, 255, 0.06)');
    const sErrorText = resolveEchartsColor('var(--neo-error-text, #fa6464)', '#fa6464');
    const sColors = series.map(({ color }) => resolveEchartsColor(color, /#\w{6}/.exec(color)?.[0] ?? '#6f93ff'));
    const sValues = fit
        ? series
              .flatMap(({ points }) => points.flatMap(({ value, low, high }) => [value, low, high]))
              .filter((aValue): aValue is number => typeof aValue === 'number')
        : [];
    const sLow = Math.min(...sValues);
    const sHigh = Math.max(...sValues);
    // a flat line runs through the middle
    const sPad = (sHigh - sLow) * 0.08 || Math.abs(sHigh) * 0.1 || 1;

    const sLines = series.flatMap<Record<string, unknown>>(({ name, points }, i) => {
        const sColor = sColors[i];
        const sStack = `band-${i}`;
        if (kind === 'bar')
            return [
                {
                    name,
                    type: 'bar',
                    barMaxWidth: 18,
                    barMinHeight: 3,
                    barGap: '10%',
                    itemStyle: { color: sColor },
                    // a step without any still answers the pointer, but its least height is not drawn
                    data: points.map(({ at, value }) => (value === 0 ? { value: [at, 0], itemStyle: { opacity: 0 } } : [at, value])),
                },
            ];
        const sBand = points.some(({ low }) => low !== undefined)
            ? [
                  {
                      name: `${name} low`,
                      type: 'line',
                      stack: sStack,
                      stackStrategy: 'all',
                      symbol: 'none',
                      silent: true,
                      lineStyle: { opacity: 0 },
                      data: points.map(({ at, low }) => [at, low ?? null]),
                  },
                  {
                      name: `${name} high`,
                      type: 'line',
                      stack: sStack,
                      stackStrategy: 'all',
                      symbol: 'none',
                      silent: true,
                      lineStyle: { opacity: 0 },
                      areaStyle: { color: transparent(sColor, 0.13), opacity: 1 },
                      emphasis: { areaStyle: { color: transparent(sColor, 0.13), opacity: 1 } },
                      data: points.map(({ at, low, high }) => [at, low === undefined || high === undefined ? null : high - low]),
                  },
              ]
            : [];
        // under a line that is alone
        const sArea =
            series.length === 1 && !sBand.length && !fit
                ? {
                      color: {
                          type: 'linear',
                          x: 0,
                          y: 0,
                          x2: 0,
                          y2: 1,
                          colorStops: [
                              { offset: 0, color: transparent(sColor, 0.13) },
                              { offset: 1, color: transparent(sColor, 0) },
                          ],
                      },
                      opacity: 1,
                  }
                : undefined;
        const sLast = points.map(({ value }) => value !== null).lastIndexOf(true);
        const isAlone = (aIndex: number) => (points[aIndex - 1]?.value ?? null) === null && (points[aIndex + 1]?.value ?? null) === null;
        return [
            ...sBand,
            {
                name,
                type: 'line',
                // only at the pointer
                showSymbol: false,
                symbol: 'circle',
                symbolSize: 8,
                lineStyle: { color: sColor, width: 2, join: 'round' },
                itemStyle: { color: sColor, borderColor: sWell, borderWidth: 2 },
                emphasis: { scale: false, lineStyle: { width: 2, color: sColor }, ...(sArea && { areaStyle: sArea }) },
                ...(sArea && { areaStyle: sArea }),
                data: points.map(({ at, value }) => [at, value]),
            },
            {
                // where the line ends, which the number over the chart tells, and the values with none on either side, which have no line to be on
                name: `${name} dots`,
                type: 'scatter',
                silent: true,
                tooltip: { show: false },
                z: 3,
                // a scatter's points are see-through unless told
                itemStyle: { color: sColor, opacity: 1 },
                data: points.flatMap(({ at, value }, aIndex) => {
                    if (value === null) return [];
                    if (aIndex === sLast)
                        return [{ value: [at, value], symbolSize: series.length > 1 ? 6 : 8, itemStyle: { borderColor: sWell, borderWidth: series.length > 1 ? 1.5 : 2 } }];
                    return isAlone(aIndex) ? [{ value: [at, value], symbolSize: 4 }] : [];
                }),
            },
        ];
    });
    if (marks.length)
        sLines[0].markLine = {
            silent: true,
            symbol: 'none',
            animation: false,
            lineStyle: { color: sErrorText, type: 'dashed', width: 1.75 },
            data: marks.map(({ at, label }) => ({
                xAxis: at,
                label: { formatter: label, color: sErrorText, fontSize: 11, fontWeight: 500, position: 'end', align: at - from > (to - from) / 2 ? 'right' : 'left' },
            })),
        };

    const sTimes = axisTimes(from, to, step);
    return {
        animation: false,
        grid: { ...GRID, top: marks.length ? MARK_TOP : GRID.top },
        xAxis: {
            type: 'time',
            min: from,
            max: to,
            // bars do not widen the axis: the charts above and below show the same moment at the same place
            containShape: false,
            axisLine: { lineStyle: { color: sLineColor } },
            axisTick: { length: 4, lineStyle: { color: sLineColor }, customValues: sTimes },
            splitLine: { show: false },
            axisLabel: {
                color: sText,
                fontSize: 11,
                hideOverlap: true,
                customValues: sTimes,
                // the message holds the date letters bare (`MMM d`), since braces in a message are read as its variables
                formatter: { day: i18n.t('workspace.monitor.axis-day.label').replace(/M+|d/g, '{$&}'), hour: '{HH}:{mm}', minute: '{HH}:{mm}', second: '{HH}:{mm}:{ss}' },
            },
        },
        yAxis: {
            type: 'value',
            splitNumber: 3,
            // counts have no halves
            ...(kind === 'bar' ? { minInterval: 1 } : {}),
            ...(fit
                ? { min: sLow - sPad, max: sHigh + sPad }
                : { min: 0, max: max ?? (({ max: aTop }: { max: number }) => (Number.isFinite(aTop) && aTop > (least ?? 0) ? null : (least ?? 1))) }),
            ...(max === 100 ? { interval: 25 } : {}),
            axisLabel: { color: sText, fontSize: 11, formatter: compact, ...(fit ? { showMinLabel: false, showMaxLabel: false } : {}) },
            splitLine: { lineStyle: { color: sGridColor }, ...(fit ? { showMinLine: false, showMaxLine: false } : {}) },
        },
        tooltip: {
            trigger: 'axis',
            confine: true,
            // the box is the formatter's: two looks, by where the pointer is
            padding: 0,
            backgroundColor: 'transparent',
            borderWidth: 0,
            extraCssText: 'box-shadow: none',
            transitionDuration: 0,
            position: besidePointer,
            // under the points
            axisPointer: { type: 'line', z: 3, lineStyle: { color: sPointerColor, type: 'solid', opacity: 1 } },
            formatter: tooltip(aInput, sColors),
        },
        series: sLines,
    };
};
