import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { revisions } from '@/features/tabs/runtime/boardTransaction';
import { useTabSelector, useTabShallowSelector, useReadTabsTransaction, useTabOwner } from '@/features/tabs/runtime';

export function useViewerTable(embedded: boolean, identity: string) {
    const id = useTabSelector(({ order, tabById }) => embedded ? order.find(id => tabById[id]?.payload.kind === 'DataViewer') ?? '' : '');
    const owner = useTabOwner(id);
    const read = useReadTabsTransaction();
    const { active, revision } = useTabShallowSelector(({ activeTabId, tabById }) => ({
        active: !embedded || owner.ownerTabId === activeTabId,
        revision: revisions(tabById[owner.ownerTabId])?.selectedTableRevision ?? 0,
    }));
    const tableKey = JSON.stringify([owner.ownerTabId, owner.remountRevision, revision, identity]);

    // A fresh lifetime also distinguishes two visits to the same table in a standalone viewer.
    const scope = useMemo(() => ({ tableKey, active }), [tableKey, active]);
    const live = useRef<typeof scope | null>(null);
    useLayoutEffect(() => {
        live.current = scope;
        return () => { live.current = null; };
    }, [scope]);

    const isCurrent = useCallback(() => {
        if (live.current !== scope || !scope.active) return false;
        if (!embedded) return true;
        // A click can run after the store changed but before React committed the next render.
        const current = read.getStateSnapshot();
        return owner.matches(current.meta) && current.selectedTabId === owner.ownerTabId &&
            revisions(current.meta.tabById[owner.ownerTabId])?.selectedTableRevision === revision;
    }, [scope, embedded, read, owner, revision]);

    return { scope, isCurrent };
}
