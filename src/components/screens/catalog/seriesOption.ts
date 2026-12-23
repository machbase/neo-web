import i18n from '@/i18n';
import { resolveEchartsColor } from '@/design-system/theme';
import type { CatalogAxis, CatalogRange } from '@/api/repository/catalog';
import { formatPlace, formatValue, valueAxis, valueRange, type SeriesPoint } from './catalogModel';
import styles from './Catalog.module.scss';

/** The plot's place in the chart's box; a drag over it is measured from these too. */
export const GRID = { left: 48, right: 16, top: 16, bottom: 28 };

/** A tag's colour, by its place among the picked ones. The first three are the monitoring charts' lines too (monitor/chartOption.ts). */
export const TAG_COLORS = ['#6f93ff', '#1fa99a', '#d97a2b', '#cc44c4'] as const;

export interface ChartSeries {
    name: string;
    color: string;
    points: readonly SeriesPoint[];
    /** The same tag at an earlier time. */
    dashed?: boolean;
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

/** Elements, not markup: a tag's name can hold any text. */
const tooltip = (aSeries: readonly ChartSeries[], aColors: readonly string[], aAxis: CatalogAxis['kind']) => (aParams: any) => {
    const sAt = Number((Array.isArray(aParams) ? aParams[0] : aParams)?.axisValue);
    const sBox = document.createElement('div');
    sBox.className = styles.tip;
    sBox.append(formatPlace(aAxis, sAt));
    aSeries.forEach(({ name, dashed, points }, i) => {
        // each tag has its own places: the nearest one to where the pointer is
        const sPoint = points.reduce<SeriesPoint | undefined>(
            (aBest, aPoint) => (!aBest || Math.abs(aPoint.at - sAt) < Math.abs(aBest.at - sAt) ? aPoint : aBest),
            undefined,
        );
        const sLine = document.createElement('div');
        const sMark = document.createElement('i');
        sMark.style.background = aColors[i];
        const sNumber = document.createElement('b');
        sNumber.textContent =
            sPoint?.value === null || !sPoint
                ? i18n.t('workspace.catalog.no-value.label')
                : `${formatValue(sPoint.value)}${sPoint.low !== undefined ? ` (${valueRange(sPoint.low, sPoint.high)})` : ''}`;
        const sName = document.createElement('span');
        sName.textContent = seriesLabel({ name, dashed });
        sLine.append(sMark, sNumber, sName);
        sBox.append(sLine);
    });
    return sBox;
};

/** A round value on an axis: 2.5, not 2.50. */
const tickText = (aValue: number) => (Math.abs(aValue) >= 1e9 ? aValue.toExponential(2) : aValue.toLocaleString('en-US', { maximumSignificantDigits: 6 }));

export const seriesChartOption = (aSeries: readonly ChartSeries[], aRange: CatalogRange, aAxis: CatalogAxis['kind'], aIsLow = false) => {
    const sText = resolveEchartsColor('var(--neo-text-muted, #818181)', '#818181');
    const sPointer = resolveEchartsColor('var(--neo-text-tertiary, #a3a3a3)', '#a3a3a3');
    const sWell = resolveEchartsColor('var(--neo-bg-well, #141414)', '#141414');
    const sAxisLine = resolveEchartsColor('var(--neo-border-color-default, rgba(255, 255, 255, 0.13))', 'rgba(255, 255, 255, 0.13)');
    const sGrid = resolveEchartsColor('color-mix(in srgb, var(--neo-border-color-default, rgba(255, 255, 255, 0.13)) 46%, transparent)', 'rgba(255, 255, 255, 0.06)');
    const sColors = aSeries.map(({ color }) => resolveEchartsColor(color, '#4199ff'));
    let sLow = Infinity;
    let sHigh = -Infinity;
    for (const { points } of aSeries)
        for (const { value, low, high } of points) {
            if (value === null) continue;
            sLow = Math.min(sLow, low ?? value);
            sHigh = Math.max(sHigh, high ?? value);
        }
    const sAxisText = { color: sText, fontSize: 11, hideOverlap: true };
    const sIsOnly = aSeries.length === 1;
    // the message holds the date letters bare (`MMM d`), since braces in a message are read as its variables
    const sDay = i18n.t('workspace.monitor.axis-day.label').replace(/M+|d/g, '{$&}');
    return {
        animation: false,
        grid: GRID,
        xAxis: {
            type: aAxis === 'time' ? 'time' : 'value',
            min: aRange[0],
            max: aRange[1],
            axisLine: { lineStyle: { color: sAxisLine }, onZero: false },
            axisTick: { length: 4, lineStyle: { color: sAxisLine } },
            splitLine: { show: false },
            axisLabel:
                aAxis === 'time'
                    ? {
                          ...sAxisText,
                          formatter: {
                              year: '{yyyy}',
                              month: sDay,
                              day: sDay,
                              hour: '{HH}:{mm}',
                              minute: '{HH}:{mm}',
                              second: '{HH}:{mm}:{ss}',
                              millisecond: '{mm}:{ss}.{SSS}',
                          },
                      }
                    : { ...sAxisText, showMinLabel: true, formatter: tickText },
        },
        yAxis: {
            type: 'value',
            ...(sLow <= sHigh ? valueAxis(sLow, sHigh) : { min: 0, max: 1 }),
            splitNumber: aIsLow ? 2 : 4,
            // the edges are not round values: nothing is drawn at them
            axisLabel: { ...sAxisText, showMinLabel: false, showMaxLabel: false, formatter: tickText },
            splitLine: { lineStyle: { color: sGrid }, showMinLine: false, showMaxLine: false },
        },
        tooltip: {
            trigger: 'axis',
            confine: true,
            // the box is the formatter's (.tip)
            padding: 0,
            backgroundColor: 'transparent',
            borderWidth: 0,
            extraCssText: 'box-shadow: none',
            axisPointer: { type: 'line', lineStyle: { color: sPointer, type: 'solid', opacity: 1 } },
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
                              areaStyle: { color: faint(sColors[i]) },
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
                    lineStyle: { color: sColors[i], width: 2, type: dashed ? [4, 3] : 'solid' },
                    itemStyle: { color: sColors[i], borderColor: sWell, borderWidth: 2 },
                    emphasis: { scale: false, lineStyle: { width: 2 } },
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
