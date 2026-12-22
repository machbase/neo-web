import { registerTabSessionExit, useManagementWrite, useTabTransaction } from '@/features/tabs/runtime';
import { getTimerItem, sendTimerCommand, TimerItemType } from '@/api/repository/timer';
import { useSetRecoilState } from 'recoil';
import { gTimerList } from '@/recoil/recoil';
import { useCallback } from 'react';

const timerSaveVersions = new Map<number, number>();
registerTabSessionExit(() => timerSaveVersions.clear());

export function markTimerSaved(id: number) {
    timerSaveVersions.set(id, (timerSaveVersions.get(id) ?? 0) + 1);
}

export interface ToggleTimerStateResult {
    success: boolean;
    ignored?: boolean;
    updatedTimer?: TimerItemType;
    reason?: string;
    rpcErrorCode?: number;
}

const toggleFailure = (response: any): ToggleTimerStateResult => ({
    success: false,
    reason: response?.data?.reason || response?.reason || response?.statusText,
    ...(typeof response?.rpcErrorCode === 'number' && { rpcErrorCode: response.rpcErrorCode }),
});

export const isTimerRunningState = (state?: string) => {
    const normalizedState = state?.toUpperCase() ?? '';
    return normalizedState.includes('RUNNING') || normalizedState.includes('STARTING');
};

/**
 * A timer that stops on a failed task comes back with the failure appended to its state
 * (`STOP, MACHCLI-ERR-2025, Table … does not exist.`). Splits that structure — the state word
 * before the first `, ` and the failure after it — without reading what the failure says.
 * `error` is empty when nothing is attached, i.e. the timer did not stop on a failure.
 */
export const splitTimerState = (state?: string): { word: string; error: string } => {
    const sState = state ?? '';
    const sAt = sState.indexOf(', ');
    if (sAt < 0) return { word: sState.trim(), error: '' };
    return { word: sState.slice(0, sAt).trim(), error: sState.slice(sAt + 2).trim() };
};

/**
 * After start/stop the re-read timer replaces what the server owns — the state and the last
 * failure (a start can fail at once) — while the fields the form edits keep what was typed.
 */
export const withServerStatus = <T extends object>(current: T, updated: TimerItemType): T => ({
    ...current,
    state: updated.state,
    lastError: updated.lastError,
    lastErrorAt: updated.lastErrorAt,
});

export const useTimerStateAction = () => {
    const run = useTabTransaction();
    const setTimerList = useSetRecoilState(gTimerList);
    const write = useManagementWrite();
    const toggleTimerState = useCallback(
        async (timer: TimerItemType): Promise<ToggleTimerStateResult> => (await write('timer', { toggle: timer.id }, async () => {
            const sessionRevision = run(tx => tx.getSessionRevision());
            const nextCommand = isTimerRunningState(timer.state) ? 'stop' : 'start';
            const commandResponse = await sendTimerCommand(nextCommand, timer.id);

            if (!commandResponse?.success) {
                return toggleFailure(commandResponse);
            }

            if (run(tx => tx.getSessionRevision()) !== sessionRevision) return { success: false };
            const saveVersion = timerSaveVersions.get(timer.id) ?? 0;
            const timerInfoResponse = await getTimerItem(timer.id);
            if (!timerInfoResponse?.success) {
                return toggleFailure(timerInfoResponse);
            }

            const updatedTimer = timerInfoResponse.data;

            run(tx => {
                if (sessionRevision !== tx.getSessionRevision()) return;
                const savedMidRead = (timerSaveVersions.get(timer.id) ?? 0) !== saveVersion;
                setTimerList((list: TimerItemType[] | undefined) => list?.map(item =>
                    item.id === timer.id ? (savedMidRead ? withServerStatus(item, updatedTimer) : updatedTimer) : item));
                const live = tx.getBoards().find(board => board.type === 'timer' && board.mode !== 'create' && board.code?.id === timer.id);
                if (!live) return;
                tx.updateTabs(list => ({
                    boards: list.map(board => board.id === live.id
                        ? {
                            ...board,
                            code: withServerStatus(board.code, updatedTimer),
                            savedCode: savedMidRead && board.savedCode && typeof board.savedCode === 'object'
                                ? withServerStatus(board.savedCode, updatedTimer)
                                : updatedTimer,
                        }
                        : board),
                }), { intent: 'save' });
            });

            return {
                success: true,
                updatedTimer,
            };
        })) ?? { success: false, ignored: true },
        [run, setTimerList, write]
    );

    return { toggleTimerState };
};
