import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { WidgetSettingsModal } from './WidgetSettingsModal';

test.each([
    { highlighted: 'zone-Africa%2FAddis_Ababa', steps: 2, savedZone: 'Africa/Addis_Ababa' },
    { highlighted: 'zone-browser', steps: 1, savedZone: 'Asia/Seoul' },
])('changing language during a time zone search never replaces $highlighted with another result', async ({ highlighted, steps, savedZone }) => {
    const onSave = jest.fn();
    const settings = { label: 'Plant A', style: 'digital', timeZone: 'Asia/Seoul' };
    render(<WidgetSettingsModal pNode={{ id: 'clock1', kind: 'widget', type: 'clock', size: 1, settings }} pOnSave={onSave} pOnClose={jest.fn()} />);
    const input = screen.getByTestId('time-zone-input');
    fireEvent.change(input, { target: { value: 'is' } });
    // jsdom does not implement scrolling.
    for (const option of screen.getAllByRole('option')) option.scrollIntoView = jest.fn();
    for (let i = 0; i < steps; i++) fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(screen.getByTestId(highlighted)).toHaveAttribute('data-focused', 'true');

    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(input).toHaveValue('is');
        expect(screen.queryByTestId('zone-browser')).not.toBeInTheDocument();
        expect(input).toHaveAttribute('aria-activedescendant', screen.queryByTestId(highlighted)?.id ?? '');
        fireEvent.keyDown(input, { key: 'Enter' });
        fireEvent.click(screen.getByTestId('new-board-widget-settings-save'));
        expect(onSave).toHaveBeenCalledWith({ ...settings, timeZone: savedZone });
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('switching language preserves a clock label and settings draft', async () => {
    const onSave = jest.fn();
    render(<WidgetSettingsModal pNode={{ id: 'clock1', kind: 'widget', type: 'clock', size: 1, settings: { timeZone: 'Asia/Seoul', style: 'analog' } }} pOnSave={onSave} pOnClose={jest.fn()} />);
    fireEvent.change(screen.getByTestId('label'), { target: { value: 'Plant A 공장' } });
    fireEvent.click(screen.getByTestId('style-digital'));
    await act(async () => { await i18n.changeLanguage('ko'); });
    expect(screen.getByText('시계 설정')).toBeInTheDocument();
    expect(screen.getByTestId('label')).toHaveValue('Plant A 공장');
    fireEvent.click(screen.getByTestId('new-board-widget-settings-save'));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ label: 'Plant A 공장', style: 'digital', timeZone: 'Asia/Seoul' }));
    await act(async () => { await i18n.changeLanguage('en'); });
});
