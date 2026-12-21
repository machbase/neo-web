import moment from 'moment';
import { formatRelativeTime } from './relativeTime';
import i18n from '@/i18n';
import ko from '@/i18n/locales/ko.json';

it('formats past and future in both languages without changing the global locale or input', () => {
    const now = jest.spyOn(moment, 'now').mockReturnValue(Date.parse('2026-11-03T12:00:00Z'));
    const locale = moment.locale();
    try {
        const past = '2026-11-01T12:00:00Z';
        const future = '2026-11-05T12:00:00Z';
        expect(formatRelativeTime(past, 'en')).toBe('2 days ago');
        expect(formatRelativeTime(past, 'ko')).toBe('2일 전');
        expect(formatRelativeTime(future, 'en')).toBe('in 2 days');
        expect(formatRelativeTime(future, 'ko')).toBe('2일 후');
        expect(past).toBe('2026-11-01T12:00:00Z');
        expect(moment.locale()).toBe(locale);
    } finally { now.mockRestore(); }
});

it('uses updated Korean labels after a language pack update', () => {
    const now = jest.spyOn(moment, 'now').mockReturnValue(Date.parse('2026-11-03T12:00:00Z'));
    const previousLocale = moment.locale();
    try {
        expect(formatRelativeTime('2026-11-01T12:00:00Z', 'ko')).toBe('2일 전');
        i18n.addResourceBundle('ko', 'translation', { 'relative-time': { ...ko['relative-time'], past: '%s 이전' } }, true, true);
        expect(formatRelativeTime('2026-11-01T12:00:00Z', 'ko')).toBe('2일 이전');
        expect(moment.locale()).toBe(previousLocale);
    } finally {
        i18n.addResourceBundle('ko', 'translation', { 'relative-time': ko['relative-time'] }, true, true);
        now.mockRestore();
    }
});

it('falls back to English when an old pack does not contain relative-time labels', () => {
    const now = jest.spyOn(moment, 'now').mockReturnValue(Date.parse('2026-11-03T12:00:00Z'));
    try {
        i18n.removeResourceBundle('ko', 'translation');
        i18n.addResourceBundle('ko', 'translation', { login: { user: { placeholder: '사용자' } } });
        expect(formatRelativeTime('2026-11-01T12:00:00Z', 'ko')).toBe('2 days ago');
    } finally { i18n.addResourceBundle('ko', 'translation', ko, true, true); now.mockRestore(); }
});
