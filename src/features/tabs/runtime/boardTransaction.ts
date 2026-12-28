import { fileLinkRevision, isPinnedTab, type TabId, type TabRecord, type TabsState } from '../core';
import type { TabStoreApi } from '../store/createTabStore';
import { cacheBoardView, editorContent, fromBoardDraft, sameData, toBoardList, toBoardView } from './boardProjection';
import type { GBoardListType as Board } from './types';

export function revisions(tab?: TabRecord) {
    if (!tab) return;
    const { meta, payload } = tab;
    return {
        remountRevision: meta.remountRevision, externalSyncRevision: meta.externalSyncRevision,
        userEditRevision: meta.userEditRevision, fileLinkRevision: fileLinkRevision(payload) ?? 0,
        selectedTableRevision: payload.kind === 'DataViewer' ? payload.page.selectedTableRevision : 0,
    };
}

export type TabRevisions = NonNullable<ReturnType<typeof revisions>>;

export interface TabAdapterMeta {
    readonly storeKey: symbol;
    readonly sessionRevision: number;
    readonly nextSeq: number;
    readonly panelOrder: readonly string[];
    readonly tabById: Readonly<Partial<Record<string, TabRecord>>>;
}

export interface TabStateSnapshot {
    boards: Board[];
    selectedTabId: string;
    meta: TabAdapterMeta;
}

export type TabUpdater = (boards: Board[], selectedTabId: string, meta: TabAdapterMeta) =>
    Partial<Pick<TabStateSnapshot, 'boards' | 'selectedTabId'>>;

export function readMeta(store: TabStoreApi, state: TabsState): TabAdapterMeta {
    return {
        storeKey: store.storeKey, sessionRevision: state.sessionRevision, nextSeq: store.getNextSeq(),
        panelOrder: store.getPanelIds(state), tabById: state.tabById,
    };
}

// Only apply the keys changed by the outer updater to the current draft.
function mergeFields<T extends object>(before: T, after: T, current: T): T {
    if (before === current) return after;
    const merged = { ...current };
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (sameData(Reflect.get(before, key), Reflect.get(after, key))) continue;
        if (key in after) Reflect.set(merged, key, Reflect.get(after, key));
        else Reflect.deleteProperty(merged, key);
    }
    return merged;
}

function rebase(before: Board, after: Board, current: Board): Board {
    const merged = mergeFields(before, after, current);
    // Dashboard settings are edited independently of the panel list.
    if (before.dashboard && after.dashboard && current.dashboard
        && before.dashboard !== current.dashboard && merged.dashboard !== current.dashboard) {
        merged.dashboard = mergeFields(before.dashboard, after.dashboard, current.dashboard);
    }
    return merged;
}

function editBoard(store: TabStoreApi, tab: TabRecord, board: Board, intent: 'edit' | 'save' = 'edit') {
    const next = fromBoardDraft(board, tab);
    if (next === tab) return;
    const { commands } = store;
    const id = tab.meta.id;
    const owner = { sessionRevision: store.getState().sessionRevision, ownerTabId: id, remountRevision: tab.meta.remountRevision };
    const { payload } = next;
    if (payload.kind === tab.payload.kind && ('document' in payload || payload.kind === 'unknown')
        && !sameData(editorContent(tab), editorContent(next))) {
        commands.updateTabDocument(owner, payload);
    }
    commands.replaceTabPayload(owner, payload, intent);
    // A legacy editor can replace its renderer while retaining the original filename.
    // Keep file classification tied to the name and reject callbacks from the former renderer.
    if (tab.payload.kind === payload.kind && toBoardView(tab).type !== toBoardView(next).type) {
        commands.bumpRemountRevision(id);
    }
    const updated = store.getTab(id);
    if (updated && updated !== tab) cacheBoardView(updated, toBoardView(next));
}

function updateBoards(store: TabStoreApi, before: TabsState, boards: Board[], intent: 'edit' | 'save' = 'edit') {
    const { commands } = store;
    const desired = new Set(boards.map(board => board.id as TabId));
    const current = store.getState();
    const deferred: Board[] = [];
    for (const board of boards) {
        const id = board.id as TabId;
        const old = before.tabById[id];
        const live = store.getTab(id);
        if (!old) {
            if (!live) {
                commands.insertTab(fromBoardDraft(board));
                if (!store.getTab(id)) deferred.push(board);
            }
        } else if (live && old.meta.remountRevision === live.meta.remountRevision && board !== toBoardView(old)) {
            editBoard(store, live, rebase(toBoardView(old), board, toBoardView(live)), intent);
        }
    }
    const beforeClose = new Set(store.getState().order);
    for (const id of before.order) {
        if (!desired.has(id) && store.getTab(id) === before.tabById[id]) commands.closeTab(id, false);
    }
    if (deferred.length) {
        const fallbacks = store.getState().order.filter(id => !beforeClose.has(id));
        let inserted = false;
        for (const board of deferred) {
            const id = board.id as TabId;
            if (!store.getTab(id)) {
                commands.insertTab(fromBoardDraft(board));
                if (store.getTab(id)) inserted = true;
            }
        }
        if (inserted) {
            for (const id of fallbacks) {
                if (!desired.has(id) && store.getTab(id)) commands.closeTab(id, false);
            }
        }
    }
    // Preserve a nested drag's relative order among surviving tabs when the outer
    // updater only added or removed tabs without reordering existing ones.
    const liveIds = new Set(store.getState().order);
    const seen = new Set<TabId>();
    let targetOrder: TabId[] = [];
    for (const board of boards) {
        const id = board.id as TabId;
        if (liveIds.has(id) && !seen.has(id)) {
            seen.add(id);
            targetOrder.push(id);
        }
    }
    const protectedSurvivors = store.getState().order.some(id => !desired.has(id));
    if (current.order !== before.order || protectedSurvivors) {
        const beforeSurvivors = before.order.filter(id => liveIds.has(id) && desired.has(id));
        const outerSurvivors = targetOrder.filter(id => !!before.tabById[id]);
        const outerKeptSurvivorOrder = outerSurvivors.length === beforeSurvivors.length
            && outerSurvivors.every((id, i) => id === beforeSurvivors[i]);
        if (outerKeptSurvivorOrder) {
            const outerAdded = new Set(targetOrder.filter(id => !before.tabById[id]));
            if (outerAdded.size === 0) return;
            const innerWithoutOuterAdded = store.getState().order.filter(id => !outerAdded.has(id));
            const merged: TabId[] = [];
            let outerCursor = 0;
            const flushOuterAdded = () => {
                while (outerCursor < targetOrder.length && !before.tabById[targetOrder[outerCursor]]) {
                    merged.push(targetOrder[outerCursor++]);
                }
            };
            flushOuterAdded();
            for (const id of innerWithoutOuterAdded) {
                merged.push(id);
                if (before.tabById[id] && desired.has(id) && outerCursor < targetOrder.length) {
                    outerCursor++;
                    flushOuterAdded();
                }
            }
            while (outerCursor < targetOrder.length) merged.push(targetOrder[outerCursor++]);
            targetOrder = merged;
        }
    }
    // the pinned tab keeps its place, and the others are put in order after it
    let index = store.getState().order.filter(id => isPinnedTab(store.getState(), id)).length;
    for (const id of targetOrder) {
        if (!store.getTab(id) || isPinnedTab(store.getState(), id)) continue;
        const at = store.getState().order[index++];
        if (at !== id) commands.reorderTabById(id, at);
    }
}

export function createBoardTransaction(store: TabStoreApi) {
    const { commands, getState } = store;
    const getBoards = () => toBoardList(getState());
    const getSelectedTabId = (): string => getState().activeTabId;
    const getStateSnapshot = (): TabStateSnapshot => ({
        boards: getBoards(), selectedTabId: getSelectedTabId(), meta: readMeta(store, getState()),
    });
    function updateTabs(updater: TabUpdater, options?: { intent?: 'edit' | 'save'; userAction?: boolean }) {
        const before = getState();
        const snapshot = getStateSnapshot();
        const patch = updater(snapshot.boards, snapshot.selectedTabId, snapshot.meta);
        if (getState().sessionRevision !== before.sessionRevision) return getStateSnapshot();
        if (patch.boards && patch.boards !== snapshot.boards) updateBoards(store, before, patch.boards, options?.intent ?? 'edit');
        const requested = patch.selectedTabId as TabId | undefined;
        if (requested && requested !== before.activeTabId && requested !== getState().activeTabId) {
            commands.selectTab(requested, options?.userAction ?? true);
        }
        return getStateSnapshot();
    }
    return {
        ...commands, getBoards, getSelectedTabId, getStateSnapshot, updateTabs,
        closeTab: (id: string, userAction = true) => commands.closeTab(id as TabId, userAction),
        getSessionRevision: () => getState().sessionRevision,
        getTabMeta: (id: string) => revisions(store.getTab(id as TabId)),
        getLatestRequestController: () => store.latestRequests,
    };
}

export type TabTransaction = ReturnType<typeof createBoardTransaction>;
