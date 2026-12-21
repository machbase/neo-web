import { useCallback } from 'react';
import { getTabSessionRevision, useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { saveBoardFile } from '@/utils/boardFileSave';
import { applyFileReadResult, applyFileSaveResult, invalidateFileSaveResult } from '@/utils/boardSaveResult';
import { Toast } from '@/design-system/components';

/** Automatic changes keep their draft immediately; only successful writes mark
 * it saved. This callback survives the panel editor that initiated the write. */
export const useBoardFileSave = () => {
    const { getBoards: getSaveBoards, getSessionRevision } = useReadTabsTransaction();
    const { updateBoards } = useTabRuntimeCommands();
    return useCallback(async (board: any): Promise<void> => {
        if (!board.path) return;
        const expectedSession = getSessionRevision();
        if (expectedSession !== getTabSessionRevision()) return;
        try {
            const success = await saveBoardFile({
                board,
                sessionRevision: expectedSession,
                getSaveBoards,
                onSuccess: (submitted, context) => updateBoards(boards => applyFileSaveResult(boards, board, board.type, submitted, context.observation)),
                onRead: (loaded, observation) => updateBoards(boards => applyFileReadResult(boards, loaded, observation)),
                onUncertain: (target = board) => updateBoards(boards => invalidateFileSaveResult(boards, target)),
            });
            if (!success && expectedSession === getTabSessionRevision()) Toast.error('Failed to save file. Please try again.');
        } catch {
            if (expectedSession === getTabSessionRevision()) Toast.error('Failed to save file. Please try again.');
        }
    }, [getSaveBoards, getSessionRevision, updateBoards]);
};
