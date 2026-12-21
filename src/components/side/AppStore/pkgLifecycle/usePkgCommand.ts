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
import type { TransactionInterface_UNSTABLE } from 'recoil';
import { useAtomTransaction } from '@/recoil/useAtomTransaction';
import { registerTabSessionExit, useTabTransaction } from '@/features/tabs/runtime';
import { Toast } from '@/design-system/components';
import { SEARCH_RES, APP_INFO } from '@/api/repository/appStore';
import { getFiles } from '@/api/repository/fileTree';
import { getInstalledIcons, invalidateLocalArchiveCache } from '@/api/repository/onpremCatalog';
import { fileTreeParser } from '@/utils/fileTreeParser';
import { isCurUserEqualAdmin } from '@/utils';
import { buildCatalog, installedIconOf, listInstalledNames } from '../catalog';
import { invalidatePkgHtmlCache } from '../pkgHtml';
import {
    gCatalogAll,
    gCatalogScanWarnings,
    gCatalogStatus,
    gPkgBusy,
    gPkgHealth,
    gSearchPkgName,
    gSearchPkgs,
    type CatalogMode,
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
import type { PkgHealthStatus } from './steps/pkgHealth';
import { installedMeta } from './manifest';
import { phaseOfLabel, RUN_PHASES, type StepProgress } from './runProgress';
import type { Plan } from '../pkgPlan';

const TAB_TYPE = 'appStore';

// Uninstall pre-flight guard predicate. Returns true when a fresh health probe
// shows at least one service still running — caller must abort uninstall and
// surface a Toast. Errors-only state (running=0 with errors[]) does NOT block:
// the user can uninstall a broken package whose services are already down.
// Legacy controllers without `serviceSummary` fall back to the boolean
// `running` / `status === 'running'` signal. Unreachable controllers never
// block — punishing them would strand packages whose CGI endpoint is gone.
export function shouldBlockUninstall(fresh: PkgHealthStatus): boolean {
    if (!fresh.reachable) return false;
    if (fresh.serviceSummary) return fresh.serviceSummary.running > 0;
    return fresh.running === true || fresh.status === 'running';
}

// Toast copy for the blocked path. Kept here (not inline) so tests can pin the
// shape without re-parsing the call site.
export function buildBlockedMessage(appName: string, fresh: PkgHealthStatus): string {
    const count = fresh.serviceSummary?.running ?? 1;
    return `${count} service(s) of ${appName} are still running. Stop them first and try again.`;
}

/**
 * issue #1452 — refuse a hub-sourced install/update when the hub is not in play.
 *
 * WHY A SECOND GATE. The card already hides the affordance: `applyOfflineSelectable`
 * masks `source: 'hub'` rows and `applyOfflineEligibility` recomputes the default
 * target, so an offline panel does not offer these. But that gating is computed at
 * RENDER time from a status the panel may have held for minutes, and the network
 * can drop while a version menu is open. Commands are the last checkpoint before
 * the wire, so the check belongs here too.
 *
 * ONLY AN EXPLICIT `'hub'` IS REFUSED. `undefined` is the historical shape of every
 * caller that does not pick a row (`item.tsx` start/stop, the experiment-mode
 * custom-version input), and `'local'` reads a file on this machine. Widening this
 * to "anything not local" would break the custom-tag path for no offline gain.
 */
export function shouldBlockHubCommand(mode: CatalogMode, command: PkgCommand, source?: 'hub' | 'local'): boolean {
    if (source !== 'hub') return false;
    if (command !== 'install' && command !== 'update') return false;
    return mode !== 'online';
}

/** Toast copy for the refusal above. */
export function buildHubBlockedMessage(appName: string): string {
    return `${appName}: the package hub is unreachable. Only locally archived versions can be installed right now.`;
}

/**
 * Where the chosen version must come from (issue #1452).
 *
 * OPTIONAL ON PURPOSE. Every historical call site passes at most three arguments
 * (`item.tsx` start/stop, `info.tsx` detail actions) and keeps working unchanged:
 * an absent `source` leaves `LifecycleContext` exactly as it was, i.e. the GitHub
 * path. Only the version picker, which knows which row was clicked, fills it in.
 */
export interface PkgCommandOptions {
    /**
     * `'local'` ⇒ extract the archive holding this name+version;
     * `'hub'`/undefined ⇒ `pkg copy github.com/...`.
     *
     * THE ONLY OPTION, and the only one there can be: the source is the row the
     * user clicked, which the server cannot infer. It used to be joined by an
     * `archivePath` looked up from a recoil atom — the archive is now found
     * server-side from the package name and the version (`ctx.tag`).
     */
    source?: 'hub' | 'local';
}

type RefreshRuntime = {
    run: ReturnType<typeof useTabTransaction>;
    transact: ReturnType<typeof useAtomTransaction>;
    set: TransactionInterface_UNSTABLE['set'];
    startSession: number;
    sameSession: () => boolean;
};

/**
 * Run ONE lifecycle command against the server. Never throws: a thrown step becomes a
 * failed result. `onProgress` receives the step labels (issue #1587 progress bar).
 */
async function executeCommand(
    app: APP_INFO,
    command: PkgCommand,
    version: string | undefined,
    opts: PkgCommandOptions | undefined,
    onProgress?: (label: string) => void
): Promise<StepResult> {
    const appName = app.name;
    const ctx: LifecycleContext = {
        appName,
        // issue #1369: a user-picked version (install/update specific version)
        // takes precedence; fall back to the hub latest_version.
        fullName: app.github?.full_name ?? '',
        tag: version || app.latest_version || undefined,
        // issue #1452: the picker resolved the selected version to a
        // source before calling. Undefined keeps the historical
        // GitHub-only behaviour for callers that do not select a row.
        source: opts?.source,
        logs: [],
        // issue #1587: the plan runner's progress bar listens here.
        onProgress,
    };

    let result: StepResult;
    try {
        if (command === 'install') result = await runInstall(ctx);
        else if (command === 'update') result = await runUpdate(ctx);
        else if (command === 'uninstall') result = await runUninstall(ctx);
        else if (command === 'start') result = await runStart(ctx);
        else result = await runStop(ctx);
    } catch (e: any) {
        result = { ok: false, log: e?.message ?? String(e), reason: e?.message ?? 'unexpected error' };
    }
    return result;
}

/**
 * What follows commands: health, the catalog, open detail tabs, the file tree and the
 * views of an uninstalled package. Shared by the single command and the plan runner
 * (issue #1587), which calls it ONCE for every package the plan touched.
 */
async function refreshAfter(
    { run, transact, set, startSession, sameSession }: RefreshRuntime,
    done: Array<{ app: APP_INFO; command: PkgCommand; ok: boolean }>,
): Promise<boolean> {
    if (!sameSession()) return false;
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
            if (!sameSession()) return false;
            set(gPkgHealth, (prev) => ({ ...prev, [appName]: status }));
        }
    }

    // Rebuild the catalog through the SAME merge AppStoreSide.pkgsSearch
    // uses (issue #1452). This used to be an inline copy of that logic
    // wrapped in a catch, which meant an unreachable hub left the panel
    // frozen on pre-command state after every install/uninstall; the
    // merge now degrades per source, so the local archive and the
    // installed packages still refresh with the hub down.
    //
    // The search term comes from gSearchPkgName here (this hook has no
    // local state) and from component state in index.tsx — both feed the
    // one `search` parameter so the two paths cannot drift.
    try {
        const search = transact(({ get }) => get(gSearchPkgName));
        // The local-archive scan is cached (it opens every zip on the
        // server, so the search debounce must not repeat it). A command
        // is one of the few moments the archive directory can actually
        // have changed — an offline install reads from it, and a future
        // "register archive" flow writes to it — so drop the cache here
        // and let this one rebuild pay for the rescan.
        invalidateLocalArchiveCache();
        invalidatePkgHtmlCache();
        const { pkgs, all, mode, hubError, lastSyncAt, scanWarnings } = await buildCatalog({ search });
        if (!sameSession()) return false;
        set(gCatalogStatus, { mode, hubError, lastSyncAt });
        set(gCatalogAll, all);
        // issue #1452 — the SECOND of the two places a catalog build
        // lands, and it must publish the findings too. The rescan a few
        // lines up is triggered precisely because a command may have
        // changed the archive directory and /public/, so this is the one
        // rebuild MOST likely to add or clear a warning: an uninstall
        // that removes a hand-extracted directory has to make its
        // warning disappear, and leaving it to the next keystroke would
        // show the user an accusation about a directory they just
        // deleted.
        set(gCatalogScanWarnings, scanWarnings);
        set(gSearchPkgs, { installed: [], exact: [], possibles: pkgs, broken: [] } as SEARCH_RES);
    } catch {
        /* buildCatalog does not reject; keep the list as-is if it ever does */
    }

    if (!sameSession()) return false;

    for (const { app } of done) {
        const appName = app.name;
        // Sync the detail tab (if open) with new installed_frontend / version /
        // packageService. Single manifest read drives all three so the detail
        // tab stays consistent with the catalog row above.
        try {
            const installedNames = await listInstalledNames();
            if (!sameSession()) return false;
            const isInstalled = installedNames.has(appName);
            const manifest = isInstalled ? await readManifest(appName) : null;
            if (!sameSession()) return false;
            const installed_version = typeof manifest?.version === 'string' ? manifest.version : '';
            const installation = {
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
            run(tx => tx.updateTabs((boardList, _selected, meta) => {
                if (meta.sessionRevision !== startSession) return {};
                const target = boardList.find(b => b.type === TAB_TYPE && b.code?.app?.name === appName);
                if (!target) return {};
                const code = { ...target.code, app: { ...target.code.app, ...installation }, status: target.code.status ?? 'POSSIBLE' };
                const boards = boardList.map(b => b === target ? { ...b, name: `PKG: ${appName}`, code, savedCode: code } : b);
                return { boards };
            }, { intent: 'save' }));
        } catch {
            /* nothing to update */
        }
    }

    if (!sameSession()) return false;

    // Refresh file tree (install/uninstall change /public/ contents).
    try {
        const sReturn: any = await getFiles('/');
        if (!sameSession()) return false;
        if (sReturn && sReturn?.data) {
            const sParedData = fileTreeParser(sReturn.data, '/', 0, '0');
            set(gFileTree, JSON.parse(JSON.stringify(sParedData)));
        }
    } catch {
        /* ignore */
    }

    if (!sameSession()) return false;

    for (const { app, command, ok } of done) {
        const appName = app.name;
        // After uninstall, drop appView tab + side iframe pointing at the removed pkg.
        if (command === 'uninstall' && ok) {
            // the theme state it wrote, when it was the theme's owner, is no longer worn (an
            // uninstall cannot reach a browser's storage: the page looks for the owner instead)
            void checkThemeOwner(appName);
            run(tx => tx.closePkgSession(appName, false));
        }
    }
    return sameSession();
}

const VERB: Record<PkgCommand, string> = { install: 'installed', update: 'updated', uninstall: 'uninstalled', start: 'started', stop: 'stopped' };

export function usePkgCommand() {
    const run = useTabTransaction();
    const transact = useAtomTransaction();
    return useMemo(() => {
        const set: TransactionInterface_UNSTABLE['set'] = (atom, update) => transact(({ set }) => set(atom, update));
        return async (app: APP_INFO, command: PkgCommand, version?: string, opts?: PkgCommandOptions): Promise<StepResult | null> => {
            if (!isCurUserEqualAdmin()) return null;

            const appName = app.name;
            const startSession = run(tx => tx.getSessionRevision());
            const sameSession = () => run(tx => tx.getSessionRevision()) === startSession;
            const busyMap = transact(({ get }) => get(gPkgBusy));
            if (busyMap[appName]) return null;

            // issue #1452 — refuse a hub fetch the current mode forbids, BEFORE
            // the busy lock is taken and before any step runs. See
            // `shouldBlockHubCommand` for why the UI gate is not enough.
            const catalogStatus = transact(({ get }) => get(gCatalogStatus));
            const catalogMode: CatalogMode = catalogStatus?.mode ?? 'online';
            if (shouldBlockHubCommand(catalogMode, command, opts?.source)) {
                Toast.warning(buildHubBlockedMessage(appName));
                return { ok: false, log: '', reason: 'hub_unreachable' };
            }

            set(gPkgBusy, (prev) => ({ ...prev, [appName]: command }));
            // Release this command's lock at logout. Its late response must never release a new login's lock.
            const clearBusy = () => set(gPkgBusy, prev => ({ ...prev, [appName]: null }));
            const unregister = registerTabSessionExit(() => {
                unregister();
                clearBusy();
            });
            try {
                // Uninstall pre-flight guard: a fresh health probe (NOT the
                // cached gPkgHealth — that can lag a manual `stop` from the
                // CLI) decides whether to block. If any service is still
                // running we warn, refresh the cache to whatever the probe
                // saw, release the busy lock, and bail out before runUninstall
                // touches the package. The cache is SET (not deleted) so the
                // chip / RunSwitch stay visible — the package is still
                // installed, we just refused to remove it.
                if (command === 'uninstall') {
                    const fresh = await checkPkgHealth(appName);
                    if (!sameSession()) return null;
                    if (shouldBlockUninstall(fresh)) {
                        Toast.warning(buildBlockedMessage(appName, fresh));
                        set(gPkgHealth, (prev) => ({ ...prev, [appName]: fresh }));
                        return { ok: false, log: '', reason: 'services_running' };
                    }
                }

                const result = await executeCommand(app, command, version, opts);
                if (!sameSession()) return null;

                const stayed = await refreshAfter({ run, transact, set, startSession, sameSession }, [{ app, command, ok: result.ok }]);
                if (!stayed) return null;

                if (result.ok) Toast.success(`${appName} ${VERB[command]}`);
                else Toast.error(`${appName} ${command} failed: ${result.reason}`);
                return result;
            } finally {
                unregister();
                if (sameSession()) clearBusy();
            }
        };
    }, [run, transact]);
}

/** How a plan run ended (issue #1587). */
export interface PlanRunOutcome {
    ok: boolean;
    /** Steps that finished. A failed run keeps them: each is a working install on its own. */
    completed: number;
    failed?: { name: string; reason: string };
    /** Every step's log, one after another. */
    log: string;
}

/**
 * issue #1587 — run an install plan: its steps one at a time, dependencies first.
 *
 * STOPS AT THE FIRST FAILURE AND UNDOES NOTHING. A dependency installed before the
 * failure is a correct install in its own right; rolling it back would be a second
 * risky operation on a server already in trouble. A Retry plans again from what is
 * installed now, so it starts where this run stopped.
 *
 * Every package in the plan is busy until the run ends, and the panel is refreshed
 * ONCE at the end — not between steps, so the cards do not flicker through
 * half-finished states while the window shows the run.
 */
export function usePkgPlanRunner() {
    const run = useTabTransaction();
    const transact = useAtomTransaction();
    return useMemo(() => {
        const set: TransactionInterface_UNSTABLE['set'] = (atom, update) => transact(({ set }) => set(atom, update));
        return async (plan: Plan, onProgress?: (steps: StepProgress[]) => void): Promise<PlanRunOutcome | null> => {
            if (!isCurUserEqualAdmin()) return null;
            if (plan.blocked || plan.steps.length === 0) return null;

            const startSession = run(tx => tx.getSessionRevision());
            const sameSession = () => run(tx => tx.getSessionRevision()) === startSession;
            const names = plan.steps.map((s) => s.name);
            const busyMap = transact(({ get }) => get(gPkgBusy));
            if (names.some((n) => busyMap[n])) return null;

            // Same last checkpoint as the single command (issue #1452).
            const catalogStatus = transact(({ get }) => get(gCatalogStatus));
            const catalogMode: CatalogMode = catalogStatus?.mode ?? 'online';
            const hubStep = plan.steps.find((s) => s.kind !== 'uninstall' && shouldBlockHubCommand(catalogMode, s.kind, s.source));
            if (hubStep) {
                Toast.warning(buildHubBlockedMessage(hubStep.name));
                return { ok: false, completed: 0, failed: { name: hubStep.name, reason: 'hub_unreachable' }, log: '' };
            }

            set(gPkgBusy, (prev) => ({ ...prev, ...Object.fromEntries(plan.steps.map((s) => [s.name, s.kind])) }));
            const release = () => set(gPkgBusy, (prev) => ({ ...prev, ...Object.fromEntries(names.map((n) => [n, null])) }));
            const unregister = registerTabSessionExit(() => {
                unregister();
                release();
            });

            try {
                // The uninstall pre-flight guard, as in `usePkgCommand`.
                for (const step of plan.steps) {
                    if (step.kind !== 'uninstall') continue;
                    const fresh = await checkPkgHealth(step.name);
                    if (!sameSession()) return null;
                    if (shouldBlockUninstall(fresh)) {
                        Toast.warning(buildBlockedMessage(step.name, fresh));
                        set(gPkgHealth, (prev) => ({ ...prev, [step.name]: fresh }));
                        return { ok: false, completed: 0, failed: { name: step.name, reason: 'services_running' }, log: '' };
                    }
                }

                const catalog = transact(({ get }) => get(gCatalogAll));
                const progress: StepProgress[] = plan.steps.map((s) => ({ name: s.name, kind: s.kind, state: 'pending', phase: 0 }));
                const emit = () => onProgress?.(progress.map((p) => ({ ...p })));
                emit();

                const done: Array<{ app: APP_INFO; command: PkgCommand; ok: boolean }> = [];
                const logs: string[] = [];
                let failed: PlanRunOutcome['failed'];
                for (let i = 0; i < plan.steps.length; i++) {
                    if (!sameSession()) return null;
                    const step = plan.steps[i];
                    // The card carries `github.full_name`, which the hub fetch needs.
                    const app: APP_INFO = catalog.find((c) => c.name === step.name && !c.stray) ?? {
                        name: step.name,
                        latest_version: step.to ?? '',
                        published_at: '',
                        github: { full_name: '' } as APP_INFO['github'],
                    };
                    progress[i] = { ...progress[i], state: 'running', phase: 0 };
                    emit();
                    const result = await executeCommand(app, step.kind, step.to, { source: step.source }, (label) => {
                        if (!sameSession()) return;
                        const phase = phaseOfLabel(step.kind, label, progress[i].phase);
                        if (phase === progress[i].phase) return;
                        progress[i] = { ...progress[i], phase };
                        emit();
                    });
                    if (!sameSession()) return null;
                    logs.push(`== ${step.kind} ${step.name}${step.to ? ` ${step.to}` : ''} ==`, result.log);
                    done.push({ app, command: step.kind, ok: result.ok });
                    if (!result.ok) {
                        progress[i] = { ...progress[i], state: 'failed', reason: result.reason };
                        emit();
                        failed = { name: step.name, reason: result.reason };
                        break;
                    }
                    progress[i] = { ...progress[i], state: 'done', phase: RUN_PHASES[step.kind].length - 1 };
                    emit();
                }

                const stayed = await refreshAfter({ run, transact, set, startSession, sameSession }, done);
                if (!stayed) return null;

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
            } finally {
                unregister();
                if (sameSession()) release();
            }
        };
    }, [run, transact]);
}
