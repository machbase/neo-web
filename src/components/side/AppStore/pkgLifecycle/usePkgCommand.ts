import { packageSession } from '@/extensions/packageSession';
import { discoverManagedPackages } from '@/extensions/discovery';
// Shared lifecycle command runner for AppStore catalog inline buttons and the
// detail view. Owns:
//   - global per-package busy lock (gPkgBusy) to prevent concurrent ops
//   - manifest scripts cache (gPkgScripts) — drives start/stop button visibility
//   - running-state cache (gPkgRunning) — drives start vs stop toggle
//   - hub list / detail tab / file tree refresh after each command
//   - app-view tab + side iframe cleanup on uninstall
//
// Admin-gated: non-admins see no buttons, but defensive guard here protects
// against non-admin callers slipping through.

import { checkThemeOwner } from '@/design-system/theme';
import { useMemo } from 'react';
import type { RecoilState } from 'recoil';
import { useAtomTransaction } from '@/recoil/useAtomTransaction';
import { registerTabSessionExit, useTabTransaction } from '@/features/tabs/runtime';
import type { LocalLogLine, PackageLog, StepFailure } from './types';
import { resetPkgHubBackoff, type APP_INFO } from '@/api/repository/appStore';
import { getFiles } from '@/api/repository/fileTree';
import { getInstalledIcons, invalidateLocalArchiveCache } from '@/api/repository/onpremCatalog';
import { fileTreeParser } from '@/utils/fileTreeParser';
import { getFileRequestFailure } from '@/utils/fileRequestResult';
import { isCurUserEqualAdmin } from '@/utils';
import { installedFields, readInstalled } from '../installedState';
import { rebuildCatalog } from '../rebuildCatalog';
import { invalidatePkgHtmlCache } from '../pkgHtml';
import {
    gCatalogAll,
    gCatalogStatus,
    gPkgBusy,
    gPkgHealth,
    PkgCommand,
} from '@/recoil/appStore';
import { gFileTree } from '@/recoil/fileTree';
import {
    checkPkgHealth,
    readManifest,
    runInstall,
    runStart,
    runStop,
    runUninstall,
    runUpdate,
    type LifecycleContext,
    type StepResult,
} from '.';
import { servicesRunning, type PkgHealthStatus } from './steps/pkgHealth';
import { listPublicDirs } from './fsProbe';
import { canRetryPublication } from './manifest';
import { phaseOfLabel, RUN_PHASES, type StepProgress } from './runProgress';
import { sameRelease, type Plan } from '../pkgPlan';
import { answerWithin, READ_TIMEOUT_MS } from './answerWithin';
import { stillAsPlanned, type Redo } from './stillAsPlanned';

const TAB_TYPE = 'appStore';

export type PkgCommandNotice =
    | { kind: 'pending' | 'check-failed'; name: string }
    | { kind: 'hub-blocked'; name: string }
    | { kind: 'running'; name: string; amount: number }
    | { kind: 'success'; command: PkgCommand; name: string }
    | ({ kind: 'failure'; command: PkgCommand; name: string } & Partial<StepFailure>);

export type PkgPlanNotice =
    | PkgCommandNotice
    | { kind: 'repaired'; name: string }
    | { kind: 'with-dependencies'; command: PkgCommand; name: string; others: number };

export const runningNotice = (name: string, fresh: PkgHealthStatus): PkgCommandNotice => ({
    kind: 'running', name, amount: fresh.serviceSummary?.running ?? 1,
});

type Set = <T>(state: RecoilState<T>, value: T | ((prev: T) => T)) => void;

/**
 * What a command may touch, from the login it was started in (issue #1602): it outlives a
 * logout on the server, and what it still has to say is not the next login's.
 */
interface CommandSession {
    session: string;
    here: () => boolean;
    get: <T>(state: RecoilState<T>) => T;
    /** Writes nothing once that login is over (an updater is still called, with the value there is). */
    set: Set;
    tabs: ReturnType<typeof useTabTransaction>;
    /** Mark packages busy. The lock goes with the logout; after that it is not this command's to release. */
    lock: (kinds: Record<string, PkgCommand>) => () => void;
}

function useCommandSession(): () => CommandSession {
    const tabs = useTabTransaction();
    const transact = useAtomTransaction();
    return useMemo(
        () => () => {
            const revision = () => tabs((tx) => tx.getSessionRevision());
            const started = revision();
            const session = packageSession();
            const here = () => revision() === started && packageSession() === session;
            const get: CommandSession['get'] = (state) => transact(({ get }) => get(state));
            const set: Set = (state, value) =>
                transact(({ get, set }) => {
                    if (here()) set(state, value);
                    else if (typeof value === 'function') (value as (prev: unknown) => unknown)(get(state));
                });
            const lock: CommandSession['lock'] = (kinds) => {
                const owner = Symbol();
                const locks = Object.fromEntries(Object.entries(kinds).map(([name, command]) => [name, { command, owner }]));
                transact(({ set }) => set(gPkgBusy, (prev) => ({ ...prev, ...locks })));
                const clear = () => transact(({ set }) => set(gPkgBusy, (prev) => {
                    const ours = Object.keys(kinds).filter((name) => prev[name]?.owner === owner);
                    return ours.length ? { ...prev, ...Object.fromEntries(ours.map((name) => [name, null])) } : prev;
                }));
                const unregister = registerTabSessionExit(() => {
                    unregister();
                    clear();
                });
                return () => {
                    unregister();
                    clear();
                };
            };
            return { session, here, get, set, tabs, lock };
        },
        [tabs, transact]
    );
}

/**
 * Run ONE lifecycle command against the server. Never throws: a thrown step becomes a
 * failed result.
 */
async function executeCommand(command: PkgCommand, ctx: LifecycleContext, preflight?: PkgHealthStatus): Promise<StepResult> {
    const localLogs = new Map<number, LocalLogLine>();
    ctx.localLogs = localLogs;
    const run = { install: runInstall, update: runUpdate, uninstall: runUninstall, start: runStart, stop: runStop }[command];
    try {
        const result = command === 'uninstall' ? await runUninstall(ctx, preflight) : await run(ctx);
        if (!localLogs.size) return result;
        return { ...result, entries: ctx.logs.map((line, index) => localLogs.get(index) ?? line) };
    } catch (e: any) {
        if (e?.message != null) return { ok: false, log: e.message, reason: e.message };
        const issue = { kind: 'unexpected' } as const;
        return { ok: false, log: String(e), reason: 'unexpected error', issue, entries: [{ kind: 'failure', issue }] };
    }
}

/** How long the packages of a finished command stay busy for the panel to catch up; it goes on after that. */
const REFRESH_TIMEOUT_MS = 30_000;

/** A command that was run, and whether it worked. */
type Done = { app: Pick<APP_INFO, "name">; command: PkgCommand; ok: boolean };

/**
 * What follows commands: health, the catalog, open detail tabs, the file tree and the
 * views of an uninstalled package. Shared by the single command and the plan runner
 * (issue #1587), which calls it ONCE for every package the plan touched.
 */
async function refreshAfter({ here, set, tabs, get }: CommandSession, done: Done[]): Promise<void> {
    if (!here()) return;
    for (const { app, command, ok } of done) {
        const appName = app.name;
        // Refresh health cache so the start/stop toggle reflects the new
        // running state without waiting for a polling/refresh cycle.
        if (command === 'uninstall' && ok) continue;
        const status = await checkPkgHealth(appName);
        if (!here()) return;
        set(gPkgHealth, (prev) => ({ ...prev, [appName]: status }));
    }

    // The local-archive scan is cached (it opens every zip on the server, so the search
    // debounce must not repeat it). A command is one of the few moments the archive
    // directory and /public/ can actually have changed, so this one rebuild pays for the
    // rescan. It waits for what THIS SERVER has, not for the hub: the command is over
    // (issue #1587) — on a closed network the hub leg only ends at its abort deadline.
    invalidateLocalArchiveCache();
    invalidatePkgHtmlCache();
    const local = await rebuildCatalog(set).local;

    if (!here()) return;
    // Refresh file tree (install/uninstall change /public/ contents).
    try {
        const sReturn = await answerWithin(READ_TIMEOUT_MS, getFiles('/'));
        if (!here()) return;
        const root = sReturn?.data;
        // Neo omits children for an empty directory.
        if (!getFileRequestFailure(sReturn) && root?.isDir === true && (root.children === undefined || Array.isArray(root.children))) {
            const sParedData = fileTreeParser(root, '/', 0, '0');
            set(gFileTree, JSON.parse(JSON.stringify(sParedData)));
        }
    } catch {
        /* ignore */
    }

    if (!here()) return;
    // The receipt describes an earlier operation. Read /public/ last so a
    // reinstall during the refresh wins over either kind of completion.
    const installedNames = await listPublicDirs();
    if (!here() || !installedNames) return;
    const current = local?.all ?? get(gCatalogAll);
    for (const { app, command } of done) {
        const appName = app.name;
        const isInstalled = installedNames.has(appName);
        const card = current.find(c => !c.stray && c.name === appName);
        if (command === 'uninstall' && !isInstalled) {
            // Only confirmed absence can clear the detail, health and views.
            // This also handles a failed hook whose files really were removed.
            if (local?.serverError || card?.installed_frontend) continue;
            clearRemovedPackage(appName, set, tabs);
        }
        // A newly listed directory alone cannot turn a stale registration into
        // an install. Preserve the catalog's evidence if a second file read fails.
        try {
            const read = isInstalled ? await readInstalled(appName) : undefined;
            if (!here()) return;
            if (isInstalled && !card?.installed_frontend && (command === 'uninstall' || !read?.manifest || card)) continue;
            const installedNow = {
                pendingJob: card?.pendingJob,
                installed_unpublished: read?.manifest ? card?.installed_unpublished : undefined,
                ...installedFields(appName, read, isInstalled ? getInstalledIcons() : undefined, isInstalled ? card?.installed_version : undefined),
            };
            tabs((tx) =>
                tx.updateTabs(
                    (boards) => {
                        const target = boards.find((b) => b.type === TAB_TYPE && b.code?.app?.name === appName);
                        if (!target) return {};
                        const code = { ...target.code, app: { ...target.code.app, ...installedNow }, status: target.code.status ?? 'POSSIBLE' };
                        return { boards: boards.map((b) => (b === target ? { ...b, name: `PKG: ${appName}`, code, savedCode: code } : b)) };
                    },
                    { intent: 'save' }
                )
            );
        } catch {
            /* nothing to update */
        }
    }
}

function clearRemovedPackage(appName: string, set: CommandSession['set'], tabs: CommandSession['tabs']) {
    set(gPkgHealth, (previous) => {
        if (!Object.prototype.hasOwnProperty.call(previous, appName)) return previous;
        const next = { ...previous };
        delete next[appName];
        return next;
    });
    void checkThemeOwner(appName);
    // Drop the pill and appView tab without moving the user's current tab.
    tabs(tx => tx.closePkgSession(appName, false));
}

export function useRecoveredUninstall() {
    const begin = useCommandSession();
    return (name: string, current?: () => boolean) => {
        const session = begin();
        const here = () => session.here() && current?.() !== false;
        return refreshAfter({ ...session, here }, [{ app: { name }, command: 'uninstall', ok: true }]);
    };
}

/**
 * Start or stop an installed package's services — the run switch. What puts a version
 * on the server or takes one off goes through a plan (`usePkgPlanRunner`) and nowhere
 * else, so what the window checked is what runs.
 */
export function usePkgCommand(onNotice?: (notice: PkgCommandNotice) => void) {
    const begin = useCommandSession();
    return useMemo(
        () =>
            async (app: APP_INFO, command: 'start' | 'stop'): Promise<StepResult | null> => {
                if (!isCurUserEqualAdmin()) return null;

                const session = begin();
                const appName = app.name;
                const busy = session.get(gPkgBusy);
                if (Object.prototype.hasOwnProperty.call(busy, appName) && busy[appName]) return null;
                if (app.pendingJob || session.get(gCatalogAll).some((entry) => entry.name === appName && !entry.stray && entry.pendingJob)) {
                    onNotice?.({ kind: 'pending', name: appName });
                    return { ok: false, log: '', reason: 'pending_verification', needsRecovery: true };
                }

                const release = session.lock({ [appName]: command });

                const result = await executeCommand(command, {
                    appName, session: session.session, fullName: app.github?.full_name ?? '', expectedVersion: app.installed_version, logs: [],
                });
                await answerWithin(REFRESH_TIMEOUT_MS, refreshAfter(session, [{ app, command, ok: result.ok }])).catch(() => undefined);

                release();
                if (!session.here()) return null;

                if (result.ok) onNotice?.({ kind: 'success', name: appName, command });
                else onNotice?.({ kind: 'failure', name: appName, command, reason: result.reason, issue: result.issue });
                return result;
            },
        [begin, onNotice]
    );
}

/** Leaving the page ends a run in the middle of a step: the browser asks first. */
const askBeforeLeaving = (e: BeforeUnloadEvent) => {
    e.preventDefault();
    e.returnValue = '';
};

/** How a plan run ended (issue #1587). */
export interface PlanRunOutcome extends PackageLog {
    ok: boolean;
    /** Steps that finished. A failed run keeps them: each is a working install on its own. */
    completed: number;
    /** `gone`: see `StepResult`. */
    failed?: { name: string } & StepFailure;
    /** Nothing was run: the server is not what the plan was made from any more. The catalog now says what it is. */
    outdated?: boolean;
}

/**
 * issue #1587 — run an install plan: its steps one at a time, dependencies first.
 *
 * STOPS AT THE FIRST FAILURE AND UNDOES NOTHING. A dependency installed before the
 * failure is a correct install in its own right; rolling it back would be a second
 * risky operation on a server already in trouble. A Retry is the same plan with the
 * steps that are left; `redo` names the one that failed, which may have left files
 * behind: it runs again as a forced reinstall (the update path, which copies over what is
 * there and runs the install script again).
 *
 * The panel is refreshed ONCE at the end — not between steps, so the cards do not
 * flicker through half-finished states while the window shows the run. The outcome does
 * not wait for that: what was asked for is done (or not) whether or not the server is
 * quick to list it. The plan's packages stay busy until it has.
 *
 * `null`: it was not started, or the login it was started in is over — then no further
 * step is run either.
 */
export function usePkgPlanRunner(onNotice?: (notice: PkgPlanNotice) => void) {
    const begin = useCommandSession();
    return useMemo(
        () =>
            async (confirmed: Plan, onProgress?: (steps: StepProgress[]) => void, about: { card?: APP_INFO; redo?: Redo } = {}): Promise<PlanRunOutcome | null> => {
                let plan = confirmed;
                if (!isCurUserEqualAdmin()) return null;
                if (plan.blocked || plan.steps.length === 0) return null;

                const session = begin();
                const { here, get, set } = session;
                const busyMap = get(gPkgBusy);
                const required = new Set([plan.request.name, ...plan.steps.map(s => s.name), ...plan.keeps.map(k => k.name)]);
                for (const name of required) if (Object.prototype.hasOwnProperty.call(busyMap, name) && busyMap[name]) return null;

                const release = session.lock(Object.fromEntries(plan.steps.map((s) => [s.name, s.kind])));

                const refuse = (name: string, reason: string, needsRecovery = false): PlanRunOutcome => {
                    release();
                    onNotice?.({ kind: needsRecovery ? 'pending' : 'check-failed', name });
                    return { ok: false, completed: 0, failed: { name, reason, ...(needsRecovery && { needsRecovery }) }, log: '' };
                };
                const known = get(gCatalogAll).find((c) => !c.stray && c.pendingJob && required.has(c.name));
                if (known) return refuse(known.name, 'pending_verification', true);
                try {
                    const managed = await answerWithin(REFRESH_TIMEOUT_MS, discoverManagedPackages());
                    if (!here()) { release(); return null; }
                    for (const name of required) if (managed.get(name)) return refuse(name, 'pending_verification', true);
                    if (plan.request.kind === 'update' && plan.request.retryPublication) {
                        const { name, version } = plan.request;
                        const manifest = await readManifest(name);
                        if (!here()) { release(); return null; }
                        if (!version || !manifest?.version || !sameRelease(version, manifest.version) || !canRetryPublication(name, manifest, managed)) {
                            return refuse(name, 'Publication state changed.');
                        }
                    }
                } catch {
                    if (!here()) { release(); return null; }
                    return refuse(plan.request.name, 'Could not check package jobs.');
                }

                // issue #1452 — the last checkpoint before the wire: a download that cannot
                // arrive must not stop a running package first. `offline` is what the hub
                // was when last asked, which for a Retry is the drop it is retrying after —
                // so it is asked again now, and only its answer refuses (issue #1587).
                const { mode } = get(gCatalogStatus);
                const hubStep = mode === 'offline' ? plan.steps.find((s) => s.origin?.from === 'hub') : undefined;
                if (hubStep) {
                    resetPkgHubBackoff();
                    const answered = await rebuildCatalog(set).done;
                    if (!here()) { release(); return null; }
                    if (!answered) {
                        onNotice?.({ kind: 'hub-blocked', name: hubStep.name });
                        release();
                        return { ok: false, completed: 0, failed: { name: hubStep.name, reason: 'hub_unreachable', issue: { kind: 'hub-unreachable' } }, log: '' };
                    }
                }

                // Uninstall pre-flight guard: a FRESH health probe (the cached gPkgHealth can
                // lag a `stop` from the command line). With a service still running nothing
                // is removed; the cache is set to what the probe saw, so the chip and the
                // run switch stay — the package is still installed.
                const preflight = new Map<string, PkgHealthStatus>();
                for (const step of plan.steps) {
                    if (step.kind !== 'uninstall') continue;
                    const fresh = await checkPkgHealth(step.name);
                    if (!here()) { release(); return null; }
                    preflight.set(step.name, fresh);
                    if (servicesRunning(fresh)) {
                        onNotice?.(runningNotice(step.name, fresh));
                        set(gPkgHealth, (prev) => ({ ...prev, [step.name]: fresh }));
                        release();
                        return { ok: false, completed: 0, failed: { name: step.name, reason: 'services_running', issue: { kind: 'services-running' } }, log: '' };
                    }
                }

                const check = await stillAsPlanned(set, plan, about);
                if (!here()) { release(); return null; }
                if (check.now !== 'yes') {
                    release();
                    if (check.now === 'changed') return { ok: false, completed: 0, outdated: true, log: '' };
                    return { ok: false, completed: 0, failed: { name: plan.request.name, reason: 'server_unread', issue: { kind: 'server-unread' } }, log: '' };
                }
                const { there } = check;
                if (there !== undefined && about.redo) {
                    // An install hook can fail after the update has already copied its target.
                    // Only this Retry may expect that exact build at the failed step.
                    const steps = plan.steps.map((step) => {
                        if (step.name !== about.redo?.name || step.kind === 'uninstall') return step;
                        if (step.kind === 'update' && !sameRelease(there, step.to)) return step;
                        return { ...step, kind: 'update' as const, from: there };
                    });
                    plan = { ...plan, steps };
                }

                const catalog = get(gCatalogAll);
                const progress: StepProgress[] = plan.steps.map((s) => ({ name: s.name, kind: s.kind, state: 'pending', phase: 0 }));
                const emit = () => {
                    if (here()) onProgress?.(progress.map((p) => ({ ...p })));
                };
                emit();

                const done: Done[] = [];
                const logs: string[] = [];
                const entries: (string | LocalLogLine)[] = [];
                let failed: PlanRunOutcome['failed'];
                window.addEventListener('beforeunload', askBeforeLeaving);
                for (let i = 0; i < plan.steps.length && here(); i++) {
                    const step = plan.steps[i];
                    const app: APP_INFO = catalog.find((c) => c.name === step.name && !c.stray) ?? {
                        name: step.name,
                        latest_version: step.to ?? '',
                        published_at: '',
                        github: { full_name: '' } as APP_INFO['github'],
                    };
                    progress[i] = { ...progress[i], state: 'running', phase: 0 };
                    emit();
                    const result = await executeCommand(step.kind, {
                        appName: app.name,
                        session: session.session,
                        dependency: step.reason === 'dependency',
                        ...(step.kind === 'update' && step.from && { expectedVersion: step.from }),
                        ...(step.kind === 'uninstall' && step.from && { removalVersion: step.from }),
                        ...(plan.request.kind === 'update' && plan.request.name === app.name && plan.request.retryPublication && { retryPublication: true }),
                        fullName: (step.kind === 'uninstall' ? app.github?.full_name : step.repo) ?? '',
                        // what the source itself calls the version, and which source that is
                        tag: step.origin?.ref,
                        source: step.origin?.from,
                        logs: [],
                        onProgress: (label) => {
                            const phase = phaseOfLabel(step.kind, label, progress[i].phase);
                            if (phase === progress[i].phase) return;
                            progress[i] = { ...progress[i], phase };
                            emit();
                        },
                    }, preflight.get(step.name));
                    const name = step.to ? `${step.name} ${step.to}` : step.name;
                    logs.push(`== ${step.kind} ${name} ==`, result.log);
                    entries.push({ kind: step.kind, name }, ...(result.entries ?? [result.log]));
                    done.push({ app, command: step.kind, ok: result.ok || !!result.gone });
                    if (!result.ok) {
                        progress[i] = { ...progress[i], state: 'failed', reason: result.reason, issue: result.issue, gone: result.gone };
                        emit();
                        failed = { name: step.name, reason: result.reason, ...(result.needsRecovery && { needsRecovery: true }), ...(result.issue && { issue: result.issue }), ...(result.gone ? { gone: true as const } : {}) };
                        break;
                    }
                    progress[i] = { ...progress[i], state: 'done', phase: RUN_PHASES[step.kind].length - 1 };
                    emit();
                }

                window.removeEventListener('beforeunload', askBeforeLeaving);
                if (!here()) { release(); return null; }
                void answerWithin(REFRESH_TIMEOUT_MS, refreshAfter(session, done))
                    .catch(() => undefined)
                    .finally(release);

                const requested = plan.request.name;
                const others = done.filter((d) => d.ok && d.app.name !== requested).length;
                const kind = plan.request.kind;
                if (failed) onNotice?.({ kind: 'failure', command: done[done.length - 1].command, ...failed });
                else if (kind === 'repair') onNotice?.({ kind: 'repaired', name: requested });
                else if (others) onNotice?.({ kind: 'with-dependencies', command: kind, name: requested, others });
                else onNotice?.({ kind: 'success', command: kind, name: requested });
                return { ok: !failed, completed: done.filter((d) => d.ok).length, failed, log: logs.join('\n'), entries };
            },
        [begin, onNotice]
    );
}
