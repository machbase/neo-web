import type { TabId } from '../core';
import type { TabStoreApi } from '../store/createTabStore';
import { createNoBaseline } from '../core/unions';

type Owner = { sessionRevision: number; ownerTabId: string; remountRevision: number };
type Dialog = Owner & { dialogId: symbol; dirty: boolean };
// The editor owns its inputs. Only its lifetime/dirty bit belongs to the tab runtime.
const dialogs = new WeakMap<TabStoreApi, Map<string, Dialog>>();

export function registerPanelDialog(store: TabStoreApi, owner: Owner, dialogId: symbol) {
    const entries = dialogs.get(store) ?? new Map<string, Dialog>();
    dialogs.set(store, entries);
    const { ownerTabId, sessionRevision, remountRevision } = owner;
    entries.set(ownerTabId, { ownerTabId, sessionRevision, remountRevision, dialogId, dirty: false });
    return () => clearPanelDialog(store, owner.ownerTabId, dialogId);
}

export function isPanelDialogCurrent(store: TabStoreApi, tab: string, dialogId: symbol) {
    return dialogs.get(store)?.get(tab)?.dialogId === dialogId;
}

export function clearPanelDialog(store: TabStoreApi, tab: string, dialogId: symbol) {
    const entries = dialogs.get(store);
    if (entries?.get(tab)?.dialogId === dialogId) entries.delete(tab);
}

export function markPanelDirty(store: TabStoreApi, tab: string, dialogId: symbol) {
    const dialog = dialogs.get(store)?.get(tab);
    if (dialog?.dialogId === dialogId) dialog.dirty = true;
}

export function hasDirtyPanel(store: TabStoreApi, tab: string) {
    const meta = store.getState();
    const dialog = dialogs.get(store)?.get(tab);
    return !!dialog?.dirty && meta.sessionRevision === dialog.sessionRevision &&
        meta.tabById[tab as TabId]?.meta.remountRevision === dialog.remountRevision;
}

export function detachFile<T extends { path: string; savedCode: unknown }>(board: T): T {
    return { ...board, path: '', savedCode: false, savedBaseline: createNoBaseline() };
}
