// issue #1587 — the install plan's input, read from the last catalog build.
import { useMemo } from 'react';
import { useRecoilValue } from 'recoil';
import type { APP_INFO } from '@/api/repository/appStore';
import { gCatalogAll, gCatalogStatus, gServerVersion } from '@/recoil/appStore';
import { planStateFromCatalog, planStateWith, type PlanState } from './pkgPlan';

/** The whole catalog, the server version and the hub's reachability — with `card` taking part. */
export function usePlanState(card?: APP_INFO): PlanState {
    const all = useRecoilValue(gCatalogAll);
    const serverVersion = useRecoilValue(gServerVersion);
    const online = useRecoilValue(gCatalogStatus).mode === 'online';
    const base = useMemo(() => planStateFromCatalog(all, serverVersion, online), [all, serverVersion, online]);
    return useMemo(() => planStateWith(base, card), [base, card]);
}
