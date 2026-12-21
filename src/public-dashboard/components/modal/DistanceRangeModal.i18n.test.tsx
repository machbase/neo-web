import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import DistanceRangeModal from './DistanceRangeModal';

it('translates the title while applying the existing range unchanged', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const apply = jest.fn();
        const close = jest.fn();
        const board = { dashboard: { distanceRange: { start: 10, end: 20 }, panels: [] } };
        render(<DistanceRangeModal pBoardInfo={board} pOnApply={apply} pOnClose={close} />);
        expect(screen.getByText('거리 범위')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '적용' }));
        expect(apply).toHaveBeenCalledWith({ start: 10, end: 20 });
        expect(close).toHaveBeenCalledTimes(1);
        expect(board.dashboard.distanceRange).toEqual({ start: 10, end: 20 });
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
