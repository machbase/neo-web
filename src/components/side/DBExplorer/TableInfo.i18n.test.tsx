import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RecoilRoot } from 'recoil';
import i18n from '@/i18n';
import { BackupTableInfo, TableInfo } from './TableInfo';
import { mountDB } from '@/api/repository/api';

jest.mock('@/api/repository/api', () => ({ mountDB: jest.fn().mockResolvedValue({ success: true }), unMountDB: jest.fn(), backupStatus: jest.fn() }));

test('translates the backup mount dialog without changing the mount request', async () => {
    const refresh = jest.fn();
    render(<RecoilRoot><BackupTableInfo pValue={[{ path: 'backup_1', isMount: false, mountName: '' }]} pRefresh={refresh} pBackupRefresh={jest.fn()} /></RecoilRoot>);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText('백업 목록')).toBeInTheDocument();
        expect(screen.getByText('backup_1')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '데이터베이스 마운트' }));
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'factory_a' } });
        fireEvent.click(screen.getByRole('button', { name: '확인' }));
        await waitFor(() => expect(mountDB).toHaveBeenCalledWith('FACTORY_A', 'backup_1'));
        expect(refresh).toHaveBeenCalled();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('keeps the server failure and mounted database identity on unmount', async () => {
    const { unMountDB } = await import('@/api/repository/api');
    const { Toast } = await import('@/design-system/components');
    const toast = jest.spyOn(Toast, 'error').mockImplementation(() => undefined as any);
    (unMountDB as jest.Mock).mockResolvedValueOnce({ success: false, data: { reason: 'Engine: active sessions' } });
    const refresh = jest.fn();
    render(<RecoilRoot><BackupTableInfo pValue={[{ path: 'backup_1', isMount: true, mountName: 'FACTORY_A' }]} pRefresh={refresh} pBackupRefresh={jest.fn()} /></RecoilRoot>);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        fireEvent.click(screen.getByRole('button', { name: '데이터베이스 마운트 해제' }));
        expect(screen.getByText(/backup_1 = FACTORY_A/)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '확인' }));
        await waitFor(() => expect(unMountDB).toHaveBeenCalledWith('FACTORY_A'));
        expect(toast).toHaveBeenCalledWith('Engine: active sessions');
        expect(refresh).not.toHaveBeenCalled();
    } finally {
        toast.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('translates hidden-table notice and clears only the selected database filter', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const clear = jest.fn();
        const stat = { dbName: 'DB_A', total: 1200, shown: 0, selectedTypes: ['tag'], typeOptions: [] };
        const db = { dbName: 'DB_A', userList: [] };
        render(<RecoilRoot><TableInfo pValue={db} pStat={stat} pOnClearTypes={clear} pUpdate={jest.fn()} /></RecoilRoot>);
        expect(screen.getByText('종류 필터로 1,200개 숨김')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '지우기' }));
        expect(clear).toHaveBeenCalledWith('DB_A');
        expect(stat.selectedTypes).toEqual(['tag']);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
