// issue #1587 — THE LAST LOOK BEFORE A RUN: is the plan the user confirmed still the plan?
//
// Another window, another user or the command line may have changed the server since the
// window read it: the package or one it needs installed, updated or removed, a package
// that uses it installed, an archive taken away or replaced. Every step writes over or
// removes what is there, so the server is read again and the SAME REQUEST IS PLANNED AGAIN
// on what it says. Only if that comes to the same thing does it run. (Checking single facts
// instead was tried, and each fact left out was a broken install that said "Done".)

import type { RecoilState } from 'recoil';
import type { APP_INFO } from '@/api/repository/appStore';
import { invalidateLocalArchiveCache } from '@/api/repository/onpremCatalog';
import { gCatalogStatus, gServerVersion } from '@/recoil/appStore';
import { comparePkgVersions } from '@/utils/version/utils';
import { planPackageChange, planStateFromCatalog, planStateWith, type InstalledPkg, type Plan } from '../pkgPlan';
import { planChanges } from '../pkgPlanText';
import { rebuildCatalog } from '../rebuildCatalog';
import { cardAsOf } from '../usePlanState';
import { answerWithin } from './answerWithin';

/** The archive scan opens every zip on the server, so it gets longer than one file does. */
const REREAD_TIMEOUT_MS = 120_000;

type Set = <T>(state: RecoilState<T>, value: T | ((prev: T) => T)) => void;

/** What a Retry runs again: the step that failed, and what was installed before it started. */
export interface Redo {
    name: string;
    before?: InstalledPkg;
}

/** The atom's value now, not when the callback was called. */
export const valueNow = <T>(set: Set, atom: RecoilState<T>): T => {
    let now!: T;
    set(atom, (value) => (now = value));
    return now;
};

/**
 * `yes`: `there` is the version the failed attempt left behind (`undefined`: nothing).
 * `changed`: the catalog on screen says how it is now. `unread`: the server did not answer.
 */
export async function stillAsPlanned(set: Set, plan: Plan, { card, redo }: { card?: APP_INFO; redo?: Redo } = {}): Promise<{ now: 'yes'; there?: string } | { now: 'changed' | 'unread' }> {
    invalidateLocalArchiveCache();
    const local = await answerWithin(REREAD_TIMEOUT_MS, rebuildCatalog(set).local).catch(() => undefined);
    if (!local || local.serverError) return { now: 'unread' };
    if (!local.archivesRead && plan.steps.some((s) => s.origin?.from === 'local')) return { now: 'unread' };

    const status = valueNow(set, gCatalogStatus);
    const mode = local.otherHubList ? 'waiting' : status.mode;
    let state = planStateWith(
        planStateFromCatalog(local.all, valueNow(set, gServerVersion), mode, local.scanWarnings),
        cardAsOf(
            card,
            local.all.find((c) => c.name === card?.name && !c.stray),
            { mode, nothingRead: false }
        )
    );

    // What the failed attempt left there is not an install: planned on, its step would be skipped.
    const left = redo && state.packages[redo.name];
    const there = left?.installed?.version;
    if (redo && left?.installed) {
        // …unless someone put a newer one there meanwhile: going on would take it back.
        const to = plan.steps.find((s) => s.name === redo.name)?.to;
        if (to && there && comparePkgVersions(there, to) === 1) return { now: 'changed' };
        state = { ...state, packages: { ...state.packages, [redo.name]: { ...left, installed: redo.before } } };
    }

    const again = planPackageChange(state, plan.request);
    return again.blocked || planChanges(plan, again).length > 0 ? { now: 'changed' } : { now: 'yes', there };
}
