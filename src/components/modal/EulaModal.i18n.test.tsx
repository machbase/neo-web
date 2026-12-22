import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import i18n from '@/i18n';
import { apiGetEula, apiPostEulaAccept } from '@/api/repository/api';
import { EulaModal } from './EulaModal';

jest.mock('@/api/repository/api', () => ({ apiGetEula: jest.fn(), apiPostEulaAccept: jest.fn() }));
jest.mock('@/api/repository/login', () => ({ getLogin: jest.fn() }));

it('translates controls but preserves the server agreement and error', async () => {
    (apiGetEula as jest.Mock).mockResolvedValue('License terms: SQL and TQL stay unchanged.');
    (apiPostEulaAccept as jest.Mock).mockResolvedValue({ success: false, data: { reason: 'server: agreement denied' } });
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const set = jest.fn();
        render(<RecoilRoot><EulaModal set={set} /></RecoilRoot>);
        expect(await screen.findByText('License terms: SQL and TQL stay unchanged.')).toBeInTheDocument();
        expect(screen.getByText('라이선스')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '동의' }));
        await waitFor(() => expect(apiPostEulaAccept).toHaveBeenCalledTimes(1));
        expect(await screen.findByText('server: agreement denied')).toBeInTheDocument();
        expect(set).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: '거부' }));
        expect(set).toHaveBeenCalledWith(false);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
