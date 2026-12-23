import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { isPinnedTab, resolveTabListItemView } from '@/features/tabs/core';
import type { TabId, TabListItemView, TabListSurface, TabsState } from '@/features/tabs/core';
import { useTabStoreApi } from './TabStoreContext';

export function useTabSelector<T>(selector: (state: TabsState) => T): T {
    return useStore(useTabStoreApi(), selector);
}

export function useTabShallowSelector<T>(selector: (state: TabsState) => T): T {
    return useStore(useTabStoreApi(), useShallow(selector));
}

export function useTabListItem(
    tabId: TabId,
    surface: TabListSurface,
    options?: { isQueueBusy?: boolean; isUnconfirmed?: boolean }
): TabListItemView | undefined {
    const { contentSaved } = useTabStoreApi();
    return useTabShallowSelector(state => {
        const tab = state.tabById[tabId];
        if (!tab) return undefined;
        return resolveTabListItemView(tab, state.activeTabId, surface, {
            contentSaved,
            hasPendingWrite: options?.isQueueBusy,
            isUnconfirmed: options?.isUnconfirmed,
        });
    });
}

export function useTabOrder() {
    return useTabSelector(state => state.order);
}

/** The tab that is always there (core/reducer isPinnedTab). */
export function usePinnedTabId(): TabId | undefined {
    return useTabSelector(state => state.order.find(id => isPinnedTab(state, id)));
}

export function useTabPanelIds(): readonly TabId[] {
    return useTabSelector(useTabStoreApi().getPanelIds);
}

export function useActiveTabId() {
    return useTabSelector(state => state.activeTabId);
}

export function useActiveTabKind() {
    return useTabSelector(state => state.tabById[state.activeTabId]!.payload.kind);
}

export function useTabById(tabId: TabId) {
    return useTabSelector(state => state.tabById[tabId]);
}

export function useTabCommands() {
    return useTabStoreApi().commands;
}
