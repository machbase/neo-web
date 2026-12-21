import { createStore } from 'zustand/vanilla';
import * as core from '@/features/tabs/core';
import type { OwnerSnapshot, SavedBaseline, TabId, TabPayload, TabRecord, TabsState } from '@/features/tabs/core';
import { isDshContentEqual } from '../codecs/dshCodec';
import { encodeTaz, isTazEncodedEqual } from '../codecs/tazCodec';

const defaultEncodeTazSnapshot: core.TazSnapshotEncoder = (document) => encodeTaz({
    ...document,
    panels: [...document.panels] as any,
    unreadablePanels: [...(document.unreadablePanels ?? [])] as any,
});

interface SidebarEffects {
    closePkgView: (name: string) => boolean;
    clearSidebar: () => void;
    selectSidePanel: (id: string) => void;
}

export interface TabStoreOptions extends core.DocumentComparisons {
    readonly initialSessionRevision?: number;
    readonly initialState?: TabsState;
    readonly onCloseAppView?: (appName: string) => void;
    readonly onSessionReset?: (sessionRevision: number) => void;
    readonly encodeTazSnapshot?: core.TazSnapshotEncoder;
}

function initialize({ initialState, initialSessionRevision = 1 }: TabStoreOptions): TabsState {
    if (!initialState?.order.length) return core.createInitialTabsState(initialState?.sessionRevision ?? initialSessionRevision);
    if (initialState.order.some(id => initialState.tabById[id]?.meta.id !== id)) throw new Error('Invalid initial tab');
    return initialState.order.includes(initialState.activeTabId)
        ? initialState : { ...initialState, activeTabId: initialState.order[0] };
}

export function createTabStore(options: TabStoreOptions = {}) {
    const store = createStore<TabsState>(() => initialize(options));
    const latestRequests = new core.LatestRequestController();
    const closedIds = new Set<TabId>();
    const closedFileRevisions = new Map<string, number>();
    const contentSaved = core.createTabContentSaved(
        options.encodeTazSnapshot ?? defaultEncodeTazSnapshot,
        {
            compareTaz: options.compareTaz ?? isTazEncodedEqual,
            compareDashboard: options.compareDashboard ?? isDshContentEqual,
        },
    );
    let sidebar: SidebarEffects | undefined;
    let pending: TabsState | undefined;
    const getState = () => pending ?? store.getState();
    const getTab = (id: TabId) => getState().tabById[id];

    // Numeric fixture IDs sort ahead of other object keys. Keep their insertion order
    // by dictionary identity. Reordering the header never changes that dictionary.
    const panels = new WeakMap<TabsState['tabById'], readonly TabId[]>();
    const getPanelIds = (state: TabsState) => panels.get(state.tabById) ?? Object.keys(state.tabById) as TabId[];
    const initial = getState();
    panels.set(initial.tabById, initial.order.some(id => /^\d+$/.test(id)) ? initial.order : getPanelIds(initial));

    function commit(next: TabsState) {
        const previous = getState();
        if (next === previous) return;
        if (previous.tabById !== next.tabById) {
            const ids = getPanelIds(previous);
            panels.set(next.tabById, previous.order === next.order ? ids :
                [...ids.filter(id => next.tabById[id]), ...next.order.filter(id => !previous.tabById[id])]);
        }
        if (pending) pending = next;
        else store.setState(next, true);
    }

    let nextSeq = 1;
    function observeId(id: TabId) {
        const parsed = core.parseTabId(id);
        if (parsed?.sessionRevision === getState().sessionRevision) nextSeq = Math.max(nextSeq, parsed.seq + 1);
    }
    initial.order.forEach(observeId);
    const allocateTabId = () => core.allocateTabId(getState().sessionRevision, nextSeq++);

    const read = {
        getState, getTab, getPanelIds,
        getNextSeq: () => nextSeq,
        getActiveTab: () => getTab(getState().activeTabId)!,
        getDerivedSidebarActive: () => core.deriveActiveSidebarState(getState()),
        getLinkedFileCloseRevision: (path: string) => closedFileRevisions.get(path) ?? 0,
    };

    function bind<Args extends unknown[]>(reduce: (state: TabsState, ...args: Args) => TabsState) {
        return (...args: Args) => commit(reduce(getState(), ...args));
    }

    function invalidateTarget({ meta, payload }: TabRecord, keepActiveAppView = false) {
        latestRequests.invalidate(['replaceTab', meta.id]);
        if (payload.kind === 'appView') {
            if (!keepActiveAppView) latestRequests.invalidate(['appView', payload.page.appName]);
        } else if ('page' in payload) latestRequests.invalidate(['singletonTab', payload.kind]);
    }

    function closeApp(name: string) {
        options.onCloseAppView?.(name);
        sidebar?.closePkgView(name);
    }

    function close(next: TabsState, userAction: boolean) {
        const previous = getState();
        const apps = new Set<string>();
        if (next === previous) return apps;
        if (userAction) latestRequests.invalidate(['focus', 'main']);
        for (const id of previous.order) {
            if (next.tabById[id]) continue;
            closedIds.add(id);
            const tab = previous.tabById[id]!;
            invalidateTarget(tab);
            const source = 'fileLink' in tab.payload ? tab.payload.fileLink
                : 'fileSource' in tab.payload ? tab.payload.fileSource : undefined;
            if (source && core.isLinkedFile(source)) {
                const path = source.file.path + source.file.name;
                closedFileRevisions.set(path, (closedFileRevisions.get(path) ?? 0) + 1);
                latestRequests.invalidate(['linkedFile', path]);
            }
            if (tab.payload.kind === 'appView') apps.add(tab.payload.page.appName);
        }
        commit(next);
        apps.forEach(closeApp);
        return apps;
    }

    function changeTarget(id: TabId, next: TabsState, editing = false, keepPendingLoad = false) {
        if (next === getState()) return;
        const previous = getTab(id)!;
        const current = next.tabById[id]!;
        const closedApp = previous.payload.kind === 'appView' &&
            (current.payload.kind !== 'appView' || previous.payload.page.appName !== current.payload.page.appName);
        if (!keepPendingLoad && (!editing || closedApp || previous.meta.remountRevision !== current.meta.remountRevision)) {
            invalidateTarget(previous);
            if (closedApp || previous.payload.kind !== current.payload.kind) invalidateTarget(current);
        }
        commit(next);
        if (closedApp) closeApp(previous.payload.page.appName);
    }

    function closeTab(id: TabId, userAction = true) {
        const state = getState();
        if (!state.tabById[id]) return new Set<string>();
        return close(core.closeTab(state, id, state.order.length === 1 ? allocateTabId() : id), userAction);
    }

    function resetSession(revision?: number) {
        const current = getState();
        const nextRevision = revision == null ? undefined : Math.max(current.sessionRevision + 1, revision);
        const next = core.resetSession(current, nextRevision);
        latestRequests.clear();
        closedIds.clear();
        closedFileRevisions.clear();
        nextSeq = 2;
        commit(next);
        // Session exits are irreversible even if an enclosing run() callback throws.
        if (pending) store.setState(next, true);
        sidebar?.clearSidebar();
        options.onSessionReset?.(next.sessionRevision);
    }

    const commands = {
        ...read, allocateTabId, closeTab,
        openTab(payload: TabPayload, activate = true): TabId {
            const state = getState();
            const opened = core.openTab(state, core.createTabRecord(allocateTabId(), payload));
            const id = opened.activeTabId;
            invalidateTarget(opened.tabById[id]!);
            if (activate) {
                latestRequests.invalidate(['focus', 'main']);
                commit(opened);
            } else if (opened.tabById !== state.tabById) {
                commit(core.selectTab(opened, state.activeTabId));
            }
            return id;
        },
        insertTab(tab: TabRecord) {
            if (closedIds.has(tab.meta.id)) return;
            observeId(tab.meta.id);
            commit(core.insertTab(getState(), tab));
        },
        selectTab(id: TabId, userAction = true) {
            const state = getState();
            const tab = state.tabById[id];
            if (!tab) return;
            if (userAction) {
                latestRequests.invalidate(['focus', 'main']);
                invalidateTarget(tab, state.activeTabId === id);
            }
            commit(core.selectTab(state, id));
        },
        selectSidePanel(id: string) {
            latestRequests.invalidate(['focus', 'sidePanel']);
            sidebar?.selectSidePanel(id);
        },
        closeOtherTabs(id: TabId) {
            const previous = getState();
            const next = core.closeOtherTabs(previous, id);
            if (next !== previous) invalidateTarget(next.tabById[id]!, previous.activeTabId === id);
            return close(next, true);
        },
        closePkgSession(name: string, userAction = true) {
            const id = getState().order.find(id => {
                const payload = getTab(id)!.payload;
                return payload.kind === 'appView' && payload.page.appName === name;
            });
            if (id) return closeTab(id, userAction);
            latestRequests.invalidate(['appView', name]);
            return new Set(sidebar?.closePkgView(name) ? [name] : []);
        },
        reorderTabById: bind(core.reorderTabById),
        updateTabDocument: bind(core.updateTabDocument),
        applyExternalSync: bind(core.applyExternalSync),
        replaceTabPayload(owner: OwnerSnapshot, payload: TabPayload, intent: 'open' | 'edit' | 'save' = 'open') {
            const reducerIntent = intent === 'save' ? 'edit' : intent;
            changeTarget(owner.ownerTabId, core.replaceTabPayload(getState(), owner, payload, reducerIntent), intent !== 'open', intent === 'save');
        },
        bumpRemountRevision(id: TabId) {
            changeTarget(id, core.bumpRemountRevision(getState(), id));
        },
        bumpSelectedTableRevision(id: TabId, table?: Omit<core.DataViewerPageState, 'selectedTableRevision'>) {
            changeTarget(id, core.bumpSelectedTableRevision(getState(), id, table));
        },
        setTabSavedBaseline(owner: OwnerSnapshot, savedBaseline: SavedBaseline<string>) {
            const payload = getTab(owner.ownerTabId)?.payload;
            if (!payload || !('savedBaseline' in payload) || payload.savedBaseline === savedBaseline) return;
            commit(core.replaceTabPayload(getState(), owner, { ...payload, savedBaseline }));
        },
        setTabUnsavedUiChanges(owner: OwnerSnapshot, hasUnsavedUiChanges: boolean) {
            const payload = getTab(owner.ownerTabId)?.payload;
            if (payload?.kind !== 'taz' || !!payload.hasUnsavedUiChanges === hasUnsavedUiChanges) return;
            commit(core.replaceTabPayload(getState(), owner, { ...payload, hasUnsavedUiChanges }));
        },
    };

    // Every nested command reads the same draft. Publish only after the outermost call returns.
    function run<T>(command: (tx: typeof commands) => T): T {
        if (pending) return command(commands);
        pending = store.getState();
        let result: T, next: TabsState;
        try {
            result = command(commands);
            next = pending;
        } finally {
            pending = undefined;
        }
        if (next !== store.getState()) store.setState(next, true);
        return result;
    }

    function bindSidebar(effects: SidebarEffects) {
        sidebar = effects;
        return () => {
            if (sidebar === effects) {
                sidebar = undefined;
                latestRequests.clear();
            }
        };
    }

    const exitSession = (_reason: core.SessionExitReason, revision: number) => resetSession(revision);
    return {
        ...read, getInitialState: store.getInitialState, subscribe: store.subscribe, commands, latestRequests,
        contentSaved, run, bindSidebar, exitSession, storeKey: Symbol('tabs'),
    };
}

export type TabStoreApi = ReturnType<typeof createTabStore>;
export type TabCommands = TabStoreApi['commands'];
