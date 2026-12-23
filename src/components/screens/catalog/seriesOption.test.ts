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
