import type { TFunction } from 'i18next';
import { TAZ_FORMAT_VERSION } from '../persistence/tazFormat';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSelectedTabId, useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { useFileTreeRefresh } from '@/hooks/useFileTreeRefresh';
import { applyFileReadResult, applyFileSaveResult, applySaveAsResult, hasBoardContentChanged, invalidateFileSaveResult } from '@/utils/boardSaveResult';
import { hasPendingBoardSave } from '@/utils/boardFileSave';
import type { SavedBoardOptions } from '../board/useBoardSave';
import type { BoardInfo } from '../board/boardModel';
import { getSeriesIssue, localizeSeriesIssue, type SeriesIssue } from '../seriesIssue';
import { tableMetadataApi } from '../api/tableMetadataApi';
import type { RollupTableMap } from '../api/rollupMetadata';
import { useLatestAsyncRequest } from '../hooks/useLatestAsyncRequest';

export type TagAnalyzerAppNotice =
    | { kind: 'rollup-error'; issue: SeriesIssue | null }
    | { kind: 'outdated-format'; version: string; current: string }
    | { kind: 'external-warning'; message: string };

export function localizeTagAnalyzerAppNotice(notice: TagAnalyzerAppNotice, t: TFunction): { variant: 'error' | 'warning'; message: string } {
    switch (notice.kind) {
        case 'rollup-error':
            return { variant: 'error', message: notice.issue ? localizeSeriesIssue(notice.issue, t) : t('series-editor.rollup-failed.error') };
        case 'outdated-format':
            return { variant: 'warning', message: t('taz-format.outdated.label', { version: notice.version, current: notice.current }) };
        case 'external-warning':
            return { variant: 'warning', message: notice.message };
    }
}

export function useTagAnalyzerAppState(info: BoardInfo, onNotice?: (notice: TagAnalyzerAppNotice) => void) {
    const selectedTab = useSelectedTabId();
    const refreshFileTree = useFileTreeRefresh();
    const { getBoards } = useReadTabsTransaction();
    const { updateBoards: updateBoardList, updateTabs } = useTabRuntimeCommands();
    const [rollupTableList, setRollupTableList] = useState<RollupTableMap>();
    const isActiveTab = selectedTab === info.id;
    const onNoticeRef = useRef(onNotice);
    onNoticeRef.current = onNotice;

    useLatestAsyncRequest({
        enabled: isActiveTab && rollupTableList === undefined,
        requestKey: info.id,
        fetch: () => tableMetadataApi.fetchRollupMetadata(),
        onSuccess: setRollupTableList,
        onError: (error) => {
            setRollupTableList({});
            onNoticeRef.current?.({ kind: 'rollup-error', issue: getSeriesIssue(error) ?? null });
        },
    });

    // Cloning a tab must not replay the same warning.
    const { loadWarning } = info;
    const outdatedVersion =
        loadWarning && typeof loadWarning === 'object' && 'code' in loadWarning
        && loadWarning.code === 'outdated-format' && typeof loadWarning.params?.version === 'string'
            ? loadWarning.params.version
            : undefined;
    const externalWarning =
        typeof loadWarning === 'string'
            ? loadWarning
            : loadWarning && typeof loadWarning === 'object' && 'kind' in loadWarning
              && loadWarning.kind === 'external' && typeof loadWarning.message === 'string'
                ? loadWarning.message
                : undefined;
    useEffect(() => {
        if (outdatedVersion !== undefined) {
            onNoticeRef.current?.({ kind: 'outdated-format', version: outdatedVersion, current: TAZ_FORMAT_VERSION });
        } else if (externalWarning) {
            onNoticeRef.current?.({ kind: 'external-warning', message: externalWarning });
        }
    }, [outdatedVersion, externalWarning]);

    const getSaveBoards = useCallback(() => getBoards() as unknown as BoardInfo[], [getBoards]);

    // Keep the shared tab's content current; savedCode belongs to successful writes only.
    const updateRuntimeBoard = useCallback((runtime: BoardInfo) => {
        updateBoardList(boards => boards.map(board => {
            if (board.id !== runtime.id || board.path !== runtime.path || board.name !== runtime.name) return board;
            // A blank New tab receives its document ID at the first board mount.
            const identified = runtime.documentId && !('documentId' in board) ? { ...board, documentId: runtime.documentId } : board;
            return hasBoardContentChanged(runtime, identified)
                ? { ...identified, panels: runtime.panels, boardTimeRange: runtime.boardTimeRange,
                    boardNumericRange: runtime.boardNumericRange, unreadablePanels: runtime.unreadablePanels, versionFloor: runtime.versionFloor }
                : identified;
        }));
    }, [updateBoardList]);

    const updateSavedBoard = useCallback((
        savedBoard: BoardInfo, opts?: SavedBoardOptions,
    ): BoardInfo | undefined => {
        const { boards } = updateTabs((current, selected) => {
            if (savedBoard.savedCode === false) {
                return { boards: invalidateFileSaveResult(current, savedBoard) };
            }
            const owner = opts?.owner ?? current.find(board => board.id === savedBoard.id) ?? savedBoard;
            const next = opts?.readOnly
                ? applyFileReadResult(current, savedBoard, opts?.observation)
                : opts?.acknowledgementOnly || (!opts?.saveAs && !opts?.overwritten)
                    ? applyFileSaveResult(current, savedBoard, 'taz', savedBoard, opts?.observation)
                    : applySaveAsResult(current, {
                    owner, target: savedBoard, fileType: 'taz', submitted: savedBoard, observation: opts.observation,
                    sourceIsCurrent: current.some(board => board.id === owner.id && board.path === owner.path && board.name === owner.name),
                    confirmed: !!opts?.overwritten, previousBoards: opts?.before,
                    isSaving: opts?.isSaving ?? (board => hasPendingBoardSave(board.id)),
                });
            return { boards: next, selectedTabId: next.some(board => board.id === selected) ? undefined : savedBoard.id };
        }, { userAction: false });
        return boards.find(board => board.id === savedBoard.id) as unknown as BoardInfo | undefined;
    }, [updateTabs]);

    // Board list entries are what the tab and OPEN EDITORS read; the edits themselves stay in the board.
    const reportUnsavedChanges = useCallback(
        (hasUnsavedChanges: boolean): void => {
            updateBoardList((boards) =>
                boards.some((board) => board.id === info.id && Boolean(board.hasUnsavedTazChanges) !== hasUnsavedChanges)
                    ? boards.map((board) =>
                          board.id === info.id
                              ? { ...board, hasUnsavedTazChanges: hasUnsavedChanges }
                              : board,
                      )
                    : boards,
            );
        },
        [info.id, updateBoardList],
    );

    const handleFileSaved = useCallback(
        (directoryPath: string, fileName: string, canApply?: () => boolean) =>
            refreshFileTree(`${directoryPath}${fileName}`, canApply),
        [refreshFileTree],
    );

    return {
        isActiveTab,
        metadataReady: rollupTableList !== undefined,
        isLoading: isActiveTab && rollupTableList === undefined,
        rollupTableList: rollupTableList ?? EMPTY_ROLLUP_TABLE_LIST,
        handleFileSaved,
        updateSavedBoard,
        reportUnsavedChanges,
        getSaveBoards,
        updateRuntimeBoard,
    };
}

// -------------------- Local --------------------

const EMPTY_ROLLUP_TABLE_LIST: RollupTableMap = {};
