import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { Toast } from '@/design-system/components';
import DatePicker from './DatePicker';
import PublicDatePicker from '@/public-dashboard/components/datePicker/DatePicker';

jest.mock('@mui/x-date-pickers/LocalizationProvider', () => ({ LocalizationProvider: ({ children, adapterLocale }: any) => <div data-testid="calendar-provider" data-locale={adapterLocale}>{children}</div> }));
jest.mock('@mui/x-date-pickers/DateCalendar', () => ({ DateCalendar: ({ onChange }: any) => <button onClick={() => onChange({ $y: 2024, $M: 0, $D: 2 })}>choose date</button> }));
jest.mock('@mui/x-date-pickers/MultiSectionDigitalClock', () => ({ MultiSectionDigitalClock: () => null }));
jest.mock('@/design-system/components/Toast', () => ({ Toast: { error: jest.fn(), success: jest.fn(), info: jest.fn(), warning: jest.fn() } }));

it.each([['editor', DatePicker], ['public', PublicDatePicker]])('%s picker translates controls and keeps selected time', async (_, Picker) => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const apply = jest.fn();
        const { container } = render(<Picker pTimeValue="existing" pSetApply={apply} onChange={jest.fn()} pTopPixel={0} />);
        fireEvent.click(container.querySelector('.icon-btn-wrapper')!);
        fireEvent.click(screen.getByText('적용'));
        expect(Toast.error).toHaveBeenCalledWith('날짜를 선택하세요.', { content: expect.anything() });
        expect(apply).not.toHaveBeenCalled();
        fireEvent.click(screen.getByText('choose date'));
        fireEvent.click(screen.getByText('적용'));
        expect(apply).toHaveBeenCalledWith('2024-01-02 00:00:00');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it.each([['editor', DatePicker], ['public', PublicDatePicker]])('%s calendar uses the selected language without changing the entered value', async (_, Picker) => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const { container } = render(<Picker pTimeValue="2024-01-02 03:04:05" pSetApply={jest.fn()} onChange={jest.fn()} pTopPixel={0} />);
        fireEvent.click(container.querySelector('.icon-btn-wrapper')!);
        expect(screen.getByTestId('calendar-provider')).toHaveAttribute('data-locale', 'ko');
        expect(screen.getByDisplayValue('2024-01-02 03:04:05')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
