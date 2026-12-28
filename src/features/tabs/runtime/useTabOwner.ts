import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { GBoardListType as Board } from './types';
import { clearPanelDialog, isPanelDialogCurrent, markPanelDirty, registerPanelDialog } from './panelDialog';
import { useTabsRuntimeStore, useTabTransaction } from './zustandTabStore';
import { matchesOwnerSnapshot, type TabId, type TabsState } from '../core';
import { toBoardView } from './boardProjection';
import { getTabSessionRevision } from './sessionExit';

// A mounted editor follows its document across moves. Only file dialogs
// additionally pin the link that was current when they opened.
export function useTabOwner(ownerTabId: string, pinFile = false) {
    const run = useTabTransaction();
    // Capture once at mount. Each later command checks the live revisions itself.
    const [owner] = useState(() => run(tx => ({
        ownerTabId: ownerTabId as TabId,
        sessionRevision: tx.getSessionRevision(),
        remountRevision: tx.getTabMeta(ownerTabId)?.remountRevision ?? 0,
        fileLinkRevision: pinFile ? tx.getTabMeta(ownerTabId)?.fileLinkRevision ?? 0 : undefined,
    })));
    return useMemo(() => {
        const matches = (current: Pick<TabsState, 'tabById' | 'sessionRevision'>) =>
            owner.sessionRevision === getTabSessionRevision() && matchesOwnerSnapshot(current, owner);
        const read = (activeOnly = false) => run(tx => {
            if (!matches(tx.getState()) || (activeOnly && tx.getSelectedTabId() !== owner.ownerTabId)) return;
            return toBoardView(tx.getTab(owner.ownerTabId)!);
        });
        const update = (edit: (board: Board) => Board, activeOnly = false) => {
            const updated = run(tx => {
                if (!matches(tx.getState()) || (activeOnly && tx.getSelectedTabId() !== owner.ownerTabId)) return;
                tx.updateTabs(boards => ({
                    boards: boards.map(board => board.id === owner.ownerTabId ? edit(board) : board),
                }));
                const current = tx.getTab(owner.ownerTabId);
                return current && toBoardView(current);
            });
            return updated && read() ? updated : undefined;
        };
        const tryCommit = (edit: (board: Board) => Board | undefined, activeOnly = false): CommitResult => run(tx => {
            if (!matches(tx.getState()) || (activeOnly && tx.getSelectedTabId() !== owner.ownerTabId)) return { status: 'stale' };
            const current = toBoardView(tx.getTab(owner.ownerTabId)!);
            const next = edit(current);
            if (!next) return { status: 'conflict' };
            if (!matches(tx.getState()) || current !== toBoardView(tx.getTab(owner.ownerTabId)!)) return { status: 'stale' };
            tx.updateTabs(boards => ({ boards: boards.map(board => board.id === owner.ownerTabId ? next : board) }));
            const nextBoard = read(activeOnly);
            return nextBoard ? { status: 'committed', nextBoard } : { status: 'stale' };
        });
        const commitSave = (edit: (board: Board) => Board) => run(tx => {
            if (!matches(tx.getState())) return;
            tx.updateTabs(boards => ({
                boards: boards.map(board => board.id === owner.ownerTabId ? edit(board) : board),
            }), { intent: 'save' });
            const updated = tx.getTab(owner.ownerTabId);
            return updated && toBoardView(updated);
        });
        return { ...owner, matches, read, update, tryCommit, commitSave };
    }, [owner, run]);
}

type CommitResult = { status: 'committed'; nextBoard: Board } | { status: 'stale' } | { status: 'conflict' };

export function useTabDialog(ownerTabId: string, pinFile = false, panelEditor = false) {
    const store = useTabsRuntimeStore();
    const owner = useTabOwner(ownerTabId, pinFile);
    const [dialogInstanceId] = useState(() => Symbol('dialog'));
    const open = useRef<symbol | undefined>(dialogInstanceId);
    useLayoutEffect(() => {
        open.current = dialogInstanceId;
        const clear = panelEditor && registerPanelDialog(store, owner, dialogInstanceId);
        return () => { open.current = undefined; if (clear) clear(); };
    }, [dialogInstanceId, owner, panelEditor, store]);
    return useMemo(() => {
        const isOpen = () => open.current === dialogInstanceId && (!panelEditor || isPanelDialogCurrent(store, owner.ownerTabId, dialogInstanceId));
        return {
            ...owner, dialogInstanceId, isOpen,
            dismiss: () => {
                open.current = undefined;
                if (panelEditor) clearPanelDialog(store, owner.ownerTabId, dialogInstanceId);
            },
            markDirty: () => { if (panelEditor && isOpen()) markPanelDirty(store, owner.ownerTabId, dialogInstanceId); },
            tryCommit: (...args: Parameters<typeof owner.tryCommit>): CommitResult =>
                isOpen() ? owner.tryCommit(...args) : { status: 'stale' },
            current: () => isOpen() ? owner.read() : undefined,
        };
    }, [owner, dialogInstanceId, panelEditor, store]);
}
