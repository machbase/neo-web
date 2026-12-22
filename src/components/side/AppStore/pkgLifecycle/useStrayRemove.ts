// issue #1452 — the click-to-removal wiring for a stray `/public/` directory.
//
// Kept OUT of `usePkgCommand` on purpose. That hook is the package lifecycle: it
// takes the per-package busy lock, probes cgi-bin/health before and after, runs a
// flow that executes the package's own scripts, and syncs the detail tab's
// installed_* fields. None of that applies to a directory nothing ever installed —
// there is no service to probe, no script to run, and no installed state to sync.
// Widening `PkgCommand` to carry a sixth verb would push all of that machinery onto
// a case that needs none of it, and would let a future caller route "remove
// directory" into `runUninstall` by accident, which is the ONE thing this feature
// must not do (see `strayRemove.ts`).
//
// What IS shared is the aftermath: the scan cache must be dropped and the catalog
// rebuilt (`rebuildCatalog`, as after any other change), or the card stays
// on screen describing a directory that is gone.

import { useRef } from 'react';
import { useRecoilCallback } from 'recoil';
import type { APP_INFO } from '@/api/repository/appStore';
import { invalidateLocalArchiveCache } from '@/api/repository/onpremCatalog';
import { isCurUserEqualAdmin } from '@/utils';
import { gPossiblePkgs } from '@/recoil/appStore';
import { rebuildCatalog } from '../rebuildCatalog';
import { runStrayRemove } from './strayRemove';
import type { StepFailure, StepResult } from './types';

/**
 * The names the catalog currently presents as REAL packages — every card that is
 * not itself a stray.
 *
 * This is the set `checkStrayRemoval` refuses to delete into. It is read from the
 * catalog the user is looking at rather than rebuilt, because the guard has to
 * answer for the state the click was made against.
 */
const knownPackageNames = (pkgs: APP_INFO[]): Set<string> => {
    const out = new Set<string>();
    for (const card of pkgs) if (card?.name && !card.stray) out.add(card.name);
    return out;
};

/**
 * The directories the CURRENT catalog offers a Remove action for.
 *
 * A SECOND, TIGHTER GATE than the name check, and the one that makes the search
 * box irrelevant to safety: the argument must be a directory the classification
 * itself judged `strayArchive` in this very build. A clone (`removable: false`), a
 * `foreign` directory and anything not on screen at all are all absent from it.
 */
const removableStrayDirs = (pkgs: APP_INFO[]): Set<string> => {
    const out = new Set<string>();
    for (const card of pkgs) if (card?.stray?.removable && card.stray.dir) out.add(card.stray.dir);
    return out;
};

export type StrayRemoveNotice =
    | { kind: 'not-offered'; dir: string }
    | { kind: 'removed'; dir: string }
    | ({ kind: 'failed'; dir: string } & StepFailure);

/**
 * `remove(dir)` — delete `/public/{dir}/` and refresh the catalog.
 *
 * Returns the step result so a caller can show the log; `null` when the attempt
 * never started (not an admin, or the directory is not one this catalog offers to
 * remove). Never throws.
 */
export function useStrayRemove(onNotice?: (notice: StrayRemoveNotice) => void) {
    const onNoticeRef = useRef(onNotice);
    onNoticeRef.current = onNotice;
    return useRecoilCallback(
        ({ snapshot, set }) =>
            async (dir: string): Promise<StepResult | null> => {
                if (!isCurUserEqualAdmin()) return null;

                const catalog = await snapshot.getPromise(gPossiblePkgs);
                if (!removableStrayDirs(catalog).has(dir)) {
                    onNoticeRef.current?.({ kind: 'not-offered', dir });
                    return null;
                }

                const result = await runStrayRemove(dir, knownPackageNames(catalog));

                if (result.ok) {
                    // The directory is gone, so BOTH the scan (which reads
                    // /public/ server-side) and the catalog are stale. Same
                    // invalidate-then-rebuild pair `usePkgCommand` runs after a
                    // command, and for the same reason: this is one of the few
                    // moments /public/ actually changes.
                    invalidateLocalArchiveCache();
                    await rebuildCatalog(set).local;
                    onNoticeRef.current?.({ kind: 'removed', dir });
                } else {
                    onNoticeRef.current?.({ kind: 'failed', dir, reason: result.reason, issue: result.issue });
                }
                return result;
            },
        []
    );
}
