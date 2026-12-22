import { useReadTabsTransaction, useTabOwner } from '@/features/tabs/runtime';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useAbortController } from '@/hooks/useAbortController';
import { saveBoardFile, type FileSaveErrorCode } from '@/utils/boardFileSave';
import type { OverwriteDecision } from '@/utils/fileExistence';
import { applyBoardSaveResult } from '@/utils/boardSaveResult';
import { isTabOnFile } from '@/utils/boardAfterOverwrite';
import { docLinkOf } from '@/components/screens/library/docTab';
import type { BoardInfo } from './boardModel';
import {isBoardSaved} from '@/utils/boardSaveStatus';
import { type FileObservation, useTabFileQueueState } from '@/api/repository/fileWriteQueue';

export function useBoardSave({
    board,
    isActive,
    pendingShortcut,
    applySaveResult,
    onSavedBoard,
    onSaveDocument,
    onFileSaved,
    onSaveNotice,
    getSaveBoards,
}: UseBoardSaveParams) {
    useTabFileQueueState(board.id, board.path ? board.path + board.name : '');
    const onSaveNoticeRef = useRef(onSaveNotice);
    onSaveNoticeRef.current = onSaveNotice;
    const [isSaveAsOpen, setIsSaveAsOpen] = useState(false);
    const { createSignal, releaseSignal, isCurrentLifetime, abort } = useAbortController();
    const currentBoard = useRef(board);
    currentBoard.current = board;

    const owner = useTabOwner(board.id);
    const { getTabMeta } = useReadTabsTransaction();
    const dialog = useRef<{dialogInstanceId: symbol; fileLinkRevision: number}>();
    const openSaveAs = useCallback(() => {
        const meta = getTabMeta(owner.ownerTabId);
        if (!meta || !owner.read() || dialog.current) return;
        dialog.current = { dialogInstanceId: Symbol('taz-save-as'), fileLinkRevision: meta.fileLinkRevision };
        setIsSaveAsOpen(true);
    }, [getTabMeta, owner]);
    const closeSaveAs = useCallback(() => {
        dialog.current = undefined;
        setIsSaveAsOpen(false);
    }, []);

    useLayoutEffect(() => abort, [abort, board.id]);

    const save = useCallback(async (
        destination?: SaveDestination,
    ): Promise<boolean> => {
        if (!destination && !board.path) {
            // a My workspace document's tab is on no file: the store holds what is on screen, and says how it went
            if (onSaveDocument && docLinkOf(owner.read())) void onSaveDocument(board.id);
            else openSaveAs();
            return false;
        }

        const opened = dialog.current;
        const fileLinkRevision = opened?.fileLinkRevision ?? getTabMeta(board.id)?.fileLinkRevision;
        const sameLink = () => getTabMeta(board.id)?.fileLinkRevision === fileLinkRevision;
        if (destination && !sameLink()) return false;
        const signal = createSignal();
        const before = destination?.before ?? (destination && getSaveBoards ? new Map(getSaveBoards().map(info => [info.id, info])) : undefined);
        const target = destination
            ? { path: destination.directoryPath, name: destination.fileName }
            : { path: board.path, name: board.name };
        // The dialog's intent survives neither Cancel nor a newer save. Unlike
        // the pre-write owner check, this remains valid after a normal rebind.
        const alive = () => isCurrentLifetime(signal) && owner.read()?.type === 'taz';
        const canFinishSave = () => alive() && !signal.aborted &&
            (!destination || (opened?.dialogInstanceId === dialog.current?.dialogInstanceId && (destination.canWrite?.() ?? true)));
        const canWrite = () => alive() && (!destination || (sameLink() &&
            canFinishSave() &&
            currentBoard.current.id === board.id && currentBoard.current.name === board.name && currentBoard.current.path === board.path
        ));
        try {
            let overwritten = !!destination?.overwritten;
            let latestAction = true;
            let failure: BoardSaveNotice = { kind: 'save-error' };
            const success = await saveBoardFile({
                board,
                target,
                saveAs: !!destination,
                beforeWrite: async () => {
                    if (!canWrite()) return false;
                    if (!destination) return true;
                    if (signal.aborted) return false;
                    if (destination.prepare) {
                        const decision = await destination.prepare(canWrite);
                        if (decision.status !== 'none' && decision.status !== 'confirmed') return false;
                        overwritten = decision.status === 'confirmed';
                    }
                    return canWrite();
                },
                onFailure: (reason, details) => {
                    failure = details?.fallbackUsed ? { kind: 'save-error', code: details.code } : { kind: 'save-error', reason };
                },
                canApply: () => isCurrentLifetime(signal),
                canWrite,
                getSaveBoards,
                onRead: (loaded, observation) => {
                    const actualOwner = onSavedBoard(loaded, { overwritten: false, acknowledgementOnly: true, readOnly: true, observation });
                    if (alive() && isTabOnFile(currentBoard.current, loaded, true)) {
                        applySaveResult(actualOwner || { ...currentBoard.current, savedCode: loaded.savedCode });
                    }
                },
                onSuccess: (savedBoard, context) => {
                    latestAction = context.isLatestAction;
                    if (!canFinishSave() || !latestAction || (destination && !sameLink())) {
                        latestAction = false;
                        const acknowledged = isTabOnFile(currentBoard.current, savedBoard, true)
                            ? applyBoardSaveResult(currentBoard.current, 'taz', savedBoard) : savedBoard;
                        const actualOwner = onSavedBoard(acknowledged, { overwritten: false, acknowledgementOnly: true, observation: context.observation });
                        if (alive() && isTabOnFile(currentBoard.current, savedBoard, true)) applySaveResult(actualOwner || acknowledged);
                        return;
                    }
                    const acknowledged = {
                        ...applyBoardSaveResult(currentBoard.current, 'taz', savedBoard),
                        name: savedBoard.name, path: savedBoard.path,
                    };
                    const actualOwner = onSavedBoard(acknowledged, {
                        overwritten, isSaving: context.isSaving, observation: context.observation,
                        ...(destination ? {saveAs: true, owner: board, before} : {}),
                    });
                    applySaveResult(actualOwner || acknowledged);
                },
                onUncertain: (file = target) => {
                    const current = currentBoard.current;
                    const onTarget = isTabOnFile(current, file, true);
                    const unknownBoard: BoardInfo = onTarget
                        ? { ...current, savedCode: false }
                        : { ...board, name: file.name, path: file.path, savedCode: false };
                    const actualOwner = onSavedBoard(unknownBoard, { overwritten: false, acknowledgementOnly: true });
                    if (alive() && onTarget) applySaveResult(actualOwner || unknownBoard);
                },
            });
            if (!success || !canFinishSave() || !latestAction) {
                if (!success && !signal.aborted && canWrite()) {
                    onSaveNoticeRef.current?.(failure);
                }
                return false;
            }
            onSaveNoticeRef.current?.({ kind: 'save-success' });

            if (destination) {
                try {
                    await onFileSaved(destination.directoryPath, destination.fileName, canFinishSave);
                } catch {
                    if (canFinishSave()) onSaveNoticeRef.current?.({ kind: 'tree-refresh-error' });
                }
            }
            return canFinishSave();
        } catch {
            if (!isCurrentLifetime(signal)) return false;
            if (!signal.aborted) onSaveNoticeRef.current?.({ kind: 'save-error' });
            return false;
        } finally {
            releaseSignal(signal);
        }
    }, [applySaveResult, board, createSignal, isCurrentLifetime, onFileSaved, onSavedBoard, onSaveDocument, releaseSignal, getSaveBoards, getTabMeta, owner, openSaveAs]);

    useLayoutEffect(() => {
        if (!isActive) {
            closeSaveAs();
            return undefined;
        }

        function handleSaveShortcut(event: KeyboardEvent): void {
            if (
                !(event.ctrlKey || event.metaKey) ||
                event.key.toLowerCase() !== 's'
            ) {
                return;
            }

            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            void save();
        }

        if (pendingShortcut?.current) {
            pendingShortcut.current = false;
            void save();
        }
        document.addEventListener('keydown', handleSaveShortcut, true);
        return () =>
            document.removeEventListener(
                'keydown',
                handleSaveShortcut,
                true,
            );
    }, [isActive, save, closeSaveAs, pendingShortcut]);

    // An old dialog callback must not borrow a newly opened dialog's link.
    const dialogInstanceId = dialog.current?.dialogInstanceId;
    const saveAs = useCallback(
        (directoryPath: string, fileName: string, overwritten?: boolean, before?: ReadonlyMap<string, BoardInfo>, prepare?: (canWrite: () => boolean) => Promise<OverwriteDecision>, canWrite?: () => boolean) =>
            dialogInstanceId === dialog.current?.dialogInstanceId
                ? save({ directoryPath, fileName, overwritten, before, prepare, canWrite })
                : Promise.resolve(false),
        [dialogInstanceId, save],
    );

    return {
        // This value produces the shared tab flag; do not feed that flag back into its own comparison.
        hasUnsavedChanges: !isBoardSaved({...board, hasUnsavedTazChanges: false}),
        isSaveAsOpen,
        save,
        saveAs,
        openSaveAs,
        closeSaveAs,
    };
}

// -------------------- Local --------------------

type SaveDestination = {
    directoryPath: string;
    fileName: string;
    overwritten?: boolean;
    before?: ReadonlyMap<string, BoardInfo>;
    prepare?: (canWrite: () => boolean) => Promise<OverwriteDecision>;
    canWrite?: () => boolean;
};

export type BoardSaveNotice =
    | { kind: 'save-success' }
    | { kind: 'save-error'; reason?: string; code?: FileSaveErrorCode }
    | { kind: 'tree-refresh-error' };

type UseBoardSaveParams = {
    board: BoardInfo;
    isActive: boolean;
    pendingShortcut?: { current: boolean };
    applySaveResult: (savedBoard: BoardInfo) => void;
    onSavedBoard: (savedBoard: BoardInfo, opts: SavedBoardOptions) => BoardInfo | void;
    onSaveDocument?: (tabId: string) => Promise<unknown>;
    getSaveBoards?: () => BoardInfo[];
    onFileSaved: (directoryPath: string, fileName: string, canApply?: () => boolean) => Promise<void>;
    onSaveNotice?: (notice: BoardSaveNotice) => void;
};


export type SavedBoardOptions = {
    observation?: FileObservation;
    overwritten: boolean;
    acknowledgementOnly?: boolean;
    readOnly?: boolean;
    isSaving?: (board: {id: string}) => boolean;
    saveAs?: boolean;
    owner?: Pick<BoardInfo, 'id' | 'name' | 'path'>;
    before?: ReadonlyMap<string, BoardInfo>;
};
