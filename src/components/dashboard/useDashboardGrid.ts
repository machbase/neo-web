import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type GridLayout from 'react-grid-layout';
import { getExtensions } from '@/extensions/registry';
import { getRegistryStore } from '@/dashboardRuntime/registryStores';
import type { RegistryLoadResult } from '@/extensions/types';
import type { useTabOwner } from '@/features/tabs/runtime';
import { applyGridLayout, displayGridPanels, introducesLockedOverlap, deferGridRows, pendingGridRows, toGridPosition, type DeferredGridRows } from '@/utils/dashboardGridPosition';

const noopSubscribe = () => () => {};
const noRegistry = () => undefined;

export function useDashboardGrid(owner: ReturnType<typeof useTabOwner>, panels: any[]) {
    const hasExtensions = panels?.some(panel => panel?.type === 'Extension');
    const store = getRegistryStore('main');
    const registry = useSyncExternalStore<RegistryLoadResult | undefined>(
        hasExtensions ? store.subscribe : noopSubscribe,
        hasExtensions ? store.getSnapshot : noRegistry,
    );
    const awaitingRegistry = registry?.status === 'idle' || (registry?.status === 'error' && registry.initial);
    const locksFor = useCallback((items: any[], snapshot?: RegistryLoadResult) => {
        const locked = new Set<string>();
        const published = new Set(snapshot && getExtensions('dashboard.panels', snapshot.snapshot)
            .map(item => JSON.stringify([item.installName, item.entry.panelType])));
        for (const { panel, readOnly } of displayGridPanels(items)) {
            if (readOnly) locked.add(panel.id);
            if (panel.type !== 'Extension') continue;
            const { installName, typeId } = panel.extension ?? {};
            if (!installName || !typeId || store.isSuspended(installName) ||
                !published.has(JSON.stringify([installName, typeId]))) locked.add(panel.id);
        }
        return locked;
    }, [store]);
    const lockedPanelIds = useMemo(() => locksFor(panels, registry), [panels, registry, locksFor]);

    // The grid separates static cells before the first drag. Until publication
    // is known these rows belong only to the grid, never to the save document.
    const [deferred, setDeferred] = useState<DeferredGridRows>();
    const pendingRows = useMemo(() => deferred && pendingGridRows(panels, deferred), [panels, deferred]);
    useLayoutEffect(() => {
        if (!deferred) return;
        if (awaitingRegistry && pendingRows?.size) return;
        setDeferred(undefined);
        if (!pendingRows?.size) return;
        owner.update(board => {
            const current: any[] = board.dashboard.panels;
            const rows = pendingGridRows(current, deferred);
            const locks = locksFor(current, store.getSnapshot());
            const updated = current.map(panel => {
                const y = rows.get(panel);
                return y === undefined || locks.has(panel.id) ? panel : { ...panel, y };
            });
            if (introducesLockedOverlap(current, updated, locks) || updated.every((panel, index) => panel === current[index])) return board;
            return { ...board, dashboard: { ...board.dashboard, panels: updated } };
        });
    }, [awaitingRegistry, deferred, lockedPanelIds, owner, pendingRows, locksFor, store]);

    const initialLayout = useRef<Map<string, ReturnType<typeof toGridPosition>>>();
    const startLayoutChange = (layout: GridLayout.Layout[]) => {
        // Grid items are mutated in place during the gesture.
        initialLayout.current = new Map(layout.map(item => [item.i, toGridPosition(item)]));
    };
    const changeLayout: GridLayout.ItemCallback = (layout, _oldItem, newItem) => {
        const initial = initialLayout.current;
        initialLayout.current = undefined;
        const previous = owner.read(true)?.dashboard.panels;
        if (!previous) return;
        // A withdrawal can arrive after the drag began but before React commits the lock.
        const locks = locksFor(previous, store.getSnapshot());
        const edited = applyGridLayout(previous, layout, locks, newItem?.i, initial);
        if (edited === previous) return;
        if (introducesLockedOverlap(previous, edited, locks)) {
            setDeferred(undefined);
            return;
        }
        if (awaitingRegistry && initial) {
            const rows = deferGridRows(previous, edited, locks, initial, deferred);
            setDeferred(rows.size ? rows : undefined);
        }
        owner.update(board => ({ ...board, dashboard: { ...board.dashboard, panels: edited } }), true);
    };

    return { lockedPanelIds, pendingRows, startLayoutChange, changeLayout };
}
