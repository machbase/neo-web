
import i18n from '@/i18n';
import { tqlRangeNotice } from './tqlRangeNotice';

it('translates the TQL-only warning without changing range values', async () => {
    await i18n.changeLanguage('ko');
    try {
        const panels = [{ type: 'Tql chart' }];
        expect(tqlRangeNotice(panels, 'last-1h', 'last', i18n.t)).toBe('TQL 전용 Dashboard에서는 "데이터의 마지막" 시간 범위가 현재 시간 기준으로 적용됩니다.');
        expect(tqlRangeNotice([...panels, { type: 'Line' }], 'last-1h', 'last', i18n.t)).toBeUndefined();
        expect(tqlRangeNotice(panels, 'now-1h', 'now', i18n.t)).toBeUndefined();
        expect(panels).toEqual([{ type: 'Tql chart' }]);
    } finally { await i18n.changeLanguage('en'); }
});
