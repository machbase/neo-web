import i18n from '@/i18n';
import { resolveEchartsColor } from '@/design-system/theme';
import type { CatalogAxis, CatalogRange } from '@/api/repository/catalog';
import { formatPlace, formatValue, valueAxis, valueRange, type SeriesPoint } from './catalogModel';
import { valueTicks } from './valueTicks';
import styles from './Catalog.module.scss';

/** The plot's place in the chart's box; a drag over it is measured from these too. */
export const GRID = { left: 48, right: 32, top: 16, bottom: 28 };

/** A tag's colour, by its place among the picked ones. The first three are the monitoring charts' lines too (monitor/chartOption.ts). */
export const TAG_COLORS = ['#6f93ff', '#1fa99a', '#d97a2b', '#cc44c4'] as const;

export interface ChartSeries {
    name: string;
    color: string;
    points: readonly SeriesPoint[];
    /** The same tag at an earlier time. */
    dashed?: boolean;
    /** The value told over the chart, itself and not of an interval. */
    last?: unknown;
    /** How its values are told at the pointer, where it is not as any other's. */
    format?: (aValue: number) => string;
}

/** What the line is called where it is told apart from the others. */
export const seriesLabel = ({ name, dashed }: Pick<ChartSeries, 'name' | 'dashed'>) => (dashed ? i18n.t('workspace.catalog.before.label', { name }) : name);

const faint = (aColor: string) => {
    const sParts = /^#(..)(..)(..)$/.exec(aColor);
    return sParts
        ? `rgba(${sParts
              .slice(1)
              .map((aPart) => parseInt(aPart, 16))
              .join(', ')}, 0.13)`
        : aColor;
};

/** The values at the pointer: where it is, and a line for each. Elements, not markup: a tag's name can hold any text. */
export const tipBox = (aAt: string, aLines: readonly { color: string; value: string; name: string }[]) => {
    const sBox = document.createElement('div');
    sBox.className = styles.tip;
    sBox.append(aAt);
    for (const { color, value, name } of aLines) {
        const sLine = document.createElement('div');
        const sMark = document.createElement('i');
        sMark.style.background = color;
        const sNumber = document.createElement('b');
        sNumber.textContent = value;
        const sName = document.createElement('span');
        sName.textContent = name;
        sLine.append(sMark, sNumber, sName);
        sBox.append(sLine);
    }
    return sBox;
};

/** The chart's own box is not drawn: it is tipBox's (.tip). */
export const BARE_TOOLTIP = { padding: 0, backgroundColor: 'transparent', borderWidth: 0, extraCssText: 'box-shadow: none' };

const tooltip = (aSeries: readonly ChartSeries[], aColors: readonly string[], aAxis: CatalogAxis['kind']) => (aParams: any) => {
    const sAt = Number((Array.isArray(aParams) ? aParams[0] : aParams)?.axisValue);
    const sLines = aSeries.map(({ name, dashed, points, format }, i) => {
        // each tag has its own places: the nearest one to where the pointer is
        const sPoint = points.reduce<SeriesPoint | undefined>(
            (aBest, aPoint) => (!aBest || Math.abs(aPoint.at - sAt) < Math.abs(aBest.at - sAt) ? aPoint : aBest),
            undefined,
        );
        const between = (aLow: number, aHigh?: number) =>
            format && aHigh !== undefined ? i18n.t('workspace.format.range.label', { from: format(aLow), to: format(aHigh) }) : valueRange(aLow, aHigh);
        const value =
            sPoint?.value === null || !sPoint
                ? i18n.t('workspace.catalog.no-value.label')
                : `${(format ?? formatValue)(sPoint.value)}${sPoint.low !== undefined ? ` (${between(sPoint.low, sPoint.high)})` : ''}`;
        return { color: aColors[i], value, name: seriesLabel({ name, dashed }) };
    });
    return tipBox(formatPlace(aAxis, sAt), sLines);
};

/** A round value on an axis: 2.5, not 2.50. */
const tickText = (aValue: number) => (Math.abs(aValue) >= 1e9 ? aValue.toExponential(2) : aValue.toLocaleString('en-US', { maximumSignificantDigits: 6 }));

/** Between the letters of the vertical axis and the plot. */
const TICK_MARGIN = 5;

/** The lines, the letters and the ground of a chart in a well. */
export const chartInk = () => ({
    text: resolveEchartsColor('var(--neo-text-muted, #818181)', '#818181'),
    pointer: resolveEchartsColor('var(--neo-text-tertiary, #a3a3a3)', '#a3a3a3'),
    well: resolveEchartsColor('var(--neo-bg-well, #141414)', '#141414'),
    axis: resolveEchartsColor('var(--neo-border-color-default, rgba(255, 255, 255, 0.13))', 'rgba(255, 255, 255, 0.13)'),
    grid: resolveEchartsColor('color-mix(in srgb, var(--neo-border-color-default, rgba(255, 255, 255, 0.13)) 46%, transparent)', 'rgba(255, 255, 255, 0.06)'),
});

/** The days and the clock on a time axis, in the words of the language. */
export const timeTicks = () => {
    // the message holds the date letters bare (`MMM d`), since braces in a message are read as its variables
    const sDay = i18n.t('workspace.monitor.axis-day.label').replace(/M+|d/g, '{$&}');
    return {
        year: '{yyyy}',
        month: sDay,
        day: sDay,
        hour: '{HH}:{mm}',
        minute: '{HH}:{mm}',
        second: '{HH}:{mm}:{ss}',
        millisecond: '{mm}:{ss}.{SSS}',
    };
};

export const seriesChartOption = (aSeries: readonly ChartSeries[], aRange: CatalogRange, aAxis: CatalogAxis['kind'], aIsLow = false) => {
    const { text: sText, pointer: sPointer, well: sWell, axis: sAxisLine, grid: sGrid } = chartInk();
    const sColors = aSeries.map(({ color }) => resolveEchartsColor(color, '#4199ff'));
    let sLow = Infinity;
    let sHigh = -Infinity;
    for (const { points } of aSeries)
        for (const { value, low, high } of points) {
            if (value === null) continue;
            sLow = Math.min(sLow, low ?? value);
            sHigh = Math.max(sHigh, high ?? value);
        }
    const sEdges = sLow <= sHigh ? valueAxis(sLow, sHigh) : { min: 0, max: 1 };
    const sSplit = aIsLow ? 2 : 4;
    const sTicks = valueTicks(sEdges.min, sEdges.max, sSplit, GRID.left - TICK_MARGIN);
    const sAxisText = { color: sText, fontSize: 11, hideOverlap: true };
    const sIsOnly = aSeries.length === 1;
    return {
        animation: false,
        // the plot stays where it is told to be, however long the words on an axis are
        grid: { ...GRID, outerBoundsMode: 'none' },
        xAxis: {
            type: aAxis === 'time' ? 'time' : 'value',
            min: aRange[0],
            max: aRange[1],
            axisLine: { lineStyle: { color: sAxisLine }, onZero: false },
            axisTick: { length: 4, lineStyle: { color: sAxisLine } },
            splitLine: { show: false },
            axisLabel: aAxis === 'time' ? { ...sAxisText, formatter: timeTicks() } : { ...sAxisText, showMinLabel: true, formatter: tickText },
        },
        yAxis: {
            type: 'value',
            ...sEdges,
            splitNumber: sSplit,
            // over a distance, ECharts draws these beside the numbers
            axisLine: { show: false },
            axisTick: { show: false },
            // the edges are not round values: nothing is drawn at them
            axisLabel: {
                ...sAxisText,
                // no value, no scale; and none with its first digits cut off
                show: sLow <= sHigh && sTicks.fontSize > 0,
                showMinLabel: false,
                showMaxLabel: false,
                margin: TICK_MARGIN,
                ...sTicks,
            },
            splitLine: { show: sLow <= sHigh, lineStyle: { color: sGrid }, showMinLine: false, showMaxLine: false },
        },
        tooltip: {
            trigger: 'axis',
            confine: true,
            ...BARE_TOOLTIP,
            // under the points
            axisPointer: { type: 'line', z: 3, lineStyle: { color: sPointer, type: 'solid', opacity: 1 } },
            formatter: tooltip(aSeries, sColors, aAxis),
        },
        series: aSeries.flatMap(({ name, points, dashed }, i) => {
            const sBand = { type: 'line', stack: `band-${i}`, stackStrategy: 'all', symbol: 'none', silent: true, lineStyle: { opacity: 0 } };
            const sLast = points.map(({ value }) => value !== null).lastIndexOf(true);
            const isAlone = (aIndex: number) => (points[aIndex - 1]?.value ?? null) === null && (points[aIndex + 1]?.value ?? null) === null;
            return [
                ...(points.some(({ low }) => low !== undefined)
                    ? [
                          { ...sBand, name: `${name} low`, data: points.map(({ at, low }) => [at, low ?? null]) },
                          {
                              ...sBand,
                              name: `${name} high`,
                              areaStyle: { color: faint(sColors[i]), opacity: 1 },
                              emphasis: { areaStyle: { color: faint(sColors[i]), opacity: 1 } },
                              data: points.map(({ at, low, high }) => [at, low === undefined || high === undefined ? null : high - low]),
                          },
                      ]
                    : []),
                {
                    name,
                    type: 'line',
                    // only at the pointer
                    showSymbol: false,
                    symbol: 'circle',
                    symbolSize: 8,
                    lineStyle: { color: sColors[i], width: 2, type: dashed ? [4, 3] : 'solid', join: 'round' },
                    itemStyle: { color: sColors[i], borderColor: sWell, borderWidth: 2 },
                    emphasis: { scale: false, lineStyle: { width: 2, color: sColors[i] } },
                    data: points.map(({ at, value }) => [at, value]),
                },
                {
                    // where the line ends, and the values with nothing on either side, which have no line to be on
                    name: `${name} dots`,
                    type: 'scatter',
                    silent: true,
                    tooltip: { show: false },
                    z: 3,
                    // a scatter's points are see-through unless told
                    itemStyle: { color: sColors[i], opacity: 1 },
                    data: points.flatMap(({ at, value }, aIndex) => {
                        if (value === null) return [];
                        if (aIndex === sLast)
                            return [{ value: [at, value], symbolSize: sIsOnly ? 8 : 6, itemStyle: { borderColor: sWell, borderWidth: sIsOnly ? 2 : 1.5 } }];
                        return isAlone(aIndex) ? [{ value: [at, value], symbolSize: 4 }] : [];
                    }),
                },
            ];
        }),
    };
};
