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
