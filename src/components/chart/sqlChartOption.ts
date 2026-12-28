import i18n from '@/i18n';
import { APP_CHART_LINE, resolveEchartsColor } from '@/design-system/theme';
import { roundTicks } from '@/components/screens/catalog/valueTicks';
import { numberText, type ChartData, type ChartSeries, type ChartShape } from './sqlChart';

/** The plot's place in the chart's box. */
export const GRID = { left: 48, right: 16, top: 12, bottom: 26 };

/** About how many steps the vertical axis is cut in. */
const VALUE_STEPS = 4;

const faint = (aColor: string, aAlpha: number) =>
    `rgba(${[1, 3, 5].map((i) => parseInt(aColor.slice(i, i + 2), 16)).join(', ')}, ${aAlpha})`;

const two = (aNumber: number, aSize = 2) => String(aNumber).padStart(aSize, '0');
/** The time as the axis holds it (`wallTime`), to the millisecond when it has one. */
export const timeText = (aAt: number): string => {
    const sDate = new Date(aAt);
    const sMillis = sDate.getUTCMilliseconds();
    return `${sDate.getUTCFullYear()}-${two(sDate.getUTCMonth() + 1)}-${two(sDate.getUTCDate())} ${two(sDate.getUTCHours())}:${two(sDate.getUTCMinutes())}:${two(sDate.getUTCSeconds())}${sMillis ? `.${two(sMillis, 3)}` : ''}`;
};

/** A series' value where the pointer is. Two tags are seldom written at the very same time, so a time takes the nearest one within `aReach`. */
export const valueNear = (aPoints: ChartSeries['points'], aAt: number, aReach: number): number | null | undefined => {
    let sBest: ChartSeries['points'][number] | undefined;
    for (const sPoint of aPoints) if (!sBest || Math.abs(sPoint[0] - aAt) < Math.abs(sBest[0] - aAt)) sBest = sPoint;
    return sBest && Math.abs(sBest[0] - aAt) <= aReach ? sBest[1] : undefined;
};

/** Elements, not markup: a name can hold any text. */
const tooltip = (aSeries: readonly ChartSeries[], aCategories: readonly string[] | undefined, aReach: number) => (aParams: any) => {
    const sAt = Number((Array.isArray(aParams) ? aParams[0] : aParams)?.value?.[0]);
    const sBox = document.createElement('div');
    sBox.append(aCategories ? (aCategories[sAt] ?? '') : timeText(sAt));
    for (const { name, color, points } of aSeries) {
        const sValue = valueNear(points, sAt, aReach);
        if (sValue === undefined) continue;
        const sLine = document.createElement('div');
        const sMark = document.createElement('i');
        sMark.style.cssText = `display:inline-block;width:8px;height:8px;margin-right:6px;border-radius:2px;background:${color}`;
        const sName = document.createElement('span');
        sName.style.cssText = 'display:inline-block;max-width:260px;overflow:hidden;text-overflow:ellipsis;vertical-align:bottom;white-space:nowrap';
        sName.textContent = name;
        const sNumber = document.createElement('b');
        sNumber.style.cssText = 'font-weight:500;margin-left:8px';
        sNumber.textContent = sValue === null ? 'NULL' : numberText(sValue);
        sLine.append(sMark, sName, sNumber);
        sBox.append(sLine);
    }
    return sBox;
};

/** Bars stand side by side while each can be 2px wide; past that they share one place. */
export const barLayout = (aSeries: readonly ChartSeries[], aPlaces: number | undefined, aWidth: number) => {
    const sAts = aPlaces === undefined ? [...new Set(aSeries.flatMap(({ points }) => points.map(([aAt]) => aAt)))].sort((a, b) => a - b) : [];
    const sCount = aPlaces ?? sAts.length;
    const sSpan = sCount > 1 ? sAts[sAts.length - 1] - sAts[0] : 0;
    let sNearest = Infinity;
    for (let i = 1; i < sAts.length; i += 1) sNearest = Math.min(sNearest, sAts[i] - sAts[i - 1]);
    const sRoom = Math.max(1, aWidth - GRID.left - GRID.right);
    const sEach = sRoom / Math.max(1, sCount);
    // times can stand closer together than their share of the width
    const sSlot = aPlaces !== undefined || !sSpan ? sEach : Math.min(sEach, (sRoom * sNearest) / sSpan);
    const sWidth = (sSlot * 0.66) / Math.max(1, aSeries.length);
    const isShared = aSeries.length > 1 && sWidth < 2;
    return {
        isShared,
        barWidth: isShared || aSeries.length === 1 ? Math.min(40, Math.max(1, sEach * (sEach < 4 ? 1 : 0.66))) : Math.min(40, sWidth),
        /** Half a place at either end of a time axis, so its first and last bars are whole. */
        edge: aPlaces === undefined ? (sSpan ? sSpan / (sCount - 1) / 2 : 30_000) : 0,
    };
};

export const sqlChartOption = ({ series: aSeries, categories }: Pick<ChartData, 'series' | 'categories'>, aShape: ChartShape, aWidth: number) => {
    // a canvas takes no var()
    const series = aSeries.map((aOne) => ({ ...aOne, color: resolveEchartsColor(aOne.color, /#\w{6}/.exec(aOne.color)?.[0] ?? '#6f93ff') }));
    const sText = resolveEchartsColor('var(--neo-text-tertiary, #a3a3a3)', '#a3a3a3');
    const sGrid = resolveEchartsColor(APP_CHART_LINE, '#323333');
    const sAxisText = { color: sText, fontSize: 11, hideOverlap: true };
    const sLine = { lineStyle: { color: sGrid } };
    let sFrom = Infinity;
    let sTo = -Infinity;
    if (!categories)
        for (const { points } of series)
            for (const [sAt] of points) {
                sFrom = Math.min(sFrom, sAt);
                sTo = Math.max(sTo, sAt);
            }
    const sBars = aShape === 'bar' ? barLayout(series, categories?.length, aWidth) : undefined;
    const sEdge = sBars?.edge ?? (sFrom === sTo ? 30_000 : 0);
    // the message holds the date letters bare (`MMM d`), since braces in a message are read as its variables
    const sDay = i18n.t('workspace.monitor.axis-day.label').replace(/M+|d/g, '{$&}');
    const drawn = ({ name, color, points }: ChartSeries): object[] => {
        const isAlone = (i: number) => (points[i - 1]?.[1] ?? null) === null && (points[i + 1]?.[1] ?? null) === null;
        const sLineOf = { name, type: 'line', data: points, lineStyle: { color, width: 2 }, itemStyle: { color }, emphasis: { disabled: true } };
        if (aShape === 'dot') return [{ name, type: 'scatter', data: points, symbolSize: 4, itemStyle: { color }, emphasis: { disabled: true } }];
        if (!sBars)
            return [
                {
                    ...sLineOf,
                    // a value with nothing on either side has no line to be on
                    symbol: 'circle',
                    showAllSymbol: true,
                    symbolSize: (_: unknown, { dataIndex }: { dataIndex: number }) => (isAlone(dataIndex) ? 4 : 0),
                },
            ];
        const sBar = { name, type: 'bar', data: points, barWidth: sBars.barWidth, emphasis: { disabled: true } };
        if (!sBars.isShared) return [{ ...sBar, barGap: '5%', itemStyle: { color } }];
        // pale bodies in one place, so none hides another, and each one's end drawn in full
        return [
            { ...sBar, barGap: '-100%', itemStyle: { color: faint(color, series.length > 3 ? 0.48 / series.length : 0.16) } },
            { ...sLineOf, step: 'middle', symbol: 'none' },
        ];
    };
    const sValues = series.flatMap(({ points }) => points.flatMap(([, aValue]) => (aValue === null ? [] : [aValue]))).concat(aShape === 'bar' ? 0 : []);
    const [sLow, sHigh] = sValues.reduce(([aLow, aHigh], aValue) => [Math.min(aLow, aValue), Math.max(aHigh, aValue)], [Infinity, -Infinity]);
    return {
        animation: false,
        // the times are the zone's clock held as UTC (`wallTime`)
        useUTC: true,
        grid: GRID,
        xAxis: {
            ...(categories ? { type: 'category', data: categories, boundaryGap: aShape === 'bar' } : { type: 'time', min: sFrom - sEdge, max: sTo + sEdge }),
            axisLine: { ...sLine, onZero: false },
            axisTick: sLine,
            splitLine: { show: false },
            axisLabel: categories
                ? { ...sAxisText, width: 120, overflow: 'truncate' }
                : {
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
                  },
        },
        yAxis: {
            type: 'value',
            // a bar is measured from zero
            scale: aShape !== 'bar',
            splitNumber: VALUE_STEPS,
            axisLabel: { ...sAxisText, formatter: sLow <= sHigh ? roundTicks(sLow, sHigh, VALUE_STEPS) : roundTicks(0, 1, VALUE_STEPS) },
            splitLine: sLine,
        },
        tooltip: {
            trigger: 'axis',
            confine: true,
            backgroundColor: resolveEchartsColor('var(--neo-tooltip-bg, #222222)', '#222222'),
            borderColor: resolveEchartsColor('var(--neo-tooltip-border, transparent)', 'transparent'),
            textStyle: { color: resolveEchartsColor('var(--neo-tooltip-text, #ffffff)', '#ffffff'), fontSize: 12 },
            axisPointer: { type: 'line', lineStyle: { color: sText, type: 'solid', opacity: 0.6 } },
            formatter: tooltip(series, categories, categories ? 0 : (sTo - sFrom) / 100),
        },
        series: series.flatMap(drawn),
    };
};
