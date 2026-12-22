import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { createNewBoardTab } from '@/components/mainContent/tabCloseUtils';
import i18n from '@/i18n';
import { databaseBackup } from '@/api/repository/api';
import { BackupDatabase } from './index';
import { createBackupCode } from './backupPayload';

jest.mock('@/components/database/targetDatabase', () => ({ useTargetDatabases: () => ({ databases: [], reload: jest.fn() }) }));
jest.mock('@/api/repository/api', () => ({ backupStatus: jest.fn(), databaseBackup: jest.fn().mockResolvedValue({ success: false, data: { reason: 'engine error' } }), getAllowBackupTable: jest.fn(), getBackupDBList: jest.fn() }));

function renderBackup() {
    const board = { ...createNewBoardTab('backup'), type: 'backupdb', name: 'DATABASE: backup', code: createBackupCode() };
    render(<TabsTestRoot initialBoards={[board]} initialSelectedTab={board.id}><BackupDatabase pCode={board} /></TabsTestRoot>);
}

test('shows the restore command without an English prefix under the translated heading', async () => {
    renderBackup();
    const command = 'machbase-neo restore --data <home> <backup_dir>';
    try {
        for (const [lang, heading] of Object.entries({ en: 'Restore', ko: '복원', ja: '復元', zh: '还原' })) {
            await act(async () => { await i18n.changeLanguage(lang); });
            expect(screen.getByText(heading)).toBeVisible();
            expect(screen.getByText(command)).toBeVisible();
        }
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('translates backup labels while keeping path and request values', async () => {
    renderBackup();
    expect(screen.getByText('time duration')).toBeInTheDocument();
    expect(screen.getByText('Time Duration')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '/backup/Plant_A' } });
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getAllByText('백업 방식')).toHaveLength(2);
        expect(screen.getAllByText('백업 기간')).toHaveLength(2);
        expect(screen.getByDisplayValue('/backup/Plant_A')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '백업' }));
        await waitFor(() => expect(databaseBackup).toHaveBeenCalledWith(expect.objectContaining({ type: 'database', path: '/backup/Plant_A', duration: expect.objectContaining({ type: 'full' }) })));
        expect(await screen.findByText('engine error')).toBeInTheDocument();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('translated incremental option still sends its original value and directory', async () => {
    (databaseBackup as jest.Mock).mockClear();
    renderBackup();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        fireEvent.click(screen.getByText('전체'));
        fireEvent.click(screen.getByText('증분'));
        const inputs = screen.getAllByRole('textbox');
        fireEvent.change(inputs[0], { target: { value: '/previous' } });
        fireEvent.change(inputs[1], { target: { value: '/next' } });
        fireEvent.click(screen.getByRole('button', { name: '백업' }));
        await waitFor(() => expect(databaseBackup).toHaveBeenCalledWith(expect.objectContaining({ type: 'database', path: '/next', duration: expect.objectContaining({ type: 'incremental', after: '/previous' }) })));
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('updates a local validation error after language change without issuing a backup', async () => {
    (databaseBackup as jest.Mock).mockClear();
    renderBackup();
    try {
        fireEvent.click(screen.getByRole('button', { name: 'Backup' }));
        expect(screen.getByText('Enter a destination path.')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('대상 경로를 입력하세요.')).toBeInTheDocument();
        expect(databaseBackup).not.toHaveBeenCalled();
        expect(screen.getByRole('textbox')).toHaveValue('');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('preserves a server error even when it matches a local validation message', async () => {
    (databaseBackup as jest.Mock).mockResolvedValueOnce({ success: false, data: { reason: 'Enter a destination path.' } });
    renderBackup();
    try {
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '/backup/Plant_A' } });
        fireEvent.click(screen.getByRole('button', { name: 'Backup' }));
        expect(await screen.findByText('Enter a destination path.')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('Enter a destination path.')).toBeInTheDocument();
        expect(screen.getByRole('textbox')).toHaveValue('/backup/Plant_A');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
