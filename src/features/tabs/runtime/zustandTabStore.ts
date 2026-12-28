import { detachFile, hasDirtyPanel } from './panelDialog';
import { useMemo } from 'react';
import type { GBoardListType as Board } from './types';
import type { TabId, TabsState } from '../core';
import { createTabStore, type TabStoreApi } from '../store/createTabStore';
import { appTabOptions, defaultTabStore, TabStoreProvider, useTabStoreApi } from '../store/TabStoreContext';
import { useTabSelector } from '../store/selectors';
import { getTabSessionRevision } from './sessionExit';
import { fromBoardDraft } from './boardProjection';
import { createBoardTransaction, readMeta, revisions, type TabTransaction, type TabUpdater } from './boardTransaction';

export type { TabTransaction, TabAdapterMeta, TabStateSnapshot, TabRevisions } from './boardTransaction';
export { sameData } from './boardProjection';
export { defaultTabStore as defaultTabsRuntimeStore, TabStoreProvider as TabsRuntimeProvider, useTabStoreApi as useTabsRuntimeStore };
export type TabsRuntimeStore = TabStoreApi;

export interface TabsRuntimeOptions {
    initialBoards?: Board[];
    initialSelectedTab?: string;
}

export function createTabsRuntimeStore({ initialBoards, initialSelectedTab }: TabsRuntimeOptions = {}) {
    const sessionRevision = getTabSessionRevision();
    let initialState: TabsState | undefined;
    if (initialBoards?.length) {
        const order = initialBoards.map(board => board.id as TabId);
        initialState = {
            sessionRevision, order, activeTabId: (initialSelectedTab as TabId | undefined) ?? order[0],
            tabById: Object.fromEntries(initialBoards.map(board => [board.id, fromBoardDraft(board)])),
        };
    }
    return createTabStore({ ...appTabOptions, initialSessionRevision: sessionRevision, initialState });
}

export function useTabRuntimeMeta() {
    const store = useTabStoreApi();
    const state = useTabSelector(state => state);
    return useMemo(() => readMeta(store, state), [store, state]);
}

export function useTabPanels(boards: Board[]) {
    const meta = useTabRuntimeMeta();
    return useMemo(() => {
        const byId = new Map(boards.map(board => [board.id, board]));
        return meta.panelOrder.map(id => ({ board: byId.get(id)!, tabMeta: revisions(meta.tabById[id])! }));
    }, [boards, meta]);
}

export function useTabTransaction() {
    const store = useTabStoreApi();
    return useMemo(() => {
        const tx = createBoardTransaction(store);
        return <T>(fn: (tx: TabTransaction) => T) => store.run(() => fn(tx));
    }, [store]);
}

export function useReadTabsTransaction() {
    const store = useTabStoreApi();
    return useMemo(() => {
        const { getBoards, getSelectedTabId, getSessionRevision, getTabMeta, getStateSnapshot } = createBoardTransaction(store);
        return { getBoards, getSelectedTabId, getSessionRevision, getTabMeta, getStateSnapshot };
    }, [store]);
}

type CloseEffects = { closePkgView?: (appName: string) => void };

export function useTabRuntimeCommands() {
    const store = useTabStoreApi();
    const { commands, latestRequests } = store;
    const run = useTabTransaction();
    return useMemo(() => {
        const updateTabs = (updater: TabUpdater, options?: { intent?: 'edit' | 'save'; userAction?: boolean }) =>
            run(tx => tx.updateTabs(updater, options));
        const selectTab = (id: string) => commands.selectTab(id as TabId);
        const openOrSelectTab = (board: Board, matches?: (existing: Board) => boolean) => run(tx => {
            const existing = tx.getBoards().find(item => item.id === board.id || matches?.(item));
            if (existing) selectTab(existing.id);
            else tx.updateTabs(boards => ({ boards: [...boards, board], selectedTabId: board.id }));
            return tx.getStateSnapshot();
        });
        const close = (command: 'closeTab' | 'closeOtherTabs' | 'closePkgSession') => (id: string, effects?: CloseEffects) => {
            const apps = run(tx => {
                const { order, tabById } = tx.getState();
                if (command === 'closePkgSession' || !tabById[id as TabId]) return commands[command](id as TabId);
                const targets = order.filter(tab => command === 'closeTab' ? tab === id : tab !== id);
                const keep = new Set(targets.filter(tab => hasDirtyPanel(store, tab)));
                if (!keep.size) return commands[command](id as TabId);
                tx.updateTabs(boards => ({ boards: boards.map(board => keep.has(board.id as TabId) ? detachFile(board) : board) }));
                const closed = targets.flatMap(tab => keep.has(tab) ? [] : [...tx.closeTab(tab)]);
                if (command === 'closeOtherTabs') selectTab(id);
                return closed;
            });
            for (const name of apps) effects?.closePkgView?.(name);
        };
        return {
            updateTabs, selectTab,
            closeTab: close('closeTab'),
            closeOtherTabs: close('closeOtherTabs'),
            closePkgSession: close('closePkgSession'),
            reorderTabById: (id: string, target: string | number) => {
                const to = typeof target === 'number' ? commands.getState().order[target] : target as TabId;
                if (to) commands.reorderTabById(id as TabId, to);
            },
            addNewTab: () => { commands.openTab({ kind: 'new' }); },
            selectSidePanel: commands.selectSidePanel,
            selectTabAt: (index: number) => {
                const id = commands.getState().order[index];
                if (id) commands.selectTab(id);
            },
            updateBoards: (update: (boards: Board[]) => Board[]) => updateTabs(boards => ({ boards: update(boards) })),
            openOrSelectTab,
            appendAndSelectTab: (board: Board) => openOrSelectTab(board),
            replaceTabById: (id: string, replacement: Board) =>
                updateTabs(boards => ({ boards: boards.map(board => board.id === id ? { ...replacement, id } : board) })),
            allocateTabId: commands.allocateTabId,
            getLatestRequestController: () => latestRequests,
        };
    }, [commands, latestRequests, run, store]);
}
