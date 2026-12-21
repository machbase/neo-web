
import i18n from '@/i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { chPasswd } from '@/api/repository/login';
import { PasswordModal } from './index';

jest.mock('@/api/repository/login', () => ({ getLogin: jest.fn().mockResolvedValue({}), chPasswd: jest.fn() }));

it('translates local validation but preserves server reasons and submitted password', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.mocked(chPasswd).mockResolvedValue({ success: false, reason: 'Password must be at least 1 character.' } as never);
        render(<PasswordModal isOpen onClose={jest.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: '적용' }));
        expect(screen.getByText('비밀번호를 한 글자 이상 입력하세요.')).toBeInTheDocument();
        expect(chPasswd).not.toHaveBeenCalled();
        const inputs = document.querySelectorAll('input[type="password"]');
        fireEvent.change(inputs[0], { target: { value: 'SQL_PASS' } });
        fireEvent.change(inputs[1], { target: { value: 'SQL_PASS' } });
        fireEvent.click(screen.getByRole('button', { name: '적용' }));
        await waitFor(() => expect(chPasswd).toHaveBeenCalledWith('SQL_PASS'));
        expect(await screen.findByText('Password must be at least 1 character.')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
