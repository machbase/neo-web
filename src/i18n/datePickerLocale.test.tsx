
import { createHash } from 'node:crypto';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { AdapterMoment } from '@mui/x-date-pickers/AdapterMoment';
import moment from 'moment';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import { DateCalendar } from '@mui/x-date-pickers/DateCalendar';
import dayjs from 'dayjs';
import i18n, { installLanguagePack, selectLanguage, uninstallLanguagePack } from './index';
import { syncLanguagePack } from './languagePack';
import ko from './locales/ko.json';
import ja from './locales/ja.json';
import zh from './locales/zh.json';
import * as registry from './languages';
import { useDatePickerLocale } from './datePickerLocale';

function Calendars({ language }: { language: string }) {
    const dayjsLocale = useDatePickerLocale(language);
    const momentLocale = useDatePickerLocale(language, 'moment');
    return <>
        <LocalizationProvider dateAdapter={AdapterDayjs} {...dayjsLocale}><DateCalendar value={dayjs('2024-01-02')} /></LocalizationProvider>
        <LocalizationProvider dateAdapter={AdapterMoment} {...momentLocale}><DateCalendar value={moment('2024-01-02')} /></LocalizationProvider>
    </>;
}

it('renders the Korean calendar while preserving the selected date', async () => {
    const value = dayjs('2024-01-02');
    const { result } = renderHook(() => useDatePickerLocale('ko'));
    await waitFor(() => expect(result.current.localeText?.nextMonth).toBe('다음 달'));
    render(<LocalizationProvider dateAdapter={AdapterDayjs} {...result.current}><DateCalendar value={value} /></LocalizationProvider>);
    expect(screen.getByText('2024년 1월')).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(ko['calendar-locale'].weekdaysShort);
    expect(screen.getByRole('gridcell', { name: '2' })).toHaveAttribute('aria-selected', 'true');
    expect(value.format('YYYY-MM-DD')).toBe('2024-01-02');
});

it('renders a Korean Moment calendar without changing global language or selected date', async () => {
    const previous = moment.locale();
    const value = moment('2024-01-02', 'YYYY-MM-DD');
    const { result } = renderHook(() => useDatePickerLocale('ko', 'moment'));
    await waitFor(() => expect(result.current.localeText?.nextMonth).toBe('다음 달'));
    render(<LocalizationProvider dateAdapter={AdapterMoment} {...result.current}><DateCalendar value={value} /></LocalizationProvider>);
    expect(screen.getByText('2024년 1월')).toBeInTheDocument();
    expect(screen.getByRole('gridcell', { name: '2' })).toHaveAttribute('aria-selected', 'true');
    expect(value.format('YYYY-MM-DD')).toBe('2024-01-02');
    expect(moment.locale()).toBe(previous);
});

it('supports another registered calendar and falls back to English after removal without changing global dates', () => {
    const get = registry.getLanguage;
    const language = jest.spyOn(registry, 'getLanguage').mockImplementation((code) =>
        code === 'fr' ? { code: 'fr', locale: 'fr-FR', name: 'Français' } : get(code));
    const globalLocales = [dayjs.locale(), moment.locale()];
    const date = '2026-01-14';
    try {
        const labels = ko['calendar-locale'];
        i18n.addResourceBundle('fr', 'translation', { 'calendar-locale': { ...labels, months: ['janvier', ...labels.months.slice(1)] } });
        const { result, rerender } = renderHook(() => ({
            dayjs: useDatePickerLocale('fr').adapterLocale,
            moment: useDatePickerLocale('fr', 'moment').adapterLocale,
        }));
        expect(dayjs(date).locale(result.current.dayjs).format('MMMM')).toBe('janvier');
        expect(moment(date).locale(result.current.moment).format('MMMM')).toBe('janvier');
        i18n.removeResourceBundle('fr', 'translation');
        rerender();
        expect(result.current).toEqual({ dayjs: 'en', moment: 'en' });
        expect([dayjs.locale(), moment.locale()]).toEqual(globalLocales);
    } finally {
        language.mockRestore();
        i18n.removeResourceBundle('fr', 'translation');
    }
});

it('loads picker controls only for the selected pack and drops them on switching back', async () => {
    const { result, rerender } = renderHook(({ lang }) => useDatePickerLocale(lang), { initialProps: { lang: 'en' } });
    expect(result.current.localeText).toBeUndefined();
    rerender({ lang: 'ko' });
    await waitFor(() => expect(result.current.localeText?.nextMonth).toBe('다음 달'));
    rerender({ lang: 'en' });
    expect(result.current.localeText).toBeUndefined();
    expect(result.current.adapterLocale).toBe('en');
});

const calendar = ko['calendar-locale'];
it.each([
    { months: calendar.months },
    { weekdays: calendar.weekdays },
    { ...calendar, weekdaysShort: ['일'] },
    { ...calendar, months: Array(12).fill(' ') },
])('falls back to an English calendar with incomplete cached labels %#', (labels) => {
    const key = 'neo-web.language-pack.ko';
    const data = { 'calendar-locale': labels, login: ko.login };
    const encoded = Buffer.from(JSON.stringify(data));
    const version = createHash('sha256').update(encoded).digest('hex');
    const raw = JSON.stringify({ version, bytes: encoded.byteLength, data });
    localStorage.setItem(key, raw);
    try {
        syncLanguagePack('ko');
        expect(i18n.t('login.user.placeholder', { lng: 'ko' })).toBe('사용자');
        render(<Calendars language="ko" />);
        expect(screen.getAllByText('January 2024')).toHaveLength(2);
        expect(screen.getAllByRole('columnheader')).toHaveLength(14);
        for (const cell of screen.getAllByRole('gridcell', { name: '2' })) expect(cell).toHaveAttribute('aria-selected', 'true');
        expect(localStorage.getItem(key)).toBe(raw);
    } finally {
        localStorage.removeItem(key);
        i18n.addResourceBundle('ko', 'translation', ko);
    }
});

it.each([
    { code: 'ja', labels: ja['calendar-locale'], weekdays: '日月火水木金土' },
    { code: 'zh', labels: zh['calendar-locale'], weekdays: '日一二三四五六' },
    { code: 'zh', labels: { ...zh['calendar-locale'], weekdaysMin: undefined }, weekdays: '日一二三四五六' },
])('shows $code dates and narrow weekdays on both adapters (case $#)', ({ code, labels, weekdays }) => {
    const narrow = Array.from(weekdays);
    try {
        i18n.addResourceBundle(code, 'translation', { 'calendar-locale': labels });
        render(<Calendars language={code} />);
        expect(screen.getAllByText('2024年1月')).toHaveLength(2);
        expect(screen.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual([...narrow, ...narrow]);
        for (const cell of screen.getAllByRole('gridcell', { name: '2' })) expect(cell).toHaveAttribute('aria-selected', 'true');
    } finally {
        i18n.removeResourceBundle(code, 'translation');
    }
});

it('keeps the selected date in an open calendar when Korean is uninstalled', async () => {
    function Calendar() {
        const { i18n } = useTranslation();
        const locale = useDatePickerLocale(i18n.resolvedLanguage);
        const [value, setValue] = useState(() => dayjs('2024-01-02').locale('ko'));
        return (
            <LocalizationProvider dateAdapter={AdapterDayjs} {...locale}>
                <DateCalendar value={value} onChange={date => date && setValue(date)} />
                <output>{value.format('YYYY-MM-DD')}</output>
            </LocalizationProvider>
        );
    }

    await installLanguagePack('ko', async () => ko);
    await selectLanguage('ko');
    const view = render(<Calendar />);
    try {
        expect(screen.getByText('2024년 1월')).toBeInTheDocument();
        expect(await screen.findByRole('button', { name: '다음 달' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('gridcell', { name: '17' }));
        expect(screen.getByText('2024-01-17')).toBeInTheDocument();
        await act(async () => uninstallLanguagePack('ko'));
        expect(screen.getByText('January 2024')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Next month' })).toBeInTheDocument();
        expect(screen.getByRole('gridcell', { name: '17' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText('2024-01-17')).toBeInTheDocument();
    } finally {
        view.unmount();
        await i18n.changeLanguage('en');
        i18n.addResourceBundle('ko', 'translation', ko);
    }
});

it('loads picker controls synchronously from the installed pack offline and clears them on uninstall', async () => {
    await installLanguagePack('ko', async () => ko);
    await selectLanguage('ko');
    const { result, unmount } = renderHook(() => useDatePickerLocale(useTranslation().i18n.resolvedLanguage));
    try {
        expect(result.current.localeText?.previousMonth).toBe('이전 달');
        expect(result.current.localeText?.nextMonth).toBe('다음 달');
        expect(result.current.dateFormats?.monthAndYear).toBe('YYYY년 M월');
        await act(async () => uninstallLanguagePack('ko'));
        expect(result.current.localeText).toBeUndefined();
        expect(result.current.adapterLocale).toBe('en');
        await act(async () => {
            await installLanguagePack('ko', async () => ko);
            await selectLanguage('ko');
        });
        expect(result.current.localeText?.previousMonth).toBe('이전 달');
        expect(result.current.localeText?.nextMonth).toBe('다음 달');
    } finally {
        unmount();
        await i18n.changeLanguage('en');
        i18n.addResourceBundle('ko', 'translation', ko);
    }
});
