import i18n from '@/i18n';
import { elapsedTime } from './index';

test('keeps time thresholds and original English while translating visible labels', async () => {
    jest.useFakeTimers();
    const now = new Date('2026-11-03T12:00:00Z').getTime();
    jest.setSystemTime(now);
    const cases: Array<[number, string, string]> = [
        [59, 'just a moment ago', '방금 전'], [60, '1min ago', '1분 전'],
        [3599, '59min ago', '59분 전'], [3600, '1hour ago', '1시간 전'],
        [86400, '1day ago', '1일 전'], [30 * 86400, '1month ago', '1개월 전'],
    ];
    try {
        await i18n.changeLanguage('en');
        for (const [seconds, english] of cases) {
            expect(elapsedTime(now - seconds * 1000)).toBe(english);
            expect(elapsedTime(now - seconds * 1000, i18n.t)).toBe(english);
        }
        await i18n.changeLanguage('ko');
        for (const [seconds, , korean] of cases) expect(elapsedTime(now - seconds * 1000, i18n.t)).toBe(korean);
        expect(elapsedTime('123' as unknown as number, i18n.t)).toBe('');
    } finally { await i18n.changeLanguage('en'); jest.useRealTimers(); }
});
