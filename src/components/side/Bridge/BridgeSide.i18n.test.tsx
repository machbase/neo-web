import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import i18n from '@/i18n';
import { getBridge, getSubr } from '@/api/repository/bridge';
import { Toast } from '@/design-system/components';
import { BridgeSide } from './index';

jest.mock('@/api/repository/bridge', () => ({ getBridge: jest.fn(), getSubr: jest.fn() }));

it('translates controls and retains the bridge when refresh fails', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.mocked(getBridge).mockResolvedValueOnce({ success: true, data: [{ name: 'SQL_BRIDGE', type: 'mqtt', path: 'server' }] } as never).mockResolvedValueOnce({ success: false, reason: 'ENGINE ERROR' } as never);
        jest.mocked(getSubr).mockResolvedValue({ success: true, data: [] } as never);
        const error = jest.spyOn(Toast, 'error').mockImplementation(() => undefined as never);
        render(<RecoilRoot><BridgeSide /></RecoilRoot>);
        expect(await screen.findByText('SQL_BRIDGE')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '새로고침' }));
        await waitFor(() => expect(error).toHaveBeenCalledWith('ENGINE ERROR', expect.anything()));
        expect(screen.getByText('SQL_BRIDGE')).toBeInTheDocument();
        error.mockRestore();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
