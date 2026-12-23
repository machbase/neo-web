import i18n from '@/i18n';
import { APP_CHART_LINE, resolveEchartsColor } from '@/design-system/theme';
import type { CatalogAxis, CatalogRange } from '@/api/repository/catalog';
import { ChartSeriesColorList } from '@/utils/constants';
import { formatPlace, formatValue, valueAxis, valueRange, type SeriesPoint } from './catalogModel';

/** The plot's place in the chart's box; a drag over it is measured from these too. */
export const GRID = { left: 48, right: 16, top: 12, bottom: 26 };

/** A tag's colour, by its place among the picked ones. */
export const TAG_COLORS = [
    'var(--neo-accent-text, #4199ff)',
    'var(--neo-success-fill, #009688)',
    'var(--neo-warning-main, #d67f00)',
    ChartSeriesColorList[7],
] as const;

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
              .join(', ')}, 0.2)`
        : aColor;
};

/** Elements, not markup: a tag's name can hold any text. */
const tooltip = (aSeries: readonly ChartSeries[], aColors: readonly string[], aAxis: CatalogAxis['kind']) => (aParams: any) => {
    const sAt = Number((Array.isArray(aParams) ? aParams[0] : aParams)?.axisValue);
    const sBox = document.createElement('div');
    sBox.append(formatPlace(aAxis, sAt));
    aSeries.forEach(({ name, dashed, points }, i) => {
        // each tag has its own places: the nearest one to where the pointer is
        const sPoint = points.reduce<SeriesPoint | undefined>(
            (aBest, aPoint) => (!aBest || Math.abs(aPoint.at - sAt) < Math.abs(aBest.at - sAt) ? aPoint : aBest),
            undefined,
        );
        const sLine = document.createElement('div');
        const sDot = document.createElement('i');
        sDot.style.cssText = `display:inline-block;width:8px;height:8px;margin-right:6px;border-radius:2px;background:${aColors[i]}`;
        const sNumber = document.createElement('b');
        sNumber.style.cssText = 'font-weight:500;margin-left:8px';
        sNumber.textContent =
            sPoint?.value === null || !sPoint
                ? i18n.t('workspace.catalog.no-value.label')
                : `${formatValue(sPoint.value)}${sPoint.low !== undefined ? ` (${valueRange(sPoint.low, sPoint.high)})` : ''}`;
        const sName = document.createElement('span');
        sName.style.cssText = 'display:inline-block;max-width:260px;overflow:hidden;text-overflow:ellipsis;vertical-align:bottom;white-space:nowrap';
        sName.textContent = seriesLabel({ name, dashed });
        sLine.append(sDot, sName, sNumber);
        sBox.append(sLine);
    });
    return sBox;
};

/** A round value on an axis: 2.5, not 2.50. */
const tickText = (aValue: number) => (Math.abs(aValue) >= 1e9 ? aValue.toExponential(2) : aValue.toLocaleString('en-US', { maximumSignificantDigits: 6 }));

export const seriesChartOption = (aSeries: readonly ChartSeries[], aRange: CatalogRange, aAxis: CatalogAxis['kind'], aIsLow = false) => {
    const sText = resolveEchartsColor('var(--neo-text-tertiary, #a3a3a3)', '#a3a3a3');
    const sGrid = resolveEchartsColor(APP_CHART_LINE, '#323333');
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
    const sLine = { lineStyle: { color: sGrid } };
    // the message holds the date letters bare (`MMM d`), since braces in a message are read as its variables
    const sDay = i18n.t('workspace.monitor.axis-day.label').replace(/M+|d/g, '{$&}');
    return {
        animation: false,
        grid: GRID,
        xAxis: {
            type: aAxis === 'time' ? 'time' : 'value',
            min: aRange[0],
            max: aRange[1],
            axisLine: { ...sLine, onZero: false },
            axisTick: sLine,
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
            splitLine: { ...sLine, showMinLine: false, showMaxLine: false },
        },
        tooltip: {
            trigger: 'axis',
            confine: true,
            backgroundColor: resolveEchartsColor('var(--neo-tooltip-bg, #222222)', '#222222'),
            borderColor: resolveEchartsColor('var(--neo-tooltip-border, transparent)', 'transparent'),
            textStyle: { color: resolveEchartsColor('var(--neo-tooltip-text, #ffffff)', '#ffffff'), fontSize: 12 },
            axisPointer: { type: 'line', lineStyle: { color: sText, type: 'solid', opacity: 0.6 } },
            formatter: tooltip(aSeries, sColors, aAxis),
        },
        series: aSeries.flatMap(({ name, points, dashed }, i) => {
            const sBand = { type: 'line', stack: `band-${i}`, stackStrategy: 'all', symbol: 'none', silent: true, lineStyle: { opacity: 0 } };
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
                    // a value with nothing on either side has no line to be on
                    symbol: 'circle',
                    showAllSymbol: true,
                    symbolSize: (_: unknown, { dataIndex }: { dataIndex: number }) => (isAlone(dataIndex) ? 4 : 0),
                    lineStyle: { color: sColors[i], width: 1.5, type: dashed ? 'dashed' : 'solid', opacity: dashed ? 0.7 : 1 },
                    itemStyle: { color: sColors[i] },
                    emphasis: { disabled: true },
                    data: points.map(({ at, value }) => [at, value]),
                },
            ];
        }),
    };
};
