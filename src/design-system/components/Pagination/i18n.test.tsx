import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import Pagination from './index';

it('translates navigation while preserving page and input behavior', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const onPageChange = jest.fn();
        const onPageInputChange = jest.fn();
        render(<Pagination currentPage={2} totalPages={5} onPageChange={onPageChange} onPageInputChange={onPageInputChange} showTotalPage />);
        fireEvent.click(screen.getByRole('button', { name: '다음 페이지' }));
        expect(onPageChange).toHaveBeenCalledWith(3);
        fireEvent.change(screen.getByLabelText('현재 페이지 번호'), { target: { value: '4' } });
        expect(onPageInputChange).toHaveBeenCalledWith('4');
        expect(screen.getByTestId('total-pages')).toHaveTextContent('/ 5');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
