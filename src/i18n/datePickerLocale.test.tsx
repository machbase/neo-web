
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { AdapterMoment } from '@mui/x-date-pickers/AdapterMoment';
import moment from 'moment';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import { DateCalendar } from '@mui/x-date-pickers/DateCalendar';
import dayjs from 'dayjs';
import i18n, { selectLanguage } from './index';
import ko from './locales/ko.json';
import zh from './locales/zh.json';
import { useDatePickerLocale } from './datePickerLocale';

function Calendars({ language, day, date }: { language: string; day: dayjs.Dayjs; date: moment.Moment }) {
    const dayjsLocale = useDatePickerLocale(language);
    const momentLocale = useDatePickerLocale(language, 'moment');
    return <>
        <LocalizationProvider dateAdapter={AdapterDayjs} {...dayjsLocale}><DateCalendar value={day} /></LocalizationProvider>
        <LocalizationProvider dateAdapter={AdapterMoment} {...momentLocale}><DateCalendar value={date} /></LocalizationProvider>
    </>;
}

function renderCalendars(language: string) {
    const globalLocales = [dayjs.locale(), moment.locale()];
    const day = dayjs('2024-01-02');
    const date = moment('2024-01-02', 'YYYY-MM-DD');
    render(<Calendars language={language} day={day} date={date} />);
    expect([dayjs.locale(), moment.locale()]).toEqual(globalLocales);
    expect(day.format('YYYY-MM-DD')).toBe('2024-01-02');
    expect(date.format('YYYY-MM-DD')).toBe('2024-01-02');
    const selected = screen.getAllByRole('gridcell', { name: '2' });
    expect(selected).toHaveLength(2);
    for (const cell of selected) expect(cell).toHaveAttribute('aria-selected', 'true');
}

it.each([
    ['ko', '2024년 1월', '일월화수목금토', '다음 달'],
    ['ja', '2024年1月', '日月火水木金土', '次の月'],
    ['zh', '2024年1月', '日一二三四五六', '下个月'],
])('shows the bundled %s calendar on both adapters without changing the selected date or global locale', (code, title, weekdays, next) => {
    renderCalendars(code);
    expect(screen.getAllByText(title)).toHaveLength(2);
    expect(screen.getAllByRole('columnheader').map(cell => cell.textContent).join('')).toBe(weekdays.repeat(2));
    expect(screen.getAllByRole('button', { name: next })).toHaveLength(2);
});

const calendar = ko['calendar-locale'];
it.each([
    { months: calendar.months },
    { weekdays: calendar.weekdays },
    { ...calendar, weekdaysShort: ['일'] },
    { ...calendar, months: Array(12).fill(' ') },
])('falls back to an English calendar with incomplete labels %#', (labels) => {
    const read = jest.spyOn(i18n, 'getResourceBundle').mockReturnValue({ 'calendar-locale': labels });
    try {
        renderCalendars('ko');
        expect(screen.getAllByText('January 2024')).toHaveLength(2);
        expect(screen.getAllByRole('columnheader')).toHaveLength(14);
    } finally { read.mockRestore(); }
});

it('derives narrow Chinese weekdays when optional labels are absent', () => {
    const labels = { ...zh['calendar-locale'], weekdaysMin: undefined };
    const read = jest.spyOn(i18n, 'getResourceBundle').mockReturnValue({ 'calendar-locale': labels });
    try {
        renderCalendars('zh');
        expect(screen.getAllByText('2024年1月')).toHaveLength(2);
        expect(screen.getAllByRole('columnheader').map(cell => cell.textContent).join('')).toBe('日一二三四五六'.repeat(2));
    } finally { read.mockRestore(); }
});

it('keeps the selected date in an open calendar when switching from Korean to English', async () => {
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

    await selectLanguage('ko');
    const view = render(<Calendar />);
    try {
        expect(screen.getByText('2024년 1월')).toBeInTheDocument();
        expect(await screen.findByRole('button', { name: '다음 달' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('gridcell', { name: '17' }));
        expect(screen.getByText('2024-01-17')).toBeInTheDocument();
        await act(async () => selectLanguage('en'));
        expect(screen.getByText('January 2024')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Next month' })).toBeInTheDocument();
        expect(screen.getByRole('gridcell', { name: '17' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText('2024-01-17')).toBeInTheDocument();
    } finally {
        view.unmount();
        await i18n.changeLanguage('en');
    }
});

it('switches picker controls immediately with the selected language', async () => {
    await selectLanguage('en');
    const { result, unmount } = renderHook(() => useDatePickerLocale(useTranslation().i18n.resolvedLanguage));
    try {
        expect(result.current.localeText).toBeUndefined();
        await act(async () => selectLanguage('ko'));
        expect(result.current.localeText?.previousMonth).toBe('이전 달');
        expect(result.current.localeText?.nextMonth).toBe('다음 달');
        expect(result.current.dateFormats?.monthAndYear).toBe('YYYY년 M월');
        await act(async () => selectLanguage('en'));
        expect(result.current.localeText).toBeUndefined();
        expect(result.current.adapterLocale).toBe('en');
        await act(async () => selectLanguage('ko'));
        expect(result.current.localeText?.previousMonth).toBe('이전 달');
        expect(result.current.localeText?.nextMonth).toBe('다음 달');
    } finally {
        unmount();
        await i18n.changeLanguage('en');
    }
});
