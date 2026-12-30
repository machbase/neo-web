import { createContext, isValidElement, useContext, useLayoutEffect, useRef, useSyncExternalStore, type ContextType, type ReactNode } from 'react';
import type { ExtensionPanelMenuAnchor, ExtensionPanelMenuItem, ExtensionPanelMenuSurface } from '../types';
import { ExtensionPanelContext } from './panelContext';
import { runExtensionAction } from './extensionAction';

type Position = 'top' | 'bottom' | `${'before' | 'after'}-${ExtensionPanelMenuAnchor}`;
export const panelMenuAnchors = ['setting', 'child-board', 'duplicate', 'delete'] as const;

export function isPanelMenuAnchor(value: string): value is ExtensionPanelMenuAnchor {
    return panelMenuAnchors.some(anchor => anchor === value);
}

function position(value: ExtensionPanelMenuItem['placement']): Position {
    if (value === 'top' || value === 'bottom') return value;
    if (value && typeof value === 'object') {
        if ('before' in value && isPanelMenuAnchor(value.before)) return `before-${value.before}`;
        if ('after' in value && isPanelMenuAnchor(value.after)) return `after-${value.after}`;
    }
    return 'before-delete';
}

export interface PanelMenuEntry {
    id: string;
    label: string;
    icon?: ReactNode;
    iconContext: ContextType<typeof ExtensionPanelContext>;
    position: Position;
    disabled: boolean;
    checked?: boolean;
    owner: Slot;
    select(): void;
}

type Slot = { current: Map<string, () => void> };
const empty: readonly PanelMenuEntry[] = [];
const emptySnapshot = () => empty;
const noItems = () => false;
const noSubscription = () => () => {};

function sameIcon(a: unknown, b: unknown, depth = 0): boolean {
    if (Object.is(a, b)) return true;
    if (depth >= 3) return false;
    if (Array.isArray(a) && Array.isArray(b)) {
        return a.length === b.length && a.every((item, i) => sameIcon(item, b[i], depth + 1));
    }
    if (!isValidElement(a) || !isValidElement(b)) return false;
    if (a.type !== b.type || a.key !== b.key) return false;
    const aProps = a.props as Record<string, unknown>;
    const bProps = b.props as Record<string, unknown>;
    const aKeys = Object.keys(aProps);
    const bKeys = Object.keys(bProps);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every(k => Object.prototype.hasOwnProperty.call(bProps, k)
        && (k === 'children' ? sameIcon(aProps[k], bProps[k], depth + 1) : Object.is(aProps[k], bProps[k])));
}

function samePresentation(a: PanelMenuEntry, b: PanelMenuEntry) {
    return a.id === b.id && a.label === b.label && a.iconContext === b.iconContext && sameIcon(a.icon, b.icon)
        && a.position === b.position && a.checked === b.checked && a.disabled === b.disabled;
}

/** One mounted panel owns the store. Only its menu subscribes to visible changes. */
export class PanelMenuStore {
    private slots = new Map<Slot, PanelMenuEntry[]>();
    private listeners = new Set<() => void>();
    private visible = empty;

    constructor(readonly surface: ExtensionPanelMenuSurface) {}
    snapshot = () => this.visible;
    hasVisibleItems = () => this.visible.length > 0;
    subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    };

    update(slot: Slot, items: readonly ExtensionPanelMenuItem[], panel: ContextType<typeof ExtensionPanelContext>) {
        const next: PanelMenuEntry[] = [];
        const callbacks = new Map<string, () => void>();
        for (const item of Array.isArray(items) ? items : []) {
            if (!item || typeof item.id !== 'string' || typeof item.label !== 'string' || typeof item.onSelect !== 'function') continue;
            const id = item.id.trim(), label = item.label.trim();
            if (!id || !label || callbacks.has(id)) continue;
            const surfaces = item.surfaces ?? ['main'];
            if (!Array.isArray(surfaces) || !surfaces.includes(this.surface)) continue;
            callbacks.set(id, item.onSelect);
            next.push({
                id, label, icon: item.icon, position: position(item.placement), checked: typeof item.checked === 'boolean' ? item.checked : undefined,
                // The popup is a sibling of the View that registered this icon.
                iconContext: item.icon ? panel : null,
                disabled: item.disabled === true,
                owner: slot,
                select: () => {
                    const action = slot.current.get(id);
                    if (action && !panel?.isSuspended?.()) runExtensionAction(action, 'The panel menu action failed.');
                },
            });
        }
        // Already-rendered buttons read the latest committed handler even when their snapshot stays the same.
        slot.current = callbacks;
        const previous = this.slots.get(slot);
        if (previous && previous.length === next.length && next.every((item, i) => samePresentation(item, previous[i]))) return;
        this.slots.set(slot, next);
        this.publish();
    }

    remove(slot: Slot) {
        slot.current.clear();
        if (this.slots.delete(slot)) this.publish();
    }

    private publish() {
        const seen = new Set<string>();
        const visible: PanelMenuEntry[] = [];
        for (const entries of this.slots.values()) {
            for (const entry of entries) {
                if (seen.has(entry.id)) continue;
                seen.add(entry.id);
                visible.push(entry);
            }
        }
        if (visible.length === this.visible.length && visible.every((entry, i) => entry.owner === this.visible[i].owner && samePresentation(entry, this.visible[i]))) return;
        this.visible = visible;
        this.listeners.forEach(listener => listener());
    }
}

export const PanelMenuContext = createContext<PanelMenuStore | null>(null);

export function usePanelMenu(items: readonly ExtensionPanelMenuItem[]): void {
    const panel = useContext(ExtensionPanelContext);
    const store = useContext(PanelMenuContext);
    const active = panel?.timeEnabled && panel.info.surface === store?.surface ? store : null;
    const slot = useRef(new Map<string, () => void>());
    useLayoutEffect(() => { active?.update(slot, items, panel); });
    useLayoutEffect(() => () => active?.remove(slot), [active]);
}

/** Only the open popup reads the item list. A read-only trigger only tracks empty/nonempty transitions. */
export function usePanelMenuEntries() {
    const store = useContext(PanelMenuContext);
    return useSyncExternalStore(store?.subscribe ?? noSubscription, store?.snapshot ?? emptySnapshot, emptySnapshot);
}

export function useHasPanelMenuEntries() {
    const store = useContext(PanelMenuContext);
    return useSyncExternalStore(store?.subscribe ?? noSubscription, store?.hasVisibleItems ?? noItems, noItems);
}
