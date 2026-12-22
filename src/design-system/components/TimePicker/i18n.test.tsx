import { act, fireEvent, render, screen, within } from '@testing-library/react';
import i18n from '@/i18n';
import { TimePicker } from './index';

it('translates time headings while returning the same numeric value', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const hoursChange = jest.fn();
        render(<TimePicker hours={1} minutes={2} seconds={3} onHoursChange={hoursChange} onMinutesChange={jest.fn()} onSecondsChange={jest.fn()} />);
        const hours = screen.getByText('시').parentElement as HTMLElement;
        expect(screen.getByText('분')).toBeInTheDocument();
        expect(screen.getByText('초')).toBeInTheDocument();
        fireEvent.click(within(hours).getByText('05'));
        expect(hoursChange).toHaveBeenCalledWith(5);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
