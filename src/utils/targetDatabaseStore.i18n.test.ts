import i18n from '@/i18n';
import { formatUsedAgo } from './targetDatabaseStore';

test.each([
    [59, 'used just now', '방금 사용'],
    [60, 'used 1 min ago', '1분 전에 사용'],
    [3600, 'used 1 hr ago', '1시간 전에 사용'],
    [86400, 'used 1 day ago', '1일 전에 사용'],
    [86400 * 2, 'used 2 days ago', '2일 전에 사용'],
    [86400 * 30, 'used 1 month ago', '1개월 전에 사용'],
    [86400 * 60, 'used 2 months ago', '2개월 전에 사용'],
])('localizes recent use without changing its time boundaries (%i seconds)', async (seconds, english, korean) => {
    const now = 10_000_000_000;
    expect(formatUsedAgo(now - seconds * 1000, now)).toBe(english);
    await i18n.changeLanguage('en');
    expect(formatUsedAgo(now - seconds * 1000, now, i18n.t)).toBe(english);
    await i18n.changeLanguage('ko');
    expect(formatUsedAgo(now - seconds * 1000, now, i18n.t)).toBe(korean);
    await i18n.changeLanguage('en');
});
