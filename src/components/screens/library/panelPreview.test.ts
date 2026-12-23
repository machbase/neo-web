import { init } from 'echarts';
import { mapFetchResultToChartData } from '@/components/tagAnalyzer/chart/chartData';
import { createPanelChartPresentation } from '@/components/tagAnalyzer/panel/panelChartPresentation';
import { createNewPanelInfo } from '@/components/tagAnalyzer/panel/panelModel';
import { createPanelSeriesDefinition, PanelSeriesCalculationMode } from '@/components/tagAnalyzer/seriesModel';
import { seriesChartOption } from '../catalog/seriesOption';
import { chartValues, panelUnit, previewOption, quietChart, valueText } from './panelPreview';
import { tazPreviewOption } from './TazCharts';

const AXES = { xAxis: [{ type: 'time', axisLabel: { color: 'white' } }], yAxis: [{ type: 'value' }], grid: { top: 80, right: 40 }, legend: { show: true } };
const line = (aName: string, aData: number[][], aMore = {}) => ({ type: 'line', name: aName, color: '#123456', data: aData, ...aMore });

describe('a panel in My workspace', () => {
    it('leaves out the title and legend that stand over it, and marks where its lines end', () => {
        const sOption = previewOption(
            { type: 'Line', theme: 'dark' },
            { ...AXES, title: { text: 'CPU', show: true }, series: [line('a', []), line('b', [], { stack: 'x' })] },
        );
        expect(sOption).toMatchObject({ title: { show: false }, legend: { show: false }, backgroundColor: 'transparent' });
        expect(sOption.grid.top).toBeLessThan(AXES.grid.top);
        expect(sOption.xAxis[0].axisLabel.color).not.toBe('white');
        expect(sOption.series.map(({ markPoint }: any) => markPoint?.itemStyle.color)).toEqual(['#123456', undefined]);
    });

    it('keeps the look of a panel saved in another chart theme', () => {
        const sOption = previewOption({ type: 'Line', theme: 'vintage' }, { ...AXES, backgroundColor: 'beige', series: [line('a', [])] });
        expect(sOption).toMatchObject({ backgroundColor: 'beige', xAxis: AXES.xAxis, yAxis: AXES.yAxis });
    });

    it("keeps a pie's legend only where its parts are not named", () => {
        const legend = (aLabel?: object) =>
            previewOption({ type: 'Pie', theme: 'dark' }, { legend: { show: true }, series: [{ type: 'pie', label: aLabel }] }).legend.show;
        expect(legend()).toBe(false);
        expect(legend({ show: false })).toBe(true);
    });

    it("makes a gauge's words no larger than they were", () => {
        const gauge = (aFontSize: number) =>
            previewOption({ type: 'Gauge', theme: 'dark' }, { series: [{ type: 'gauge', detail: { fontSize: aFontSize } }] }).series[0].detail.fontSize;
        expect([gauge(60), gauge(10)]).toEqual([24, 10]);
    });

    it('tells the unit once, where all of its values are in it', () => {
        const unit = (...aUnits: object[]) => panelUnit({ type: 'Line', yAxisOptions: aUnits.map((aUnit) => ({ unit: aUnit })) });
        expect(unit({ suffix: ' %' })).toBe('%');
        expect(unit({ suffix: '%' }, { suffix: 'V' })).toBeUndefined();
        // kB, MB, GB: it goes with the value
        expect(unit({ suffix: 'B', outFormat: 'bytes' })).toBeUndefined();
        expect(panelUnit({ type: 'Gauge', yAxisOptions: [{ unit: { suffix: '%' } }] })).toBeUndefined();
    });

    it('writes a value as its axis does, with no more digits than are read', () => {
        const write = (aValue: number) => `${aValue} %`;
        expect(valueText(25.8312345, write, '%')).toBe('25.83');
        expect(valueText(25.8312345, write)).toBe('25.83 %');
        expect(valueText(25.5, (aValue: number) => aValue.toFixed(3), undefined, true)).toBe('25.500');
        // a duration is not a number with a unit
        expect(valueText(75, () => '01:15')).toBe('01:15');
        expect(valueText(3, () => undefined)).toBe('3');
        expect(valueText(undefined, write, '%')).toBe(valueText(undefined, undefined));
    });

    it('reads where the series of the drawn chart stand', () => {
        const sChart = init(null, null, { renderer: 'svg', ssr: true, width: 400, height: 200 });
        const sPanel = { type: 'Line', yAxisOptions: [{ unit: { suffix: '%' } }] };
        sChart.setOption({
            xAxis: { type: 'time' },
            yAxis: { type: 'value', axisLabel: { formatter: (aValue: number) => `${aValue} %` } },
            series: [
                line('a', [
                    [1, 10],
                    [2, 20.126],
                ]),
                line('b', [
                    [1, 7],
                    [2, NaN],
                ]),
                line('none', []),
            ] as any,
        });
        expect(chartValues(sChart, sPanel)).toEqual([
            { name: 'a', color: '#123456', text: '20.13' },
            { name: 'b', color: '#123456', text: '7' },
            { name: 'none', color: '#123456', text: valueText(undefined, undefined) },
        ]);
        sChart.dispose();
    });
});

it("marks where an analysis' lines end, larger for one alone, and leaves room over a low plot", () => {
    const series = (aName: string) => ({ name: aName, color: '#123456', points: [{ at: 1, value: 2, low: 1, high: 3 }] });
    const drawn = (aNames: string[], aIsLow = false) => quietChart(seriesChartOption(aNames.map(series), [0, 2], 'time', aIsLow), aIsLow);
    const sizes = (aOption: any) => aOption.series.map(({ markPoint }: any) => markPoint?.symbolSize);
    // each line stands on the two that draw its band
    expect(sizes(drawn(['a']))).toEqual([undefined, undefined, 8]);
    expect(sizes(drawn(['a', 'b']))).toEqual([undefined, undefined, 6, undefined, undefined, 6]);
    expect(drawn(['a'], true).grid.top).toBeGreaterThan(drawn(['a']).grid.top);
});

it("draws an analyzer's chart without its navigator, legend and zoom", () => {
    const sPanel = createNewPanelInfo(
        ['first', 'second'].map((key) =>
            createPanelSeriesDefinition({
                key,
                table: 'TEST',
                tagName: key,
                calculationMode: PanelSeriesCalculationMode.Average,
                columns: { name: 'NAME', time: 'TIME', value: 'VALUE', timeBaseTime: true, timeType: 6 },
            }),
        ),
        'Chart',
        'Line',
    );
    const chartData = mapFetchResultToChartData(
        sPanel.query.tagSet.map(({ key }) => ({
            seriesKey: key,
            data: [
                [0, 2],
                [20, 4],
            ] as [number, number][],
        })),
        sPanel.query.tagSet,
        false,
    );
    const sRange = { start: 0, end: 20 };
    const sOption: any = tazPreviewOption(
        createPanelChartPresentation(sPanel),
        { chartData, navigatorChartData: [] },
        { mainRange: sRange, navigatorRange: sRange },
    );
    for (const aPart of ['legend', 'brush', 'toolbox', 'dataZoom']) expect(sOption[aPart]).toBeUndefined();
    expect(sOption.series.every(({ xAxisIndex }: any) => !xAxisIndex)).toBe(true);
    expect(sOption.series.filter(({ markPoint }: any) => markPoint)).toHaveLength(2);
    expect(sOption.yAxis).toHaveLength(2);
    // every part still points at an axis that is there
    const sChart = init(null, null, { renderer: 'svg', ssr: true, width: 400, height: 200 });
    sChart.setOption(sOption);
    expect(sChart.renderToSVGString()).toContain('<svg');
    sChart.dispose();
});
