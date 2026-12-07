import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { readSyncGroups, type DashboardSyncGroup } from '@/utils/dashboardSyncGroups';
import { BoardTimeContext, TimeGroup } from './usePanelTime';

const emptyGroups: DashboardSyncGroup[] = [];

export function BoardTimeGroups({ groups = emptyGroups, children }: { groups?: DashboardSyncGroup[]; children: ReactNode }) {
    // Each mounted board owns its channels, even when two open views use identical board/panel IDs.
    const previous = useRef(new Map<string, TimeGroup>());
    const { byId, byPanel } = useMemo(() => {
        const byId = new Map<string, TimeGroup>();
        const byPanel = new Map<string, TimeGroup>();
        for (const group of readSyncGroups(groups)) {
            const channel = previous.current.get(group.id) ?? new TimeGroup();
            byId.set(group.id, channel);
            for (const id of group.panelIds) byPanel.set(id, channel);
        }
        return { byId, byPanel };
    }, [groups]);
    useLayoutEffect(() => { previous.current = byId; }, [byId]);
    return <BoardTimeContext.Provider value={byPanel}>{children}</BoardTimeContext.Provider>;
}
