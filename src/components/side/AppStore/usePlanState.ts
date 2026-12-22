// issue #1587 — the install plan's input, read from the last catalog build.
import { useMemo } from 'react';
import { useRecoilValue } from 'recoil';
import type { APP_INFO } from '@/api/repository/appStore';
import { gCatalogAll, gCatalogScanWarnings, gCatalogStatus, gServerVersion, type CatalogMode } from '@/recoil/appStore';
import { planStateFromCatalog, planStateWith, type PlanState } from './pkgPlan';

/** The whole catalog, the server version and what is known of the hub — with `card` taking part. */
export function usePlanState(card?: APP_INFO): PlanState {
    const all = useRecoilValue(gCatalogAll);
    const serverVersion = useRecoilValue(gServerVersion);
    const hub = useRecoilValue(gCatalogStatus).mode;
    const scanWarnings = useRecoilValue(gCatalogScanWarnings);
    const now = useCardNow(card);
    const base = useMemo(() => planStateFromCatalog(all, serverVersion, hub, scanWarnings), [all, serverVersion, hub, scanWarnings]);
    return useMemo(() => planStateWith(base, now), [base, now]);
}

/**
 * A card a component was handed some time ago (a detail tab, an open window), as things
 * are now: the catalog's own card, which is newer — the hub may have answered since, or
 * something been installed. With none, the old card still says what the package is, but
 * nothing about this server: every installed package and every archive is in the catalog,
 * so what is not in it is not here any more. The hub's versions stand until it answers
 * without them — while it is out of reach they are what cannot be had right now.
 */
export function useCardNow(card?: APP_INFO): APP_INFO | undefined {
    const listed = useListedCard(card?.name);
    const all = useRecoilValue(gCatalogAll);
    const { mode, serverError } = useRecoilValue(gCatalogStatus);
    const nothingRead = all.length === 0 && (mode === 'waiting' || !!serverError);
    return useMemo(() => cardAsOf(card, listed, { mode, nothingRead }), [card, listed, nothingRead, mode]);
}

/** `useCardNow`, for a given catalog: `listed` is its card, if it has one. */
export function cardAsOf(card: APP_INFO | undefined, listed: APP_INFO | undefined, { mode, nothingRead }: { mode: CatalogMode; nothingRead: boolean }): APP_INFO | undefined {
    if (!card || card.stray) return card;
    if (listed) return withHubFacts(listed, card);
    if (nothingRead) return card;
    const versions = mode === 'online' ? [] : card.versions?.filter((v) => v.origin.from === 'hub');
    return { ...card, installed_frontend: false, installed_version: '', versions };
}

/**
 * While the hub is out of reach the catalog knows an installed package by its own files
 * alone. Who published it, its repository and its docs have not changed: they stay the
 * ones the older card had.
 */
const withHubFacts = (listed: APP_INFO, before: APP_INFO): APP_INFO => {
    if (listed.github?.full_name || !before.github?.full_name) return listed;
    return {
        ...listed,
        github: { ...before.github, description: listed.github?.description || before.github.description },
        icon: listed.icon ?? before.icon,
        docs: listed.docs ?? before.docs,
        neoTypes: listed.neoTypes ?? before.neoTypes,
        published_at: listed.published_at || before.published_at,
    };
};

/** The catalog's own card for a package. */
export function useListedCard(name?: string): APP_INFO | undefined {
    return useRecoilValue(gCatalogAll).find((c) => c.name === name && !c.stray);
}
