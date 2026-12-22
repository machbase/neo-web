// issue #1587 — THE ONE PLACE a catalog build is run and put on screen.
//
// The panel (open, search, Refresh), a finished command and a removed directory all
// change what the catalog says, and their builds overlap: one waiting for a hub that
// does not answer ends seconds after the one started later. Each used to write the
// atoms itself, so an older build could land on top of a newer one and bring back a
// package that was just removed, or drop one that was just installed.
//
// So there is one order, across every caller: only the build started last may write,
// and only it decides what "what the hub said last" is.

import type { RecoilState } from 'recoil';
import { gCatalogAll, gCatalogScanWarnings, gCatalogStatus } from '@/recoil/appStore';
import { buildCatalog, type HubAnswer, type LocalCatalogResult } from './catalog';

type Set = <T>(state: RecoilState<T>, value: T | ((prev: T) => T)) => void;

let latest = 0;
let lastHub: HubAnswer | undefined;

/** Test seam: forget what the hub said. */
export const resetCatalogRebuild = () => {
    latest++;
    lastHub = undefined;
};

/**
 * Rebuild the catalog. Neither promise rejects.
 *
 * `local`: what this server has is on screen — all a finished command has to wait for. It is
 * what THIS build read, also when a newer one owns the screen; `undefined`: nothing.
 * `done`: the hub has answered too (`true`), or is out of reach (`false`).
 */
export function rebuildCatalog(set: Set): { local: Promise<LocalCatalogResult | undefined>; done: Promise<boolean> } {
    const build = ++latest;
    const isLatest = () => build === latest;
    let landed: (read?: LocalCatalogResult) => void = () => {};
    const local = new Promise<LocalCatalogResult | undefined>((resolve) => (landed = resolve));
    const done = buildCatalog({
        lastHub,
        // The hub has not answered yet, so its last verdict stands — unless that was
        // about the other list (experiment mode was switched).
        // What is installed could not be read: the list on screen is still the best answer.
        onLocal: (read) => {
            const { all, otherHubList, scanWarnings, serverError } = read;
            if (isLatest()) {
                set(gCatalogStatus, (prev) => ({ ...(otherHubList ? { mode: 'waiting' as const } : prev), serverError }));
                if (!serverError) {
                    set(gCatalogScanWarnings, scanWarnings);
                    set(gCatalogAll, all);
                }
            }
            landed(read);
        },
    })
        .then(({ all, hub, mode, hubError, hubIssue, lastSyncAt, scanWarnings, serverError }) => {
            if (!isLatest()) return !!hub;
            lastHub = hub;
            set(gCatalogStatus, (prev) => ({ mode, hubError, ...(hubIssue && { hubIssue }), lastSyncAt, serverError, serverReadAt: serverError ? prev.serverReadAt : Date.now() }));
            if (serverError) return !!hub;
            // issue #1452 — written on EVERY build, the empty case included: a rescan
            // that finds the directories cleaned up must clear the list, not leave the
            // last set of accusations on screen.
            set(gCatalogScanWarnings, scanWarnings);
            set(gCatalogAll, all);
            return !!hub;
        })
        // `buildCatalog` does not reject; if it ever does, what is on screen stays.
        .catch(() => false)
        .finally(() => landed());
    return { local, done };
}
