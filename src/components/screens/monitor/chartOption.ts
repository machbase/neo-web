import i18n from '@/i18n';
import { resolveEchartsColor } from '@/design-system/theme';
import { compact, dayClock } from './monitorFormat';
import type { Point } from './metricSeries';

/** The plot's place in the chart's box: the drag over it is measured from these too. */
export const GRID = { left: 44, right: 8, top: 10, bottom: 22 };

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

export const LINE_COLORS = {
    first: 'var(--neo-accent-text, #4199ff)',
    second: 'var(--neo-success-fill, #009688)',
    third: 'var(--neo-warning-main, #d67f00)',
    error: 'var(--neo-error-main, rgb(255, 83, 83))',
} as const;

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

/** Built as elements: a name can hold any text. */
const tooltip =
    ({ series, format, seconds }: ChartInput, aColors: readonly string[]) =>
    (aParams: any) => {
        const sAt = Number(aParams[0]?.axisValue);
        const sBox = document.createElement('div');
        sBox.append(dayClock(sAt, Date.now(), seconds));
        series.forEach(({ name, points }, i) => {
            const sValue = points.find(({ at }) => at === sAt)?.value;
            const sLine = document.createElement('div');
            const sDot = document.createElement('i');
            sDot.style.cssText = `display:inline-block;width:8px;height:8px;margin-right:6px;border-radius:2px;background:${aColors[i]}`;
            const sNumber = document.createElement('b');
            sNumber.style.cssText = 'font-weight:500;margin-right:6px';
            sNumber.textContent = sValue === null || sValue === undefined ? i18n.t('workspace.monitor.no-value.label') : format(sValue);
            sLine.append(sDot, sNumber, series.length > 1 ? name : '');
            sBox.append(sLine);
        });
        return sBox;
    };

export const chartOption = (aInput: ChartInput) => {
    const { series, from, to, kind, max, least, fit, marks = [] } = aInput;
    const sText = resolveEchartsColor('var(--neo-text-tertiary, #a3a3a3)', '#a3a3a3');
    const sLineColor = resolveEchartsColor('var(--neo-border-color-default, rgba(255, 255, 255, 0.13))', 'rgba(255, 255, 255, 0.13)');
    const sErrorText = resolveEchartsColor('var(--neo-error-text, #fa6464)', '#fa6464');
    const sColors = series.map(({ color }) => resolveEchartsColor(color, '#4199ff'));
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
                    data: points.map(({ at, value }) => [at, value || null]),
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
                      areaStyle: { color: transparent(sColor, 0.16) },
                      data: points.map(({ at, low, high }) => [at, low === undefined || high === undefined ? null : high - low]),
                  },
              ]
            : [];
        const isAlone = (aIndex: number) => (points[aIndex - 1]?.value ?? null) === null && (points[aIndex + 1]?.value ?? null) === null;
        return [
            ...sBand,
            {
                name,
                type: 'line',
                // a value with none on either side has no line to be on
                showSymbol: true,
                symbol: 'circle',
                symbolSize: (_: unknown, { dataIndex }: { dataIndex: number }) => (isAlone(dataIndex) ? 4 : 0),
                lineStyle: { color: sColor, width: 1.5 },
                itemStyle: { color: sColor },
                emphasis: { disabled: true },
                ...(series.length === 1 && !sBand.length && !fit
                    ? {
                          areaStyle: {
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
                          },
                      }
                    : {}),
                data: points.map(({ at, value }) => [at, value]),
            },
        ];
    });
    if (marks.length)
        sLines[0].markLine = {
            silent: true,
            symbol: 'none',
            animation: false,
            lineStyle: { color: sErrorText, type: 'dashed', width: 1.5 },
            data: marks.map(({ at, label }) => ({
                xAxis: at,
                label: { formatter: label, color: sErrorText, fontSize: 11, position: 'end', align: at - from > (to - from) / 2 ? 'right' : 'left' },
            })),
        };

    return {
        animation: false,
        grid: { ...GRID, top: marks.length ? 24 : GRID.top },
        xAxis: {
            type: 'time',
            min: from,
            max: to,
            // bars do not widen the axis: the charts above and below show the same moment at the same place
            containShape: false,
            axisLine: { lineStyle: { color: sLineColor } },
            axisTick: { lineStyle: { color: sLineColor } },
            splitLine: { show: false },
            axisLabel: {
                color: sText,
                fontSize: 11,
                hideOverlap: true,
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
            splitLine: { lineStyle: { color: sLineColor }, ...(fit ? { showMinLine: false, showMaxLine: false } : {}) },
        },
        tooltip: {
            trigger: 'axis',
            confine: true,
            backgroundColor: resolveEchartsColor('var(--neo-tooltip-bg, #222222)', '#222222'),
            borderColor: resolveEchartsColor('var(--neo-tooltip-border, transparent)', '#292929'),
            textStyle: { color: resolveEchartsColor('var(--neo-tooltip-text, #ffffff)', '#ffffff'), fontSize: 12 },
            axisPointer: { type: kind === 'bar' ? 'none' : 'line', lineStyle: { color: sText, type: 'solid', opacity: 0.6 } },
            formatter: tooltip(aInput, sColors),
        },
        series: sLines,
    };
};
