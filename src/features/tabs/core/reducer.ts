import {
    canApplyExternalOverwrite, createInitialTabsState, matchesOwnerSnapshot,
} from './concurrency';
import type { OwnerSnapshot, OverwriteSnapshot } from './concurrency';
import type { DataViewerPageState } from './documents';
import { TAB_KIND_RULES } from './rules';
import { createTabRecord, parseTabId } from './types';
import type {
    FileTabKind, FileTabPayload, PayloadByKind, TabId, TabMeta, TabPayload, TabRecord, TabsState,
} from './types';
import { createLinkedFile, isConfirmedBaseline, isLinkedFile } from './unions';
import type { SavedBaseline } from './unions';

export const resetSession = (state: TabsState, revision = state.sessionRevision + 1): TabsState =>
    createInitialTabsState(revision);

/** The home screen's tab: always there and always first. It cannot be closed, moved, or turned into another tab (#1610). */
export const isPinnedTab = (state: TabsState, id: TabId) => state.tabById[id]?.payload.kind === 'home';

function put(state: TabsState, meta: TabMeta, payload: TabPayload): TabsState {
    const current = state.tabById[meta.id];
    if (current?.meta === meta && current.payload === payload) return state;
    return { ...state, tabById: { ...state.tabById, [meta.id]: { meta, payload } } };
}

export function selectTab(state: TabsState, id: TabId): TabsState {
    if (id === state.activeTabId || !state.tabById[id]) return state;
    return { ...state, activeTabId: id };
}

function existingTarget(state: TabsState, payload: TabPayload): TabRecord | undefined {
    const policy = TAB_KIND_RULES[payload.kind].openPolicy;
    if (policy === 'multiple') return undefined;
    for (const id of state.order) {
        const tab = state.tabById[id];
        if (tab?.payload.kind !== payload.kind) continue;
        if (policy === 'singleton') return tab;
        if (payload.kind === 'appView' && tab.payload.kind === 'appView'
            && tab.payload.page.appName === payload.page.appName) return tab;
    }
    return undefined;
}

export function openTab(state: TabsState, tab: TabRecord, activate = true): TabsState {
    const { meta: { id }, payload } = tab;
    if (parseTabId(id)?.sessionRevision !== state.sessionRevision || state.tabById[id]) return state;
    const target = existingTarget(state, payload);
    if (target) {
        const next = payload.kind === 'appView' ? state : replaceTabPayload(state, {
            sessionRevision: state.sessionRevision,
            ownerTabId: target.meta.id,
            remountRevision: target.meta.remountRevision,
        }, payload);
        return activate ? selectTab(next, target.meta.id) : next;
    }
    return insertTab(state, tab, activate);
}

// A preallocated tab can also come from a legacy editor or an imported test fixture.
export function insertTab(state: TabsState, tab: TabRecord, activate = false): TabsState {
    const id = tab.meta.id;
    const parsed = parseTabId(id);
    if ((parsed && parsed.sessionRevision !== state.sessionRevision) || state.tabById[id] || existingTarget(state, tab.payload)) {
        return state;
    }
    return {
        ...state,
        order: tab.payload.kind === 'home' ? [id, ...state.order] : [...state.order, id],
        activeTabId: activate ? id : state.activeTabId,
        tabById: { ...state.tabById, [id]: tab },
    };
}

// The store reserves fallbackId before closing the last tab. It may have issued
// (and already closed) higher ids than any currently present in state.order.
export function closeTab(state: TabsState, id: TabId, fallbackId: TabId): TabsState {
    const index = state.order.indexOf(id);
    if (index === -1 || isPinnedTab(state, id)) return state;
    if (state.order.length === 1) {
        if (parseTabId(fallbackId)?.sessionRevision !== state.sessionRevision || state.tabById[fallbackId]) return state;
        return {
            sessionRevision: state.sessionRevision,
            order: [fallbackId],
            activeTabId: fallbackId,
            tabById: { [fallbackId]: createTabRecord(fallbackId, { kind: 'new' }) },
        };
    }
    const order = state.order.filter(key => key !== id);
    const tabById = { ...state.tabById };
    delete tabById[id];
    const activeTabId = state.activeTabId === id ? order[index] ?? order[index - 1] : state.activeTabId;
    return { ...state, order, activeTabId, tabById };
}

export function closeOtherTabs(state: TabsState, id: TabId): TabsState {
    const tab = state.tabById[id];
    if (!tab) return state;
    const order = state.order.filter(key => key === id || isPinnedTab(state, key));
    if (order.length === state.order.length) return state;
    return { ...state, order, activeTabId: id, tabById: Object.fromEntries(order.map(key => [key, state.tabById[key]])) };
}

export function reorderTabById(state: TabsState, id: TabId, targetId: TabId): TabsState {
    const from = state.order.indexOf(id);
    const to = state.order.indexOf(targetId);
    if (from < 0 || to < 0 || from === to || isPinnedTab(state, id) || isPinnedTab(state, targetId)) return state;
    const order = [...state.order];
    order.splice(from, 1);
    order.splice(to, 0, id);
    return { ...state, order };
}

export function bumpRemountRevision(state: TabsState, id: TabId): TabsState {
    const tab = state.tabById[id];
    if (!tab) return state;
    const meta = { ...tab.meta, remountRevision: tab.meta.remountRevision + 1 };
    return put(state, meta, tab.payload);
}

export function bumpSelectedTableRevision(
    state: TabsState,
    id: TabId,
    table?: Omit<DataViewerPageState, 'selectedTableRevision'>,
): TabsState {
    const tab = state.tabById[id];
    if (tab?.payload.kind !== 'DataViewer') return state;
    const { page } = tab.payload;
    return put(state, tab.meta, {
        kind: 'DataViewer',
        page: { ...(table ?? page), selectedTableRevision: page.selectedTableRevision + 1 },
    });
}

// Compare plain data only, short-circuiting shared branches. Arrays, records
// and opaque objects (such as Dates) must remain distinguishable.
export function sameData(a: unknown, b: unknown, keyOrder: 'preserve' | 'ignore' = 'preserve'): boolean {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    const prototype = Object.getPrototypeOf(a);
    if (prototype !== Object.getPrototypeOf(b)) return false;
    if (prototype !== Object.prototype && prototype !== Array.prototype) return false;
    const keys = Reflect.ownKeys(a);
    const otherKeys = Reflect.ownKeys(b);
    return keys.length === otherKeys.length && keys.every((key, i) =>
        (key === otherKeys[i] || (keyOrder === 'ignore' && Object.prototype.hasOwnProperty.call(b, key)))
        && sameData(Reflect.get(a, key), Reflect.get(b, key), keyOrder)
    );
}

function needsRemount(previous: TabPayload, next: TabPayload): boolean {
    if (previous.kind !== next.kind || next.kind === 'event') return true;
    if (previous.kind === 'camera' && next.kind === 'camera') {
        return previous.page.mode !== next.page.mode || previous.page.alias !== next.page.alias
            || previous.page.cameraId !== next.page.cameraId;
    }
    if (previous.kind === 'DBTable' && next.kind === 'DBTable') {
        return previous.page.tableInfo.some((value, index) => value !== next.page.tableInfo[index])
            || previous.page.tableInfo.length !== next.page.tableInfo.length;
    }
    if (previous.kind === 'appStore' && next.kind === 'appStore') return previous.page.app.name !== next.page.app.name;
    if (previous.kind === 'appView' && next.kind === 'appView') return previous.page.appName !== next.page.appName;
    if (previous.kind === 'blackboxsvr' && next.kind === 'blackboxsvr') return previous.page.alias !== next.page.alias;
    if (previous.kind === 'subscriber' && next.kind === 'subscriber') {
        const before = previous.page, after = next.page;
        if (before.mode !== 'detail' || after.mode !== 'detail') {
            return before.mode !== after.mode || before.bridge?.name !== after.bridge?.name;
        }
        return before.id !== after.id || before.bridge?.name !== after.bridge?.name;
    }
    if (!('page' in previous && 'page' in next)) return false;
    const before = previous.page;
    const after = next.page;
    if (!('mode' in before && 'mode' in after) || next.kind === 'backupdb') return false;
    if (before.mode !== after.mode) return true;
    if (after.mode === 'create') return next.kind === 'timer' || next.kind === 'bridge';
    if (before.mode !== 'detail' || after.mode !== 'detail') return false;
    if ('id' in before && 'id' in after) return before.id !== after.id;
    if ('shell' in before && 'shell' in after) return before.shell.id !== after.shell.id;
    return 'name' in before && 'name' in after && before.name !== after.name;
}

export function replaceTabPayload(state: TabsState, owner: OwnerSnapshot, payload: TabPayload, intent: 'open' | 'edit' = 'open'): TabsState {
    if (!matchesOwnerSnapshot(state, owner)) return state;
    const conflict = existingTarget(state, payload);
    if (conflict && conflict.meta.id !== owner.ownerTabId) return state;
    const { meta, payload: previous } = state.tabById[owner.ownerTabId]!;
    if (previous.kind === 'home' && payload.kind !== 'home') return state;
    if (intent === 'open' && (previous.kind === 'key' || previous.kind === 'token' || previous.kind === 'shell-manage') && previous.kind === payload.kind
        && previous.page.mode === 'create' && payload.page.mode === 'create') return state;
    if (previous.kind === 'DataViewer' && payload.kind === 'DataViewer') {
        const a = previous.page;
        const b = payload.page;
        if (a.tableName !== b.tableName || a.databaseId !== b.databaseId || a.dbName !== b.dbName || a.userName !== b.userName) {
            return bumpSelectedTableRevision(state, owner.ownerTabId, b);
        }
        if (b.selectedTableRevision !== a.selectedTableRevision) {
            return put(state, meta, { kind: 'DataViewer', page: { ...b, selectedTableRevision: a.selectedTableRevision } });
        }
    }
    // Reopening a create form resets timer/bridge. Typing into that same form must keep its owner.
    const editingForm = intent === 'edit' && previous.kind === payload.kind
        && (previous.kind === 'timer' || previous.kind === 'bridge') && previous.page.mode === 'create'
        && (payload.kind === 'timer' || payload.kind === 'bridge') && payload.page.mode === 'create';
    const remount = !editingForm && needsRemount(previous, payload);
    // A repeated response keeps form inputs bound to the same detail object.
    // Edits can also change a legacy field outside the payload, such as the title.
    // When a camera saved with late edits in flight, the server detail matches savedDetail.
    const sameCameraSaved = previous.kind === 'camera' && payload.kind === 'camera'
        && previous.page.savedDetail !== undefined
        && previous.page.detailLoaded === payload.page.detailLoaded
        && sameData(previous.page.savedDetail, payload.page.detail, 'ignore');
    if (intent === 'open' && !remount && TAB_KIND_RULES[payload.kind].openPolicy === 'singleton'
        && (sameData(previous, payload, 'ignore') || sameCameraSaved)) return state;
    const next = put(state, meta, payload);
    return remount ? bumpRemountRevision(next, meta.id) : next;
}

export type DocumentChange = {
    [K in FileTabKind]: Pick<PayloadByKind[K], 'kind' | 'document'>;
}[FileTabKind] | Pick<PayloadByKind['unknown'], 'kind' | 'content'>;

export function updateTabDocument(state: TabsState, owner: OwnerSnapshot, change: DocumentChange): TabsState {
    if (!matchesOwnerSnapshot(state, owner)) return state;
    const { meta, payload } = state.tabById[owner.ownerTabId]!;
    if (payload.kind === 'unknown' && change.kind === 'unknown') {
        return payload.content === change.content ? state :
            put(state, { ...meta, userEditRevision: meta.userEditRevision + 1 }, { ...payload, content: change.content });
    }
    if (change.kind === 'unknown' || payload.kind !== change.kind || payload.document === change.document) return state;
    // Matching discriminants above correlate the two unions across the spread.
    const next = { ...payload, document: change.document } as FileTabPayload;
    return put(state, { ...meta, userEditRevision: meta.userEditRevision + 1 }, next);
}

// Run after matching the file and deciding which tabs to close. Missing approval
// still acknowledges the written baseline, never the user's later document.
export function applyExternalSync(
    state: TabsState,
    id: TabId,
    approved: OverwriteSnapshot | undefined,
    text: string | null,
    savedBaseline: SavedBaseline<string>,
    sameFile?: (currentPath: string, writtenPath: string) => boolean,
): TabsState {
    const tab = state.tabById[id];
    if (!tab || !('savedBaseline' in tab.payload)) return state;
    const { meta, payload } = tab;
    const source = 'fileLink' in payload ? payload.fileLink : payload.fileSource;
    if (!isLinkedFile(source)) return state;
    let link = source;
    if (isConfirmedBaseline(savedBaseline)) {
        const target = savedBaseline.fileRef;
        if (source.file.path !== target.path || source.file.name !== target.name) {
            // Only the external identity service can prove that two spellings refer to the same file.
            if (!sameFile?.(source.file.path + source.file.name, target.path + target.name)) return state;
            link = createLinkedFile(target, source.fileLinkRevision + 1);
        }
    }
    if (isConfirmedBaseline(savedBaseline) && text !== null && canApplyExternalOverwrite(tab, approved)) {
        const next = { ...meta, externalSyncRevision: meta.externalSyncRevision + 1 };
        if (payload.kind === 'unknown') return put(state, next, { ...payload, fileSource: link, content: text, savedBaseline });
        if ('document' in payload && payload.kind !== 'dsh' && payload.kind !== 'taz' && payload.kind !== 'wrk') {
            return put(state, next, { ...payload, fileLink: link, document: text, savedBaseline });
        }
    }
    return payload.savedBaseline === savedBaseline ? state : put(state, meta, { ...payload, savedBaseline });
}

export interface ActiveSidebarState {
    timer?: number;
    bridge?: string;
    subscriber?: number;
    token?: number;
    key?: number;
    shell?: string;
    camera?: string;
    event?: string;
}

export function deriveActiveSidebarState(state: TabsState): Readonly<ActiveSidebarState> {
    const active: ActiveSidebarState = {};
    for (const id of state.order) {
        const payload = state.tabById[id]?.payload;
        if (!payload) continue;
        switch (payload.kind) {
            case 'timer':
            case 'subscriber':
            case 'key':
            case 'token':
                if (payload.page.mode === 'detail') active[payload.kind] ??= payload.page.id;
                break;
            case 'bridge':
                if (payload.page.mode === 'detail') active.bridge ??= payload.page.name;
                break;
            case 'shell-manage':
                if (payload.page.mode === 'detail') active.shell ??= payload.page.shell?.id;
                break;
            case 'camera':
                if (id === state.activeTabId && payload.page.mode !== 'create') {
                    active.camera = `${payload.page.alias}::${payload.page.cameraId}`;
                }
                break;
            case 'event':
                if (id === state.activeTabId) active.event = `${payload.page.alias}::__events__`;
                break;
        }
    }
    return active;
}
