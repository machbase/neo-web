import { dashboardConflict, captureFileObservation, stampFileSnapshot, type FileObservation } from '@/api/repository/fileWriteQueue';
import { detachFile } from '@/features/tabs/runtime/panelDialog';
import { createUnconfirmedBaseline } from '@/features/tabs/core/unions';
import { encodeDsh } from '@/features/tabs/codecs/dshCodec';
import { encodeWrkCells } from '@/features/tabs/codecs/wrkCodec';
import { isBoardContentSaved } from './boardSaveStatus';
import { createTazBoardSnapshot } from '@/components/tagAnalyzer/persistence/tazBoardSnapshot';
import { afterOverwrite, isTabOnFile } from './boardAfterOverwrite';

/** The same submitted content is used for writes and snapshot comparisons. */
export const getBoardSaveData = (board: any, fileType = board.type): any => {
    if (fileType === 'dsh') return JSON.parse(encodeDsh(board.dashboard));
    if (fileType === 'wrk') return JSON.parse(encodeWrkCells(board.sheet));
    return board.code;
};

/** A successful save acknowledges its submitted snapshot, never later edits. */
export const applyBoardSaveResult = <T extends { code: any; savedCode: any }>(
    board: T,
    fileType: string,
    submitted: any,
): T => {
    if (fileType === 'taz') {
        return {
            ...board,
            version: submitted.version,
            code: submitted.code,
            // Loading a document can warn once. A confirmed save clears the load warning; read-back uses applyFileReadResult.
            loadWarning: undefined,
            savedCode: submitted.savedCode,
        };
    }

    const savedCode = fileType === 'wrk'
        ? JSON.stringify(submitted.data)
        : fileType === 'dsh'
          ? JSON.stringify(submitted.dashboard)
          : fileType === 'json' && typeof submitted === 'object'
            ? JSON.stringify(submitted, null, 4)
            : submitted;

    return {
        ...board,
        ...(fileType === 'json' && typeof submitted === 'object' && JSON.stringify(board.code) === JSON.stringify(submitted)
            ? { code: savedCode }
            : {}),
        savedCode,
    };
};

/** File writes are ordered by the shared queue. Every success updates that file's
 * baseline, even if a later tab action superseded the writer or another tab reopened it.
 * Contents, tab identity and unrelated files are never replaced here. */
export const applyFileSaveResult = <T extends { id: string; code: any; savedCode: any; name?: string; path?: string }>(
    boards: T[], target: { path: string; name: string }, fileType: string, submitted: any, observation = captureFileObservation(),
): T[] => boards.map(board => {
    if (!isTabOnFile(board, target, true)) return board;
    const next = applyBoardSaveResult(board, fileType, submitted);
    const peer = fileType === 'dsh' && observation.writerId !== undefined && observation.writerId !== board.id;
    return stampFileSnapshot(next, board.path! + board.name!, peer ? { ...observation, conflict: true } : observation);
});

export type FileReadObservation = FileObservation & { requiresConfirmedBaseline?: true };

/** The loader already computed the file's baseline, including compatibility formats.
 * A read never changes current contents, tab identity or editor metadata. */
export const applyFileReadResult = <T extends { id: string; code: any; savedCode: any; name?: string; path?: string }>(
    boards: T[], loaded: any, observation: FileReadObservation = captureFileObservation(),
): T[] => boards.map(board => {
    if (!isTabOnFile(board, loaded, true)) return board;
    const current = board.savedCode === loaded.savedCode ? board : { ...board, savedCode: loaded.savedCode };
    const original = board as T & { type?: string; savedBaseline?: { status: string; conflict?: true } };
    const mismatch = original.type === 'dsh' && (original.savedBaseline?.conflict || original.savedBaseline?.status === 'unconfirmed' ||
        (original.savedBaseline?.status === 'confirmed'
            ? observation.writerId !== board.id && board.savedCode !== loaded.savedCode
            : observation.requiresConfirmedBaseline));
    return stampFileSnapshot(current, board.path! + board.name!, mismatch ? { ...observation, conflict: true } : observation);
});

/** A lost response cannot confirm the old baseline: the server may already have written the file. */
export const invalidateFileSaveResult = <T extends { name?: string; path?: string; id: string; savedCode: any }>(
    boards: T[], target: { path: string; name: string },
): T[] => boards.map(board => isTabOnFile(board, target, true)
    ? { ...board, savedCode: false, savedBaseline: createUnconfirmedBaseline() } : board);

// A personal file must not claim the example again, even after a later detach.
export function clearLinkedTemplate<T extends { path: string; template?: unknown; templateKey?: string; _CHEAT_SHEET?: boolean }>(board: T): T {
    if (!board.path || !('template' in board || 'templateKey' in board || '_CHEAT_SHEET' in board)) return board;
    const file = { ...board };
    delete file.template;
    delete file.templateKey;
    delete file._CHEAT_SHEET;
    return file;
}

/** Reuse each format's existing saved-state comparison, including WRK/DSH/TAZ. */
export const hasBoardContentChanged = (board: any, previous: any): boolean => {
    if (board.type !== previous.type) return true;
    const submitted = previous.type === 'taz'
        ? createTazBoardSnapshot(previous)
        : getBoardSaveData(previous);
    return !isBoardContentSaved(applyBoardSaveResult(board, previous.type, submitted));
};


/** Common Save As protection for text, worksheet, dashboard and TAZ editors. */
export const applySaveAsResult = <T extends {id: string; name: string; path: string; type: string; code: any; savedCode: any}>(
    boards: T[], options: {
        owner: {id: string; name: string; path: string};
        target: {name: string; path: string};
        fileType: string; submitted: any; sourceIsCurrent: boolean; confirmed: boolean;
        observation?: FileObservation;
        previousBoards?: ReadonlyMap<string, any>;
        hasDirtyPanel?: (id: string) => boolean;
        isSaving: (board: T) => boolean;
    },
): T[] => {
    const {owner, target, fileType, submitted, sourceIsCurrent, confirmed, previousBoards, isSaving, observation = captureFileObservation()} = options;
    // Protect the destination even if the writer has since closed or another save is in flight.
    const protectedDestinations = boards.filter(board => board.id !== owner.id && options.hasDirtyPanel?.(board.id) && isTabOnFile(board, target));
    const destinationIsSaving = boards.some(board => board.id !== owner.id && isTabOnFile(board, target, true) && isSaving(board));
    if (protectedDestinations.length) boards = boards.map(board => protectedDestinations.includes(board) ? detachFile(board) : board);
    if (destinationIsSaving) {
        return applyFileSaveResult(boards, target, fileType, submitted, observation).map(board =>
            board.id === owner.id && sourceIsCurrent && isTabOnFile(board, target, true)
                ? detachFile(board) : board);
    }
    if (!sourceIsCurrent) return applyFileSaveResult(boards, target, fileType, submitted, observation);
    const protectedBoards = confirmed ? boards.map(board => {
        if (board.id === owner.id || !isTabOnFile(board, target, true)) return board;
        const previous = previousBoards?.get(board.id);
        // Without an opening snapshot, retain any dirty destination as a draft.
        const changed = previousBoards ? !previous || previous.path !== board.path || previous.name !== board.name || hasBoardContentChanged(board, previous) : !isBoardContentSaved(board);
        return changed ? detachFile(board) : board;
    }) : boards;
    const linked = afterOverwrite(protectedBoards, {...target, currentTabId: owner.id, confirmed}, board => clearLinkedTemplate({
        ...board, name: target.name, path: target.path,
    }));
    return applyFileSaveResult(linked, target, fileType, submitted, observation);
};

/** Publish only the file binding. Editing state, IDs and new draft tabs survive. */
export const applyFileMoveResult = <T extends {path: string; name: string; savedCode: any}>(
    boards: T[], destination: (path: string) => string | null | undefined, observation = captureFileObservation(),
    versionBeforeMutation?: (path: string) => number,
): T[] => boards.map(board => {
    if (!board.path) return board;
    const target = destination(board.path + board.name);
    if (target === undefined) return board;
    if (target === null) return detachFile(board);
    const source = board.path + board.name;
    const conflict = dashboardConflict(board, source, versionBeforeMutation?.(source));
    const separator = target.lastIndexOf('/');
    return stampFileSnapshot({...board, path: target.slice(0, separator + 1), name: target.slice(separator + 1)}, target, conflict ? { ...observation, conflict: true } : observation);
});

/** A confirmed deletion closes clean proven aliases. Edited or unproven
 * editors keep their content as drafts through the existing move binding rules. */
export const applyFileDeleteResult = <T extends {path: string; name: string; savedCode: any}>(
    boards: T[], relation: (path: string) => 'same' | 'different' | 'unknown',
    dirty: (board: T) => boolean = () => false,
): T[] => applyFileMoveResult(
    boards.filter(board => !board.path || relation(board.path + board.name) !== 'same' || dirty(board) || !isBoardContentSaved(board)),
    path => relation(path) === 'different' ? undefined : null,
);
