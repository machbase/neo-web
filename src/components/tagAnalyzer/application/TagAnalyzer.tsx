import { useLayoutEffect, useRef, useState } from 'react';
import Board from '../board/Board';
import { Page } from '@/design-system/components';
import type { BoardInfo } from '../board/boardModel';
import { useTagAnalyzerAppState } from './useTagAnalyzerAppState';

export default function TagAnalyzer({ info }: { info: BoardInfo }) {
    const {
        isActiveTab: sIsActiveTab,
        isLoading,
        metadataReady,
        rollupTableList,
        handleFileSaved,
        updateSavedBoard: handleSavedBoard,
        reportUnsavedChanges,
        updateRuntimeBoard,
        getSaveBoards,
    } = useTagAnalyzerAppState(info);

    // The board is absent during the first metadata request. Keep one intent
    // for this active tab until its own save listener takes over.
    const pendingShortcut = useRef(false);
    useLayoutEffect(() => {
        if (!sIsActiveTab) pendingShortcut.current = false;
        if (!isLoading) return;
        const buffer = (event: KeyboardEvent) => {
            if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return;
            event.preventDefault();
            event.stopImmediatePropagation();
            pendingShortcut.current = true;
        };
        document.addEventListener('keydown', buffer, true);
        return () => document.removeEventListener('keydown', buffer, true);
    }, [isLoading, sIsActiveTab]);
    // Panels enter here on their first activation. A switch away cancels
    // the request, but must not mount an empty Board before the retry.
    // Standalone workspaces that start inactive still render immediately.
    const [startedActive] = useState(sIsActiveTab);
    if (isLoading || (startedActive && !metadataReady)) return null;

    return (
        <div
            data-testid={sIsActiveTab ? 'tag-analyzer-board' : undefined}
            style={{ position: 'relative', width: '100%', height: '100%' }}
        >
            <Page>
                <Board
                    key={info.id}
                    info={info}
                    pendingShortcut={pendingShortcut}
                    isActiveTab={sIsActiveTab}
                    rollupTableList={rollupTableList}
                    onSavedBoard={handleSavedBoard}
                    onRuntimeChange={updateRuntimeBoard}
                    getSaveBoards={getSaveBoards}
                    onFileSaved={handleFileSaved}
                    onUnsavedChangesChange={reportUnsavedChanges}
                />
            </Page>
        </div>
    );
}
