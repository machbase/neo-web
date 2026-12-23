import { init } from 'echarts';
import i18n from '@/i18n';
import { seriesChartOption } from './seriesOption';

const days = () => {
    const { month, day } = (seriesChartOption([], [0, 1], 'time').xAxis.axisLabel as any).formatter;
    return [month, day];
};

it('writes the days on the time axis in the language shown', async () => {
    expect(days()).toEqual(['{MMM} {d}', '{MMM} {d}']);
    try {
        await i18n.changeLanguage('ko');
        expect(days()).toEqual(['{M}월 {d}일', '{M}월 {d}일']);
        await i18n.changeLanguage('ja');
        expect(days()[1]).toBe('{M}月{d}日');
        await i18n.changeLanguage('zh');
        expect(days()[1]).toBe('{M}月{d}日');
    } finally {
        await i18n.changeLanguage('en');
    }
});

describe('the lines', () => {
    const point = (at: number, value: number | null) => ({ at, value });
    const dots = (aSeries: Parameters<typeof seriesChartOption>[0]) =>
        (seriesChartOption(aSeries, [0, 9], 'time').series as any[]).filter(({ type }) => type === 'scatter').map(({ data }) => data.map(({ value, symbolSize }: any) => [value[0], symbolSize]));

    it('end in a dot, larger on the only one, and mark the values with none on either side', () => {
        const sPoints = [point(1, 1), point(2, null), point(3, 3), point(4, 4), point(5, null)];
        expect(dots([{ name: 'a', color: '#6f93ff', points: sPoints }])).toEqual([
            [
                [1, 4],
                [4, 8],
            ],
        ]);
        expect(dots(['a', 'b'].map((name) => ({ name, color: '#6f93ff', points: [point(1, 1), point(2, 2)] })))).toEqual([[[2, 6]], [[2, 6]]]);
        expect(dots([{ name: 'a', color: '#6f93ff', points: [] }])).toEqual([[]]);
    });

    it('of an earlier time are broken', () => {
        const [sLine] = seriesChartOption([{ name: 'a', color: '#6f93ff', dashed: true, points: [point(1, 1)] }], [0, 9], 'time').series as any[];
        expect(sLine.lineStyle.type).toEqual([4, 3]);
    });
});

describe('the vertical axis', () => {
    /** What ECharts itself draws there: every label but the edges, which are not round. */
    const drawn = (aLow: number, aHigh: number, aIsLow = false) => {
        const sOption: any = seriesChartOption([{ name: 'a', color: '#6f93ff', points: [{ at: 1, value: aLow }, { at: 2, value: aHigh }] }], [0, 9], 'time', aIsLow);
        const sChart = init(null as any, undefined, { renderer: 'svg', ssr: true, width: 600, height: 300 });
        sChart.setOption(sOption);
        const sLabels = (sChart as any).getModel().getComponent('yAxis').axis.getViewLabels() as { formattedLabel: string }[];
        sChart.dispose();
        return { texts: sLabels.slice(1, -1).map(({ formattedLabel }) => formattedLabel), size: sOption.yAxis.axisLabel.show ? sOption.yAxis.axisLabel.fontSize : 0 };
    };

    it.each<[string, number, number, string[], number]>([
        ['whole numbers', 65_000, 104_000, ['70,000', '80,000', '90,000', '100,000'], 11],
        ['below zero', -12_500, -1_000, ['-12,000', '-9,000', '-6,000', '-3,000'], 11],
        ['close together in the millions, whole', 1_234_544, 1_234_584, ['1,234,550', '1,234,560', '1,234,570', '1,234,580'], 9],
        ['far apart in the millions, short', 400_000, 2_600_000, ['5e5', '1e6', '1.5e6', '2e6', '2.5e6'], 11],
        ['in the millions below zero, short', -2_600_000, -400_000, ['-2.5e6', '-2e6', '-1.5e6', '-1e6', '-5e5'], 11],
        ['tens of millions close together, in full', 12_345_501, 12_345_549, ['12,345,500', '12,345,510', '12,345,520', '12,345,530', '12,345,540', '12,345,550'], 8],
        ['tens of millions far apart, short', 1.1e7, 4.9e7, ['1e7', '2e7', '3e7', '4e7', '5e7'], 11],
        ['tiny', 0.0000001, 0.0000009, ['2e-7', '4e-7', '6e-7', '8e-7'], 11],
        ['round zero', -0.4, 0.4, ['-0.4', '-0.2', '0', '0.2', '0.4'], 11],
    ])('writes %s', (_, aLow, aHigh, aTexts, aSize) => expect(drawn(aLow, aHigh)).toEqual({ texts: aTexts, size: aSize }));

    // 5e10 with steps of 0.0001 is as many digits as a number holds
    it('has a different word at every place, all in one size that has room', () => {
        for (const sBase of [0, 1, -7, 123.456789, 98_765, 1_234_567, 12_345_678, -987_654_321, 5e10])
            for (const sSpan of [0.0003, 0.02, 1, 7, 40, 900, 33_000, 2_500_000])
                for (const sIsLow of [false, true]) {
                    const { texts, size } = drawn(sBase, sBase + sSpan, sIsLow);
                    expect(new Set(texts).size).toBe(texts.length);
                    if (size) expect(size).toBe(texts.some((aText) => aText.length > 7) ? Math.min(size, 9) : 11);
                }
    });
});
