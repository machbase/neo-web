import i18n from '@/i18n';
import { formatAxisSpan } from './axisFormat';

test('keeps duration arithmetic and numeric axes while translating time units', async () => {
    const end = 86400000 + 3600000 + 60000 + 1000 + 500;
    try {
        await i18n.changeLanguage('en');
        expect(formatAxisSpan(0, end, false)).toBe('1d 1h 1m 1s 500ms');
        expect(formatAxisSpan(0, end, false, i18n.t)).toBe('1d 1h 1m 1s 500ms');
        const numeric = formatAxisSpan(5, 1505, true);
        await i18n.changeLanguage('ko');
        expect(formatAxisSpan(0, end, false, i18n.t)).toBe('1일 1시간 1분 1초 500밀리초');
        expect(formatAxisSpan(5, 1505, true, i18n.t)).toBe(numeric);
        expect(formatAxisSpan(0, 0, false, i18n.t)).toBe('');
    } finally { await i18n.changeLanguage('en'); }
});
