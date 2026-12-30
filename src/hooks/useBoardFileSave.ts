import { useCallback, useRef } from 'react';
import { getTabSessionRevision, useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { saveBoardFile } from '@/utils/boardFileSave';
import { applyFileReadResult, applyFileSaveResult, invalidateFileSaveResult } from '@/utils/boardSaveResult';

export type UseBoardFileSaveOptions = {
    onSaveFailed?: () => void;
};

/** Automatic changes keep their draft immediately; only successful writes mark
 * it saved. This callback survives the panel editor that initiated the write. */
export const useBoardFileSave = (options?: UseBoardFileSaveOptions) => {
    const onSaveFailedRef = useRef(options?.onSaveFailed);
    onSaveFailedRef.current = options?.onSaveFailed;
    const { getBoards: getSaveBoards, getTabMeta, getSessionRevision } = useReadTabsTransaction();
    const { updateBoards } = useTabRuntimeCommands();
    return useCallback(async (board: any): Promise<boolean> => {
        if (!board.path) return true;
        const expectedSession = getSessionRevision();
        if (expectedSession !== getTabSessionRevision()) return false;
        try {
            const success = await saveBoardFile({
                board,
                sessionRevision: expectedSession,
                getSaveBoards, getRemountRevision: id => getTabMeta(id)?.remountRevision,
                onSuccess: (submitted, context) => updateBoards(boards => applyFileSaveResult(boards, board, board.type, submitted, context.observation)),
                onRead: (loaded, observation) => updateBoards(boards => applyFileReadResult(boards, loaded, observation)),
                onUncertain: (target = board) => updateBoards(boards => invalidateFileSaveResult(boards, target)),
            });
            if (!success && expectedSession === getTabSessionRevision()) onSaveFailedRef.current?.();
            return success;
        } catch {
            if (expectedSession === getTabSessionRevision()) onSaveFailedRef.current?.();
            return false;
        }
    }, [getSaveBoards, getTabMeta, getSessionRevision, updateBoards]);
};
