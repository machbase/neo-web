import { useLayoutEffect, useMemo, useRef, type ComponentProps } from 'react';
import { sameData } from '@/features/tabs/core';
import { pruneSyncGroups, readSyncGroups, readSyncPeerPanels } from '@/utils/dashboardSyncGroups';
import { BoardActiveProvider, BoardRefreshContext, BoardSyncContext, BoardTimeSourcePending, type BoardRefreshChannel } from '@/dashboardRuntime/boardContext';
import { BoardTimeGroups } from './BoardTimeGroups';

export { BoardTimeSourcePending };

type Props = ComponentProps<typeof BoardTimeGroups> & { panels?: unknown; active?: boolean; sourcePending?: boolean; refresh: BoardRefreshChannel };

// A panel title or layout edit can replace the board arrays without changing any time channel.
function useStableSnapshot<T>(next: T) {
    const previous = useRef(next);
    const value = sameData(previous.current, next) ? previous.current : next;
    useLayoutEffect(() => { previous.current = value; }, [value]);
    return value;
}

export function BoardProviders({ active = true, sourcePending = false, refresh, children, panels, groups, ...time }: Props) {
    const editablePanels = useStableSnapshot(useMemo(() => readSyncPeerPanels(panels, ''), [panels]));
    // A role change can leave every peer label and type unchanged.
    const runtimeGroups = useStableSnapshot(useMemo(() => pruneSyncGroups(readSyncGroups(groups), panels), [groups, panels]));
    const sync = useMemo(() => ({ panels: editablePanels, groups: runtimeGroups, canEdit: false as const }), [editablePanels, runtimeGroups]);
    return (
        <BoardActiveProvider value={active}>
            <BoardRefreshContext.Provider value={refresh}>
                <BoardTimeSourcePending.Provider value={sourcePending}>
                    <BoardSyncContext.Provider value={sync}>
                        <BoardTimeGroups {...time} groups={runtimeGroups}>{children}</BoardTimeGroups>
                    </BoardSyncContext.Provider>
                </BoardTimeSourcePending.Provider>
            </BoardRefreshContext.Provider>
        </BoardActiveProvider>
    );
}
