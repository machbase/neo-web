import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { GBoardListType as Board } from './types';
import { useTabTransaction } from './zustandTabStore';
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
        const commitSave = (edit: (board: Board) => Board) => run(tx => {
            if (!matches(tx.getState())) return;
            tx.updateTabs(boards => ({
                boards: boards.map(board => board.id === owner.ownerTabId ? edit(board) : board),
            }), { intent: 'save' });
            const updated = tx.getTab(owner.ownerTabId);
            return updated && toBoardView(updated);
        });
        return { ...owner, matches, read, update, commitSave };
    }, [owner, run]);
}

export function useTabDialog(ownerTabId: string, pinFile = false) {
    const owner = useTabOwner(ownerTabId, pinFile);
    const [dialogInstanceId] = useState(() => Symbol('dialog'));
    const open = useRef<symbol | undefined>(dialogInstanceId);
    useLayoutEffect(() => {
        open.current = dialogInstanceId;
        return () => { open.current = undefined; };
    }, [dialogInstanceId]);
    return useMemo(() => ({
        ...owner, dialogInstanceId,
        dismiss: () => { open.current = undefined; },
        isOpen: () => open.current === dialogInstanceId,
        current: () => open.current === dialogInstanceId ? owner.read() : undefined,
    }), [owner, dialogInstanceId]);
}
