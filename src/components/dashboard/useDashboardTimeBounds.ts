import { useState, useSyncExternalStore } from 'react';
import { usesDataTimeRange } from '@/utils/bgnEndTimeRange';
import { boardTimeSourceKey } from '@/utils/dashboardTimeMinMax';
import { createBoardClockStore, type ClockAction } from '@/dashboardRuntime/boardClockStore';
import type { BoardRead, Edge } from '@/dashboardRuntime/boardClock';

export function useDashboardTimeBounds() {
    const [store] = useState(createBoardClockStore);
    const clock = useSyncExternalStore(store.subscribe, store.read);
    const { frame } = clock;
    const selection = frame.kind === 'ready' ? frame.shown : frame.pick?.seed;
    return [frame.shown, store.resolve, frame.kind === 'blocked', selection, clock, store.read] as const;
}

export function useBoardTimeReader(fetchExtent: (panels: any[], mode: 'reportEmpty', keys?: readonly string[]) => Promise<BoardRead>,
    current?: () => boolean, variables?: { key: string }[]) {
    const [bounds, resolve, pending, selection, clock, readClock] = useDashboardTimeBounds();
    function read(start: Edge, end: Edge, panels: any[], kind?: ClockAction, onRefresh?: () => void, active = variables) {
        const keys = active?.map(variable => variable.key).filter(Boolean) ?? [];
        const snapshot = panels.slice();
        const source = usesDataTimeRange({ start, end }) ? boardTimeSourceKey(snapshot, undefined, keys) ?? null : null;
        return resolve(start, end, () => fetchExtent(snapshot, 'reportEmpty', keys), kind, onRefresh, source, current);
    }
    return [bounds, read, pending, selection, clock, readClock] as const;
}
