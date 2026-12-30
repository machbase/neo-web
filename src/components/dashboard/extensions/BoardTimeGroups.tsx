import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { readSyncGroups, type DashboardSyncGroup } from '@/utils/dashboardSyncGroups';
import { BoardRangeContext, BoardTimeContext, TimeGroup, type TimeGroupBinding } from '@/dashboardRuntime/boardContext';

const emptyGroups: DashboardSyncGroup[] = [];

type BoardRange = { min?: unknown; max?: unknown } | null;

export function BoardRangeProvider({ boardRange, children }: { boardRange?: BoardRange; children: ReactNode }) {
    const start = boardRange?.min;
    const end = boardRange?.max;
    // Subscribe to resolved bounds only. Refresh flags and group commands have independent lifetimes.
    const value = useMemo(() => typeof start === 'number' && typeof end === 'number'
        && Number.isFinite(start) && Number.isFinite(end) && start < end ? Object.freeze({ start, end }) : null, [start, end]);
    return <BoardRangeContext.Provider value={value}>{children}</BoardRangeContext.Provider>;
}

export function BoardTimeGroups({ groups = emptyGroups, boardRange, children }: { groups?: DashboardSyncGroup[]; boardRange?: BoardRange; children: ReactNode }) {
    // Each mounted board owns its channels, even when two open views use identical board/panel IDs.
    const previous = useRef(new Map<string, TimeGroup>());
    const { byId, byPanel } = useMemo(() => {
        const byId = new Map<string, TimeGroup>();
        const byPanel = new Map<string, TimeGroupBinding>();
        for (const group of readSyncGroups(groups)) {
            const channel = previous.current.get(group.id) ?? new TimeGroup();
            byId.set(group.id, channel);
            const binding = { channel, color: group.color };
            for (const id of group.panelIds) byPanel.set(id, binding);
        }
        return { byId, byPanel };
    }, [groups]);
    useLayoutEffect(() => { previous.current = byId; }, [byId]);
    return <BoardRangeProvider boardRange={boardRange}>
        <BoardTimeContext.Provider value={byPanel}>{children}</BoardTimeContext.Provider>
    </BoardRangeProvider>;
}
