import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { PasswordInput } from './index';

it('translates visibility controls while keeping the password and callback unchanged', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const callback = jest.fn();
        render(<PasswordInput defaultValue="SQL_password" placeholder="account password" onVisibilityChange={callback} />);
        const input = screen.getByPlaceholderText('account password');
        expect(input).toHaveAttribute('type', 'password');
        fireEvent.click(screen.getByRole('button', { name: '비밀번호 보기' }));
        expect(input).toHaveAttribute('type', 'text');
        expect(input).toHaveValue('SQL_password');
        expect(callback).toHaveBeenCalledWith(true);
        fireEvent.click(screen.getByRole('button', { name: '비밀번호 숨기기' }));
        expect(input).toHaveAttribute('type', 'password');
        expect(input).toHaveValue('SQL_password');
        expect(callback).toHaveBeenLastCalledWith(false);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
