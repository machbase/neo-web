import type { EChartsType } from 'echarts';
import { resolveEchartsColor } from '@/design-system/theme';
import { formatValue } from '../catalog/catalogModel';
import type { SeriesValue } from './ChartCard';

// How a dashboard's panel is drawn in My workspace (#1610): its name, unit and values stand over the chart, so the
// chart leaves its own title and legend out and fills the room they had. A panel in the dark chart theme takes the
// screen's ground and its quiet axes; one in another theme keeps the look it was saved with.

const list = (aValue: unknown): any[] => (Array.isArray(aValue) ? aValue : aValue ? [aValue] : []);

/** The kinds whose series are lines over the values' own axes. The others say what they stand at themselves. */
export const hasValues = (aType: string) => ['Line', 'Bar', 'Scatter', 'Adv scatter'].includes(aType);

/** The page's own. */
const FONT = 'Pretendard, sans-serif';
/** The room for the axes' names, and for the slider that looks closer. */
const EDGE = 8;
/** Half a clock time: the last one stands at the chart's end. */
const LAST_LABEL_ROOM = 16;
const NAME_ROOM = 26;
const SLIDER_ROOM = 44;

/** The axes of a chart in the well: the lines of the data are the ones to see. */
export const quietAxis = (aAxis: any) => {
    const sText = resolveEchartsColor('var(--neo-text-muted, #818181)', '#818181');
    const sLine = { lineStyle: { color: resolveEchartsColor('var(--neo-border-color-default, rgba(255, 255, 255, 0.13))', 'rgba(255, 255, 255, 0.13)') } };
    const sGrid = resolveEchartsColor('color-mix(in srgb, var(--neo-border-color-default, rgba(255, 255, 255, 0.13)) 46%, transparent)', 'rgba(255, 255, 255, 0.06)');
    return {
        ...aAxis,
        // a time axis writes a round hour in bold
        axisLabel: { ...aAxis.axisLabel, color: sText, fontFamily: FONT, fontSize: 11, hideOverlap: true, rich: { primary: { color: sText, fontWeight: 'normal' } } },
        axisLine: { ...aAxis.axisLine, ...sLine },
        axisTick: { ...aAxis.axisTick, ...sLine },
        splitLine: { ...aAxis.splitLine, lineStyle: { color: sGrid } },
        nameTextStyle: { ...aAxis.nameTextStyle, color: sText, fontFamily: FONT, fontSize: 11 },
    };
};

/** A dot where a line ends: the value told over the chart. A line alone has a larger one; the well around it keeps it off the lines. */
export const endPoint = (aColor: string, aIsAlone: boolean, aIsInWell = true) => ({
    silent: true,
    animation: false,
    symbol: 'circle',
    symbolSize: aIsAlone ? 8 : 6,
    label: { show: false },
    itemStyle: { color: aColor, borderColor: resolveEchartsColor('var(--neo-bg-well, #141414)', '#141414'), borderWidth: aIsInWell ? (aIsAlone ? 2 : 1.5) : 0 },
    data: [{ type: 'max', valueDim: 'x' }],
});

const least = (aSaved: unknown, aMost: number) => Math.min(Number(aSaved) || aMost, aMost);
/** A gauge's words have sizes of their own: here it is lower than on its dashboard, and they would cover each other. */
const smallGauge = (aSeries: any) => ({
    ...aSeries,
    center: ['50%', '56%'],
    radius: '96%',
    axisLabel: { ...aSeries.axisLabel, distance: least(aSeries.axisLabel?.distance, 12), fontSize: 10 },
    anchor: { ...aSeries.anchor, size: least(aSeries.anchor?.size, 12), itemStyle: { ...aSeries.anchor?.itemStyle, borderWidth: 4 } },
    detail: { ...aSeries.detail, fontSize: least(aSeries.detail?.fontSize, 24) },
});

/** The panel's chart option as it is drawn here. */
export const previewOption = (aPanel: any, aOption: any): any => {
    const sType: string = aPanel.type;
    const sOption = { ...aOption, title: { ...aOption.title, show: false } };
    const sHasAxes = !!(aOption.xAxis && aOption.yAxis);
    // a pie's parts have their names beside them, and its legend would lie over it
    const sIsNamed = sType === 'Pie' && list(aOption.series).every(({ label }) => label?.show !== false);
    if (hasValues(sType) || sIsNamed) sOption.legend = { ...aOption.legend, show: false };
    if (sType === 'Text') sOption.grid = { ...aOption.grid, top: EDGE };
    else if (sHasAxes)
        sOption.grid = {
            containLabel: true,
            left: EDGE,
            right: list(aOption.xAxis).some(({ name }) => name) ? aOption.grid?.right : LAST_LABEL_ROOM,
            top: list(aOption.yAxis).some(({ name }) => name) ? NAME_ROOM : EDGE,
            bottom: aOption.dataZoom ? SLIDER_ROOM : 0,
        };
    // one on top of another ends elsewhere than at its value
    if (sType === 'Gauge') sOption.series = list(aOption.series).map(smallGauge);
    if (sType === 'Line' && sHasAxes) {
        const sSeries = list(aOption.series);
        sOption.series = sSeries.map((aSeries) =>
            aSeries.stack ? aSeries : { ...aSeries, markPoint: endPoint(aSeries.color, sSeries.length === 1, aPanel.theme === 'dark') },
        );
    }
    if (aPanel.theme !== 'dark') return sOption;
    sOption.backgroundColor = 'transparent';
    sOption.textStyle = { ...aOption.textStyle, fontFamily: FONT };
    if (sHasAxes && sType !== 'Text') {
        sOption.xAxis = list(aOption.xAxis).map(quietAxis);
        sOption.yAxis = list(aOption.yAxis).map(quietAxis);
    }
    if (sType === 'Gauge') {
        const color = resolveEchartsColor('var(--neo-text-primary, #f1f1f1)', '#f1f1f1');
        sOption.series = sOption.series.map((aSeries: any) => ({ ...aSeries, detail: { ...aSeries.detail, color } }));
    }
    return sOption;
};

/** An analysis' chart as the others here are drawn: its lines end in a dot, and its axes are quiet. Over the plot of a low one stands where it is highest (studio/Studio: .largest). */
export const quietChart = (aOption: any, aIsLow: boolean): any => {
    const isLine = (aSeries: any) => !aSeries.stack;
    const sLines = aOption.series.filter(isLine).length;
    return {
        ...aOption,
        grid: { ...aOption.grid, top: aIsLow ? 22 : 16, bottom: 28 },
        xAxis: { ...quietAxis(aOption.xAxis), splitLine: { show: false } },
        yAxis: quietAxis(aOption.yAxis),
        series: aOption.series.map((aSeries: any) =>
            isLine(aSeries)
                ? { ...aSeries, lineStyle: { ...aSeries.lineStyle, width: 2 }, markPoint: endPoint(aSeries.itemStyle.color, sLines === 1) }
                : aSeries,
        ),
    };
};

const isPlain = (aUnit: any) => !aUnit?.outFormat || aUnit.outFormat === 'percent' || aUnit.outFormat === 'temperature';

/** The unit all of the panel's values are in; one that grows with the value (kB, MB) is told with it. */
export const panelUnit = ({ type, yAxisOptions }: any): string | undefined => {
    if (!hasValues(type) || type === 'Adv scatter') return undefined;
    const sUnits = new Set(list(yAxisOptions).map(({ unit }) => (isPlain(unit) ? (unit?.suffix ?? '').trim() : '')));
    return sUnits.size === 1 ? [...sUnits][0] || undefined : undefined;
};

/** A value as the axis writes it, without the unit that is told already. With `aIsExact` its digits were chosen for it; else there are no more than are read. */
export const valueText = (aValue: number | undefined, aWrite: unknown, aUnit?: string, aIsExact?: boolean): string => {
    if (aValue === undefined) return formatValue(undefined);
    let sText: unknown;
    try {
        sText = typeof aWrite === 'function' ? aWrite(aValue) : undefined;
    } catch {
        // a formatter saved with the panel
    }
    if (typeof sText !== 'string' && typeof sText !== 'number') return formatValue(aValue);
    let sWritten = String(sText).trim();
    if (aUnit && sWritten.endsWith(aUnit)) sWritten = sWritten.slice(0, -aUnit.length).trim();
    return aIsExact ? sWritten : sWritten.replace(/^-?\d+(\.\d+)?(e[+-]?\d+)?(?=$|\s|[^\d.:])/i, (aNumber) => formatValue(Number(aNumber)));
};

const lastOf = (aSeries: any): number | undefined => {
    const sData = aSeries.getRawData();
    const sDimension = sData.mapDimension('y') ?? sData.mapDimension('radius');
    if (!sDimension) return undefined;
    for (let i = sData.count() - 1; i >= 0; i--) {
        const sValue = sData.get(sDimension, i);
        if (Number.isFinite(sValue)) return sValue;
    }
    return undefined;
};

/** Where the chart's series stand at its end, in their colors. */
export const chartValues = (aChart: EChartsType, aPanel: any): SeriesValue[] => {
    // what the chart holds after its values came: the option it was given has none of them
    const sModel = (aChart as any).getModel?.();
    const sValues: SeriesValue[] = [];
    const sUnit = panelUnit(aPanel);
    sModel?.eachSeries((aSeries: any) => {
        const sColor = aSeries.get('color');
        const sAt = aSeries.get('yAxisIndex') ?? 0;
        const sIsExact = Number.isFinite(parseInt(aPanel.yAxisOptions?.[sAt]?.label?.decimals));
        sValues.push({
            name: aSeries.name,
            color: typeof sColor === 'string' ? sColor : 'currentColor',
            text:
                aPanel.type === 'Adv scatter'
                    ? undefined
                    : valueText(lastOf(aSeries), sModel.getComponent('yAxis', sAt)?.get(['axisLabel', 'formatter']), sUnit, sIsExact),
        });
    });
    return sValues;
};
