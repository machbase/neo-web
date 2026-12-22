import i18n from '@/i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Screen } from './index';

test('the detail close button changes language without changing the title or close action', async () => {
    const onClose = jest.fn();
    render(<Screen.Detail title="DB_ALL" onClose={onClose} />);
    const button = screen.getByRole('button', { name: 'Close the detail' });
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(button).toHaveAccessibleName('상세 정보 닫기');
        expect(screen.getByRole('heading')).toHaveTextContent('DB_ALL');
        fireEvent.click(button);
        expect(onClose).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
