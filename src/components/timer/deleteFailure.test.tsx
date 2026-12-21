// Timer delete was silent on failure — see the note in bridge/deleteFailure.test.tsx. Same
// contract asserted here: a rejected delete has to reach the user, a successful one has to confirm.

import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { Timer } from './index';
import i18n from '@/i18n';
import { delTimer, getTimer, getTimerItem, modTimer } from '@/api/repository/timer';
import { Toast } from '@/design-system/components';
import { gTimerList } from '@/recoil/recoil';

jest.mock('@/api/repository/timer', () => ({
    delTimer: jest.fn(),
    getTimer: jest.fn(),
    getTimerItem: jest.fn(),
    modTimer: jest.fn(),
    sendTimerCommand: jest.fn(),
}));

// the timer page mounts SelectFileBtn / OpenFileBtn, which fetch the file list on mount — unmocked
// they fire a real XHR into jsdom and bury the result in connection-error noise
jest.mock('@/api/repository/api', () => ({ getFileList: jest.fn(async () => ({ success: true, data: { children: [] } })) }));
jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn(async () => ({ data: { children: [] } })) }));

// stub the Toast module rather than the barrel — spreading the barrel trips its circular import
jest.mock('@/design-system/components/Toast', () => ({
    Toast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() },
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
}));

const TIMER: any = { id: 7, name: 'daily-backup', type: 'TIMER', state: 'STOP', task: '/a.tql', schedule: '@every 1h', autoStart: false, continueOnError: false };

const renderTimer = () =>
    render(
        <TabsTestRoot
            // `as any`: GBoardListType also demands dashboard-only fields no timer board carries
            initialBoards={[{ id: 'board-1', type: 'timer', mode: 'detail', name: `TIMER: ${TIMER.name}`, code: TIMER, savedCode: TIMER, path: '' }] as any}
            initializeState={({ set }) => set(gTimerList, [TIMER])}
        >
            <Timer ownerTabId="board-1" pCode={TIMER} />
        </TabsTestRoot>
    );

const confirmDelete = async () => {
    fireEvent.click(screen.getByText('Delete'));
    const sOk = await screen.findByText('OK');
    await act(async () => {
        fireEvent.click(sOk);
    });
};

describe('Timer delete failure', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (getTimer as jest.Mock).mockResolvedValue({ success: true, reason: 'success', elapse: '', data: [] });
    });

    it('tells the user when the server rejects the delete', async () => {
        (delTimer as jest.Mock).mockResolvedValue({ success: false, reason: 'timer is running', elapse: '' });

        renderTimer();
        await confirmDelete();

        await waitFor(() => expect(Toast.error).toHaveBeenCalled());
        expect((Toast.error as jest.Mock).mock.calls[0][0]).toContain('timer is running');
        expect(Toast.success).not.toHaveBeenCalled();
    });

    it('confirms the delete on success', async () => {
        (delTimer as jest.Mock).mockResolvedValue({ success: true, reason: 'success', elapse: '' });

        renderTimer();
        await confirmDelete();

        await waitFor(() => expect(Toast.success).toHaveBeenCalled());
        expect(Toast.error).not.toHaveBeenCalled();
    });
});

it('keeps timer schedule, TQL path and server reason in Korean', async () => {
    (modTimer as jest.Mock).mockResolvedValue({ success: false, reason: 'MACHCLI-ERR-2025' });
    (getTimerItem as jest.Mock).mockResolvedValue({ success: true, data: TIMER });
    renderTimer();
    await act(async () => { await i18n.changeLanguage('ko'); });
    expect(screen.getByText('타이머')).toBeInTheDocument();
    expect(screen.getByTestId('timer-detail-schedule')).toHaveValue('@every 1h');
    expect(screen.getByTestId('timer-detail-task')).toHaveValue('/a.tql');
    await act(async () => { fireEvent.click(screen.getByText('저장')); });
    expect(modTimer).toHaveBeenCalledWith({ autoStart: false, continueOnError: false, schedule: '@every 1h', path: '/a.tql' }, TIMER.id);
    expect(screen.getByText('MACHCLI-ERR-2025')).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('en'); });
});
