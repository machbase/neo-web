import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import ModalShell from './ModalShell';
import { postShell } from '@/api/repository/api';

jest.mock('@/api/repository/api', () => ({ postShell: jest.fn().mockResolvedValue({ success: true }) }));

test('retains the shell command and theme when the language changes', async () => {
    render(<ModalShell pInfo={{ id: 'shell-1', label: 'Plant', command: 'echo hello', theme: 'dark', icon: 'powershell' }} pGetInfo={jest.fn()} pSetIsModal={jest.fn()} />);
    expect(screen.getByDisplayValue('echo hello')).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('명령')).toBeInTheDocument();
        expect(screen.getByText('어두운색')).toBeInTheDocument();
        fireEvent.click(screen.getByText('저장'));
        await waitFor(() => expect(postShell).toHaveBeenCalledWith(expect.objectContaining({ id: 'shell-1', label: 'Plant', command: 'echo hello', theme: 'dark', icon: 'powershell' })));
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
