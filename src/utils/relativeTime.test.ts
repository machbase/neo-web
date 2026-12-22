import moment from 'moment';
import { formatRelativeTime } from './relativeTime';
import i18n from '@/i18n';

it('uses the bundled relative times without changing the input or global locale', () => {
    const now = jest.spyOn(moment, 'now').mockReturnValue(Date.parse('2026-11-03T12:00:00Z'));
    const locale = moment.locale();
    const past = moment.utc('2026-11-01T12:00:00Z');
    const future = moment.utc('2026-11-05T12:00:00Z');
    try {
        for (const [code, before, after] of [
            ['en', '2 days ago', 'in 2 days'],
            ['ko', '2일 전', '2일 후'],
            ['ja', '2日前', '2日後'],
            ['zh', '2天前', '2天后'],
        ]) {
            expect(formatRelativeTime(past, code)).toBe(before);
            expect(formatRelativeTime(future, code)).toBe(after);
            expect([moment.locale(), past.locale(), future.locale()]).toEqual([locale, locale, locale]);
        }
        expect(past.toISOString()).toBe('2026-11-01T12:00:00.000Z');
        expect(future.toISOString()).toBe('2026-11-05T12:00:00.000Z');
    } finally { now.mockRestore(); }
});

it('uses English for missing relative-time labels', () => {
    const now = jest.spyOn(moment, 'now').mockReturnValue(Date.parse('2026-11-03T12:00:00Z'));
    const read = jest.spyOn(i18n, 'getResourceBundle').mockReturnValueOnce({});
    try {
        expect(formatRelativeTime('2026-11-01T12:00:00Z', 'ko')).toBe('2 days ago');
        expect(formatRelativeTime('2026-11-01T12:00:00Z', 'ko')).toBe('2일 전');
    } finally {
        read.mockRestore();
        now.mockRestore();
    }
});
