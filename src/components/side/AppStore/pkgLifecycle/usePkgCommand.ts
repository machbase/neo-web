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

import { checkThemeOwner, declaresTheme } from '@/design-system/theme';
import { useMemo } from 'react';
import type { RecoilState } from 'recoil';
import { useAtomTransaction } from '@/recoil/useAtomTransaction';
import { registerTabSessionExit, useTabTransaction } from '@/features/tabs/runtime';
import { Toast } from '@/design-system/components';
import { resetPkgHubBackoff, type APP_INFO } from '@/api/repository/appStore';
import { getFiles } from '@/api/repository/fileTree';
import { getInstalledIcons, invalidateLocalArchiveCache } from '@/api/repository/onpremCatalog';
import { fileTreeParser } from '@/utils/fileTreeParser';
import { isCurUserEqualAdmin } from '@/utils';
import { installedIconOf } from '../catalog';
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
import { installedMeta, installedVersionOf } from './manifest';
import { phaseOfLabel, RUN_PHASES, type StepProgress } from './runProgress';
import type { Plan } from '../pkgPlan';
import { answerWithin } from './answerWithin';
import { stillAsPlanned, type Redo } from './stillAsPlanned';

const TAB_TYPE = 'appStore';

// Toast copy for the blocked path. Kept here (not inline) so tests can pin the
// shape without re-parsing the call site.
export function buildBlockedMessage(appName: string, fresh: PkgHealthStatus): string {
    const count = fresh.serviceSummary?.running ?? 1;
    return `${count} service(s) of ${appName} are still running. Stop them first and try again.`;
}

/** Toast copy for a plan refused because a step needs the hub and it is out of reach (issue #1452). */
export function buildHubBlockedMessage(appName: string): string {
    return `${appName}: the package hub is unreachable. Only locally archived versions can be installed right now.`;
}

type Set = <T>(state: RecoilState<T>, value: T | ((prev: T) => T)) => void;

/**
 * What a command may touch, from the login it was started in (issue #1602): it outlives a
 * logout on the server, and what it still has to say is not the next login's.
 */
interface CommandSession {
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
            const here = () => revision() === started;
            const get: CommandSession['get'] = (state) => transact(({ get }) => get(state));
            const set: Set = (state, value) =>
                transact(({ get, set }) => {
                    if (here()) set(state, value);
                    else if (typeof value === 'function') (value as (prev: unknown) => unknown)(get(state));
                });
            const lock: CommandSession['lock'] = (kinds) => {
                transact(({ set }) => set(gPkgBusy, (prev) => ({ ...prev, ...kinds })));
                const clear = () => transact(({ set }) => set(gPkgBusy, (prev) => ({ ...prev, ...Object.fromEntries(Object.keys(kinds).map((n) => [n, null])) })));
                const unregister = registerTabSessionExit(() => {
                    unregister();
                    clear();
                });
                return () => {
                    unregister();
                    if (here()) clear();
                };
            };
            return { here, get, set, tabs, lock };
        },
        [tabs, transact]
    );
}

/**
 * Run ONE lifecycle command against the server. Never throws: a thrown step becomes a
 * failed result.
 */
async function executeCommand(command: PkgCommand, ctx: LifecycleContext): Promise<StepResult> {
    try {
        if (command === 'install') return await runInstall(ctx);
        if (command === 'update') return await runUpdate(ctx);
        if (command === 'uninstall') return await runUninstall(ctx);
        if (command === 'start') return await runStart(ctx);
        return await runStop(ctx);
    } catch (e: any) {
        return { ok: false, log: e?.message ?? String(e), reason: e?.message ?? 'unexpected error' };
    }
}

/** How long the packages of a finished command stay busy for the panel to catch up; it goes on after that. */
const REFRESH_TIMEOUT_MS = 30_000;

/** A command that was run, and whether it worked. */
type Done = { app: APP_INFO; command: PkgCommand; ok: boolean };

/**
 * What follows commands: health, the catalog, open detail tabs, the file tree and the
 * views of an uninstalled package. Shared by the single command and the plan runner
 * (issue #1587), which calls it ONCE for every package the plan touched.
 */
async function refreshAfter({ here, set, tabs }: CommandSession, done: Done[]): Promise<void> {
    if (!here()) return;
    for (const { app, command } of done) {
        const appName = app.name;
        // Refresh health cache so the start/stop toggle reflects the new
        // running state without waiting for a polling/refresh cycle.
        if (command === 'uninstall') {
            set(gPkgHealth, (prev) => {
                if (!(appName in prev)) return prev;
                const next = { ...prev };
                delete next[appName];
                return next;
            });
        } else {
            const status = await checkPkgHealth(appName);
            if (!here()) return;
            set(gPkgHealth, (prev) => ({ ...prev, [appName]: status }));
        }
    }

    // The local-archive scan is cached (it opens every zip on the server, so the search
    // debounce must not repeat it). A command is one of the few moments the archive
    // directory and /public/ can actually have changed, so this one rebuild pays for the
    // rescan. It waits for what THIS SERVER has, not for the hub: the command is over
    // (issue #1587) — on a closed network the hub leg only ends at its abort deadline.
    invalidateLocalArchiveCache();
    invalidatePkgHtmlCache();
    await rebuildCatalog(set).local;

    if (!here()) return;
    const installedNames = await listPublicDirs();
    for (const { app } of done) {
        const appName = app.name;
        // (not known: the open tab keeps what it says, as the list does)
        if (!installedNames) break;
        // Sync the detail tab (if open) with new installed_frontend / version /
        // packageService. Single manifest read drives all three so the detail
        // tab stays consistent with the catalog row above.
        try {
            const isInstalled = installedNames.has(appName);
            const manifest = isInstalled ? await readManifest(appName) : null;
            if (!here()) return;
            const installed_version = installedVersionOf(manifest);
            const installedNow = {
                installed_frontend: isInstalled,
                installed_version,
                installed_packageService: isInstalled ? manifest?.packageService : undefined,
                installed_theme: isInstalled && declaresTheme(appName, manifest),
                // issue #1587: the same reader the catalog build uses.
                ...installedMeta(isInstalled ? manifest : null),
                // issue #1452: the icon file name is read off the server by
                // the archive scan, which the rebuild above has just
                // refreshed — so a package installed a moment ago shows its
                // real `icon.svg` instead of falling back to an `icon.png`
                // guess until the next panel mount. `undefined` once it is
                // uninstalled: there is no /public/{name}/ to fetch from.
                installed_icon: isInstalled ? installedIconOf(appName, getInstalledIcons()) : undefined,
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

    if (!here()) return;
    // Refresh file tree (install/uninstall change /public/ contents).
    try {
        const sReturn: any = await getFiles('/');
        if (!here()) return;
        if (sReturn && sReturn?.data) {
            const sParedData = fileTreeParser(sReturn.data, '/', 0, '0');
            set(gFileTree, JSON.parse(JSON.stringify(sParedData)));
        }
    } catch {
        /* ignore */
    }

    if (!here()) return;
    for (const { app, command, ok } of done) {
        const appName = app.name;
        // Removed is what it is once its files are gone, even when its own uninstall
        // script failed on the way (issue #1587).
        const removed = command === 'uninstall' && (ok || installedNames?.has(appName) === false);
        // After uninstall, drop appView tab + side iframe pointing at the removed pkg.
        if (removed) {
            // the theme state it wrote, when it was the theme's owner, is no longer worn (an
            // uninstall cannot reach a browser's storage: the page looks for the owner instead)
            void checkThemeOwner(appName);
            // AND THE PILL GOES WITH IT (spec §2). A package view onto an
            // uninstalled package is a dead end: its cgi-bin is gone, so the
            // tree can only ever report "No hierarchy items" and every switch
            // in it is disabled. Leaving the pill up would also let the user
            // return to that dead end after browsing away.
            //
            // Done here rather than at the Uninstall button because uninstall
            // is reachable from BOTH the catalog card and the detail tab, and
            // this callback is the one path both of them take.
            // `false`: not the user's doing, so the tab they are on stays the one they are on.
            tabs((tx) => tx.closePkgSession(appName, false));
        }
    }
}

const VERB: Record<PkgCommand, string> = { install: 'installed', update: 'updated', uninstall: 'uninstalled', start: 'started', stop: 'stopped' };

/**
 * Start or stop an installed package's services — the run switch. What puts a version
 * on the server or takes one off goes through a plan (`usePkgPlanRunner`) and nowhere
 * else, so what the window checked is what runs.
 */
export function usePkgCommand() {
    const begin = useCommandSession();
    return useMemo(
        () =>
            async (app: APP_INFO, command: 'start' | 'stop'): Promise<StepResult | null> => {
                if (!isCurUserEqualAdmin()) return null;

                const session = begin();
                const appName = app.name;
                if (session.get(gPkgBusy)[appName]) return null;

                const release = session.lock({ [appName]: command });

                const result = await executeCommand(command, { appName, fullName: app.github?.full_name ?? '', logs: [] });
                await answerWithin(REFRESH_TIMEOUT_MS, refreshAfter(session, [{ app, command, ok: result.ok }])).catch(() => undefined);

                release();
                if (!session.here()) return null;

                if (result.ok) Toast.success(`${appName} ${VERB[command]}`);
                else Toast.error(`${appName} ${command} failed: ${result.reason}`);
                return result;
            },
        [begin]
    );
}

/** Leaving the page ends a run in the middle of a step: the browser asks first. */
const askBeforeLeaving = (e: BeforeUnloadEvent) => {
    e.preventDefault();
    e.returnValue = '';
};

/** How a plan run ended (issue #1587). */
export interface PlanRunOutcome {
    ok: boolean;
    /** Steps that finished. A failed run keeps them: each is a working install on its own. */
    completed: number;
    /** `gone`: see `StepResult`. */
    failed?: { name: string; reason: string; gone?: true };
    /** Nothing was run: the server is not what the plan was made from any more. The catalog now says what it is. */
    outdated?: boolean;
    /** Every step's log, one after another. */
    log: string;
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
export function usePkgPlanRunner() {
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
                if (plan.steps.some((s) => busyMap[s.name])) return null;

                const release = session.lock(Object.fromEntries(plan.steps.map((s) => [s.name, s.kind])));

                // issue #1452 — the last checkpoint before the wire: a download that cannot
                // arrive must not stop a running package first. `offline` is what the hub
                // was when last asked, which for a Retry is the drop it is retrying after —
                // so it is asked again now, and only its answer refuses (issue #1587).
                const { mode } = get(gCatalogStatus);
                const hubStep = mode === 'offline' ? plan.steps.find((s) => s.origin?.from === 'hub') : undefined;
                if (hubStep) {
                    resetPkgHubBackoff();
                    const answered = await rebuildCatalog(set).done;
                    if (!here()) return null;
                    if (!answered) {
                        Toast.warning(buildHubBlockedMessage(hubStep.name));
                        release();
                        return { ok: false, completed: 0, failed: { name: hubStep.name, reason: 'hub_unreachable' }, log: '' };
                    }
                }

                // Uninstall pre-flight guard: a FRESH health probe (the cached gPkgHealth can
                // lag a `stop` from the command line). With a service still running nothing
                // is removed; the cache is set to what the probe saw, so the chip and the
                // run switch stay — the package is still installed.
                for (const step of plan.steps) {
                    if (step.kind !== 'uninstall') continue;
                    const fresh = await checkPkgHealth(step.name);
                    if (!here()) return null;
                    if (servicesRunning(fresh)) {
                        Toast.warning(buildBlockedMessage(step.name, fresh));
                        set(gPkgHealth, (prev) => ({ ...prev, [step.name]: fresh }));
                        release();
                        return { ok: false, completed: 0, failed: { name: step.name, reason: 'services_running' }, log: '' };
                    }
                }

                const check = await stillAsPlanned(set, plan, about);
                if (!here()) return null;
                if (check.now !== 'yes') {
                    release();
                    if (check.now === 'changed') return { ok: false, completed: 0, outdated: true, log: '' };
                    return { ok: false, completed: 0, failed: { name: plan.request.name, reason: 'server_unread' }, log: '' };
                }
                const { there } = check;
                if (there !== undefined)
                    plan = { ...plan, steps: plan.steps.map((s) => (s.name === about.redo?.name && s.kind === 'install' ? { ...s, kind: 'update' as const, from: there } : s)) };

                const catalog = get(gCatalogAll);
                const progress: StepProgress[] = plan.steps.map((s) => ({ name: s.name, kind: s.kind, state: 'pending', phase: 0 }));
                const emit = () => {
                    if (here()) onProgress?.(progress.map((p) => ({ ...p })));
                };
                emit();

                const done: Done[] = [];
                const logs: string[] = [];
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
                        fullName: step.repo ?? '',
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
                    });
                    logs.push(`== ${step.kind} ${step.name}${step.to ? ` ${step.to}` : ''} ==`, result.log);
                    done.push({ app, command: step.kind, ok: result.ok });
                    if (!result.ok) {
                        progress[i] = { ...progress[i], state: 'failed', reason: result.reason };
                        emit();
                        failed = { name: step.name, reason: result.reason, ...(result.gone ? { gone: true as const } : {}) };
                        break;
                    }
                    progress[i] = { ...progress[i], state: 'done', phase: RUN_PHASES[step.kind].length - 1 };
                    emit();
                }

                window.removeEventListener('beforeunload', askBeforeLeaving);
                if (!here()) return null;
                void answerWithin(REFRESH_TIMEOUT_MS, refreshAfter(session, done))
                    .catch(() => undefined)
                    .finally(release);

                const requested = plan.request.name;
                const others = done.filter((d) => d.ok && d.app.name !== requested).length;
                const kind = plan.request.kind;
                if (!failed)
                    Toast.success(
                        kind === 'repair'
                            ? `${requested} repaired`
                            : `${requested} ${VERB[kind]}${others > 0 ? ` with ${others} other package${others > 1 ? 's' : ''}` : ''}`
                    );
                else Toast.error(`${failed.name} ${plan.steps.find((s) => s.name === failed?.name)?.kind ?? ''} failed: ${failed.reason}`);
                return { ok: !failed, completed: done.filter((d) => d.ok).length, failed, log: logs.join('\n') };
            },
        [begin]
    );
}
