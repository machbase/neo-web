import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from '@/i18n';
import { SSHKey } from './index';
import { addSSHKey, getSSHKeys } from '@/api/repository/sshKey';

jest.mock('@/api/repository/sshKey', () => ({ getSSHKeys: jest.fn(), addSSHKey: jest.fn(), delSSHKey: jest.fn() }));

it('translates SSH instructions while sending the same key and showing the server response', async () => {
    (getSSHKeys as jest.Mock).mockResolvedValue({ success: true, data: [{ comment: 'work-key', keyType: 'ssh-rsa', fingerprint: 'SHA256:abc' }] });
    (addSSHKey as jest.Mock).mockResolvedValue({ success: false, reason: 'server response: invalid key' });
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<SSHKey />);
        expect(await screen.findByText('work-key')).toBeInTheDocument();
        expect(screen.getByText('SHA256:abc')).toBeInTheDocument();
        expect(screen.getByText('SSH 키 쌍 생성')).toBeInTheDocument();
        expect(screen.getByText('ssh-keygen -t rsa -C "<comment>"')).toBeInTheDocument();
        fireEvent.click(screen.getByText('새 SSH 키'));
        const alias = screen.getAllByRole('textbox')[0];
        fireEvent.change(alias, { target: { value: 'my-key' } });
        fireEvent.change(screen.getByPlaceholderText('~/.ssh/id_rsa.pub의 내용을 붙여 넣으세요'), { target: { value: 'ssh-rsa AAAAB3Nza user@host' } });
        fireEvent.click(screen.getByText('SSH 키 추가'));
        await waitFor(() => expect(addSSHKey).toHaveBeenCalledWith('ssh-rsa AAAAB3Nza my-key'));
        expect(await screen.findByText('server response: invalid key')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it.each([true, false])('updates only a local SSH add failure without changing key text (local=%s)', async (local) => {
    (getSSHKeys as jest.Mock).mockResolvedValue({ success: true, data: [] });
    (addSSHKey as jest.Mock).mockClear().mockResolvedValue(local ? { success: false } : { success: false, reason: 'Failed to add SSH key' });
    render(<SSHKey />);
    fireEvent.click(await screen.findByText('New SSH key'));
    const alias = screen.getAllByRole('textbox')[0];
    fireEvent.change(alias, { target: { value: 'my-key' } });
    const key = screen.getByPlaceholderText('Paste the contents of ~/.ssh/id_rsa.pub');
    fireEvent.change(key, { target: { value: 'ssh-rsa AAAAB3Nza user@host' } });
    fireEvent.click(screen.getByText('Add SSH key'));
    expect(await screen.findByText('Failed to add SSH key')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText(local ? 'SSH 키를 추가하지 못했습니다' : 'Failed to add SSH key')).toBeInTheDocument();
        expect(key).toHaveValue('ssh-rsa AAAAB3Nza user@host');
        expect(addSSHKey).toHaveBeenCalledTimes(1);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
