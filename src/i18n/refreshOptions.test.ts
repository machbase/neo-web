import i18n from '@/i18n';
import { refreshTimeList } from '@/utils/dashboardUtil';
import { refreshTimeLabel } from './refreshOptions';

test('translates only known refresh intervals and preserves unknown saved values', async () => {
    const values = [...refreshTimeList];
    try {
        await i18n.changeLanguage('en');
        expect(values.map((value) => refreshTimeLabel(value, i18n.t))).toEqual(values);
        await i18n.changeLanguage('ko');
        expect(values.map((value) => refreshTimeLabel(value, i18n.t))).toEqual(['끄기', '3초', '5초', '10초', '30초', '1분', '5분', '10분', '1시간']);
        expect(refreshTimeLabel('SQL custom interval', i18n.t)).toBe('SQL custom interval');
        expect(refreshTimeList).toEqual(values);
    } finally { await i18n.changeLanguage('en'); }
});
