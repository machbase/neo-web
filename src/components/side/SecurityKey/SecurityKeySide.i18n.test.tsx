import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import i18n from '@/i18n';
import { getKeyList } from '@/api/repository/key';
import { getApiTokens } from '@/api/repository/token';
import { SecurityKeySide } from './index';

jest.mock('@/api/repository/key', () => ({ getKeyList: jest.fn() }));
jest.mock('@/api/repository/token', () => ({ getApiTokens: jest.fn() }));

it('translates credential controls and preserves token and certificate names', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.mocked(getKeyList).mockResolvedValue({ success: true, data: [{ id: 2, idx: 2, name: 'CERT_SQL', notAfter: 2000000000, notBefore: 1 }] } as never);
        jest.mocked(getApiTokens).mockResolvedValue({ success: true, data: [{ id: 1, name: 'TOKEN_USER', user: 'SYS', hint: 'nt_****', createdAt: 1, notAfter: 2000000000 }] } as never);
        render(<RecoilRoot><SecurityKeySide /></RecoilRoot>);
        expect(await screen.findByText('TOKEN_USER')).toBeInTheDocument();
        expect(screen.getByText('CERT_SQL')).toBeInTheDocument();
        expect(screen.getByTestId('security-new-token')).toHaveAccessibleName('새 토큰');
        expect(screen.getByTestId('security-new-certificate')).toHaveAccessibleName('새 인증서');
        expect(screen.getByRole('button', { name: '새로고침' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '새로고침' }));
        await waitFor(() => expect(getApiTokens).toHaveBeenCalledTimes(2));
        expect(getKeyList).toHaveBeenCalledTimes(2);
        expect(screen.getByText('nt_****')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
