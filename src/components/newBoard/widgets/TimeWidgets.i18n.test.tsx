import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import zh from '@/i18n/locales/zh.json';
import ja from '@/i18n/locales/ja.json';
import { CalendarWidget, ClockWidget } from './TimeWidgets';

test.each([
    { code: 'ja', pack: ja, headings: '月火水木金土日' },
    { code: 'zh', pack: zh, headings: '一二三四五六日' },
])('the $code calendar distinguishes all seven weekdays when Monday comes first', async ({ code, pack, headings }) => {
    i18n.addResourceBundle(code, 'translation', pack);
    try {
        await i18n.changeLanguage(code);
        render(<CalendarWidget pSettings={{ weekStart: 'mon' }} pActive={false} />);
        expect(screen.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(Array.from(headings));
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
        i18n.removeResourceBundle(code, 'translation');
    }
});

test('language changes calendar labels while keeping the days and week start', async () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 10, 3, 12));
    try {
        render(<CalendarWidget pSettings={{ weekStart: 'mon' }} pActive={false} />);
        expect(screen.getByTestId('month')).toHaveTextContent('November 2026');
        expect(screen.getByLabelText('Today is Tuesday, November 3, 2026')).toBeInTheDocument();
        const days = screen.getAllByRole('gridcell').map((cell) => cell.textContent);
        expect(screen.getAllByRole('columnheader')[0]).toHaveTextContent('M');
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('month')).toHaveTextContent('2026년 11월');
        expect(screen.getAllByRole('columnheader')[0]).toHaveTextContent('월');
        expect(screen.getAllByRole('gridcell').map((cell) => cell.textContent)).toEqual(days);
        expect(screen.getByRole('gridcell', { current: 'date' })).toHaveTextContent('3');
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
        jest.useRealTimers();
    }
});

test('translates the default clock caption without changing a user label', async () => {
    const { rerender } = render(<ClockWidget pActive={false} />);
    expect(screen.getByText('Local time')).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('ko'); });
    expect(screen.getByText('현지 시간')).toBeInTheDocument();
    rerender(<ClockWidget pActive={false} pSettings={{ label: 'Plant A' }} />);
    expect(screen.getByText('Plant A')).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('en'); });
});

test('localizes clock date without changing its time zone or custom label', async () => {
    const instant = new Date('2026-11-03T03:00:00Z');
    jest.useFakeTimers().setSystemTime(instant);
    try {
        const { container } = render(<ClockWidget pActive={false} pSettings={{ style: 'digital', timeZone: 'Asia/Seoul', label: 'SQL Plant' }} />);
        const clock = container.querySelector('.nb-clock-date')!;
        const digits = container.querySelector('.nb-clock-digits')!.textContent;
        expect(clock).toHaveTextContent(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', weekday: 'short', month: 'short', day: 'numeric' }).format(instant));
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(clock).toHaveTextContent(new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', weekday: 'short', month: 'short', day: 'numeric' }).format(instant));
        expect(container.querySelector('.nb-clock-digits')!.textContent).toBe(digits);
        expect(screen.getByText('SQL Plant')).toBeInTheDocument();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
        jest.useRealTimers();
    }
});

test.each([['00', 'AM', '오전'], ['12', 'PM', '오후']])('localizes the clock period at %s without changing the hour', async (hour, en, ko) => {
    jest.useFakeTimers().setSystemTime(new Date(`2026-11-03T${hour}:30:00Z`));
    try {
        render(<ClockWidget pActive={false} pSettings={{ style: 'digital', timeZone: 'UTC', hour12: true }} />);
        expect(screen.getByRole('img')).toHaveTextContent('12:30' + en);
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByRole('img')).toHaveTextContent('12:30' + ko);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
        jest.useRealTimers();
    }
});
