import { act, fireEvent, render, screen, within } from '@testing-library/react';
import i18n from '@/i18n';
import RangeChips from './RangeChips';

it('translates range controls while preserving expressions and shift directions', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const shift = jest.fn(); const edit = jest.fn();
        render(<RangeChips pBoardInfo={{ dashboard: { timeRange: { start: 'now-1h', end: 'now' }, distanceRange: { start: 'last-5000', end: 'last' } } }} pOnShiftTime={shift} pOnShiftDist={jest.fn()} pOnEditTime={edit} pOnEditDist={jest.fn()} />);
        const chip = screen.getByRole('button', { name: 'TIME 범위 편집' });
        expect(chip).toHaveTextContent('now-1h');
        fireEvent.click(within(chip).getByRole('button', { name: 'TIME 이전' }));
        expect(shift).toHaveBeenCalledWith('l');
        expect(edit).not.toHaveBeenCalled();
        fireEvent.click(chip);
        expect(edit).toHaveBeenCalledTimes(1);
        expect(screen.getByText(/last-5000/)).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
