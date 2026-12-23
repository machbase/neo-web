import { useMemo } from 'react';
import {
    hasPendingBoardSave, hasPendingFileWrite, isFileSnapshotCurrent, isFileStateUnconfirmed, useTabFileQueueState,
} from '@/api/repository/fileWriteQueue';
import { deriveActiveSidebarState, formatTabTitleForDisplay, resolveTabListItemView,
    type TabId, type TabListSurface, type TabRecord, type TabsState } from '../core';
import { useTabStoreApi } from '../store/TabStoreContext';
import { useTabSelector, useTabShallowSelector } from '../store/selectors';
import { fromBoardDraft, toBoardList, toBoardView } from './boardProjection';
import { revisions } from './boardTransaction';
import type { GBoardListType } from './types';

export { useTabOrder, usePinnedTabId, useTabPanelIds, useActiveTabId as useSelectedTabId, useActiveTabKind,
    useTabSelector, useTabShallowSelector } from '../store/selectors';

export function useTabMetaById(tabId: string | undefined) {
    return useTabShallowSelector(state => revisions(tabId ? state.tabById[tabId as TabId] : undefined));
}

export function filePathOf({ payload }: TabRecord) {
    const source = 'fileLink' in payload ? payload.fileLink : 'fileSource' in payload ? payload.fileSource : undefined;
    return source?.status === 'linked' ? source.file.path + source.file.name : '';
}

export function useTabListItem(tabId: string, surface: TabListSurface, suppliedBoard?: GBoardListType) {
    const { contentSaved } = useTabStoreApi();
    const supplied = useMemo(() => suppliedBoard && fromBoardDraft(suppliedBoard), [suppliedBoard]);
    const item = useTabShallowSelector(state => {
        const tab = state.tabById[tabId as TabId] ?? supplied;
        if (!tab) return undefined;
        const filePath = filePathOf(tab);
        const view = resolveTabListItemView(tab, state.activeTabId, surface, {
            contentSaved,
            hasPendingWrite: hasPendingBoardSave(tabId) || (!!filePath && hasPendingFileWrite(filePath)),
            isFileSnapshotCurrent: !filePath || isFileSnapshotCurrent(toBoardView(tab), filePath),
            isUnconfirmed: filePath && isFileStateUnconfirmed(filePath) ? true : undefined,
        });
        const title = formatTabTitleForDisplay(view);
        const type = toBoardView(tab).type;
        // A plain file title has no message key or argument.
        if (view.titleKind === 'plainText') {
            const { titleKey, titleParam, ...plain } = view;
            const item: typeof plain & { titleKey?: undefined; titleParam?: undefined } = plain;
            return { ...item, title, type, filePath };
        }
        return { ...view, title, type, filePath };
    });
    useTabFileQueueState(tabId, item?.filePath ?? '');
    return item;
}

export function useTabBoards() {
    return useTabSelector(toBoardList);
}

export function useSelectedBoard() {
    return useTabSelector(state => toBoardView(state.tabById[state.activeTabId]!));
}

export function useSelectedTabFilePath() {
    return useTabSelector(state => filePathOf(state.tabById[state.activeTabId]!));
}

export function useTabById(tabId: string | undefined) {
    return useTabSelector(state => {
        const tab = tabId ? state.tabById[tabId as TabId] : undefined;
        return tab && toBoardView(tab);
    });
}

const active = (state: TabsState) => deriveActiveSidebarState(state);
export const useActiveTimer = () => useTabSelector(state => active(state).timer);
export const useActiveBridge = () => useTabSelector(state => active(state).bridge);
export const useActiveSubr = () => useTabSelector(state => active(state).subscriber);
export const useActiveKey = () => useTabSelector(state => active(state).key);
export const useActiveToken = () => useTabSelector(state => active(state).token);
export const useActiveShell = () => useTabSelector(state => active(state).shell);
export const useActiveCamera = () => useTabSelector(state => {
    const { camera, event } = active(state);
    return camera ?? event;
});
