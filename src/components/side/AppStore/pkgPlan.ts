// issue #1587 — THE ONE PLACE that decides what an install, update or uninstall does
// to the packages on this server.
//
// Packages can need other packages (`neoDependencies`) and declare the server range
// they run on (`minServerVersion` … `maxServerVersion`). `planPackageChange` turns
// one request into the ordered list of package changes it takes — or the reason it
// cannot be done — and every surface reads that one answer: the card, the version
// menu, the detail page, the confirmation window and the runner. A second copy of
// any rule here is how two of them would start to disagree.
//
// PURE. No recoil, no requests: the state is handed in (see `planStateFromCatalog`)
// and the tests drive it with plain tables.
//
// The rules, in the order they are applied:
//   1. every version that would end up installed must run on this server;
//   2. a dependency keeps its installed version when its users and its own needs
//      are satisfied together. Otherwise try the newest compatible upgrade
//      that runs on this server (never down);
//   3. a changed package must still satisfy the installed packages that use it —
//      an update that would break one is refused (an uninstall warns instead);
//   4. dependencies run first. Packages that need each other (A → B → A) are
//      installed together — there is no order in which each comes after the other,
//      so the other one goes first and the requested one last (npm installs loops
//      the same way). Refusing them left an installed pair that could never update.
//
// ONE VERSION PER NAME. A package lives at `/work/public/<name>`, so two versions of
// one package cannot sit side by side; every range on a name has to agree on one.
//
// NOT HAVING HEARD IS NOT A "NO" (issue #1587). Before the hub has answered, what this
// server has is known and what only the hub could have is not. A refusal the hub's
// answer could still lift is `waiting`; everything else is decided at once — an
// uninstall, for one, never needs the hub.
//
// NO INSTALL RECORD. Who installed what, and why, is not stored: the installed
// copies' own package.json files are the whole truth, which is also why a package
// installed from the command line is checked by exactly the same rules.

import type { APP_INFO, CatalogMode, PlanPackage, PlanState, Requirement } from '@/extensions/jobTypes';
import type { LocalArchiveScanError } from '@/api/repository/onpremCatalog';
export type { InstalledPkg, PlanPackage, PlanState, Requirement } from '@/extensions/jobTypes';
import { comparePkgVersions, pkgVersionId, satisfiesPkgRange, serverFit, type PkgOrigin, type PkgVersionInfo, type VersionMetaError } from '@/utils/version/utils';
import { dependencyGraph, type Change } from './pkgDependencies';

/**
 * `repair` (issue #1587, the card's and the detail page's Repair): leave the installed
 * package as it is and bring every package it needs into range — all of them, in one
 * plan — so it runs again.
 */
export type PlanRequest =
    | {
          kind: 'install' | 'update';
          retryPublication?: boolean;
          name: string;
          /** A version the catalog lists. Neither this nor `tag`: the default one. */
          version?: string;
          /** Instead of a listed version: a release tag typed by hand (experiment mode). It is GitHub's, whatever is listed. */
          tag?: string;
      }
    | { kind: 'uninstall'; name: string }
    | { kind: 'repair'; name: string };

interface PlanStepBase {
    name: string;
    /** Installed version (update, uninstall). */
    from?: string;
    reason: 'requested' | 'dependency';
    /** Who needs this package, with the range each one asks for. */
    neededBy: Requirement[];
}

/** Puts a version there: which one, and where its bytes come from. */
export interface PlanFetchStep extends PlanStepBase {
    kind: 'install' | 'update';
    to: string;
    origin: PkgOrigin;
    /** `owner/name` on GitHub, for a step whose origin is the hub. On the step, so a Retry has it when the hub's card is gone. */
    repo?: string;
}

export interface PlanRemoveStep extends PlanStepBase {
    kind: 'uninstall';
    to?: undefined;
    origin?: undefined;
    repo?: undefined;
}

export type PlanStep = PlanFetchStep | PlanRemoveStep;

/** A dependency that is already installed at a version everyone accepts. */
export interface PlanKeep {
    name: string;
    version: string;
    neededBy: Requirement[];
}

/** An installed package that uses a package this plan changes or removes. */
export interface Dependent {
    name: string;
    version: string;
    /** The package it uses. */
    uses: string;
    range: string;
    /** Still satisfied after the plan. */
    ok: boolean;
}

/** A package that is needed and in no catalog. */
export interface Missing {
    name: string;
    neededBy: Requirement[];
}

export type PlanBlock =
    | { code: 'pendingJob'; name: string }
    /** The hub has not answered yet, and only its answer can say (issue #1587). `name`: what is being looked for. */
    | { code: 'waiting'; name: string; version?: string; neededBy?: Requirement[]; also?: Missing[]; duplicates?: string[] }
    /**
     * `hubDown`: the hub could not be read, so a hub package is missing from the catalog too.
     * `version`: the package is listed, this version of it is not.
     * `also`: the other packages the same plan needs and nobody lists.
     */
    | { code: 'unknown'; name: string; version?: string; neededBy?: Requirement[]; hubDown?: boolean; also?: Missing[]; duplicates?: string[] }
    /** Installed, but its package.json cannot be read: at which version, and what it needs, is not known. */
    | { code: 'unread'; name: string }
    | { code: 'notInstalled'; name: string }
    | { code: 'alreadyInstalled'; name: string; version: string }
    | { code: 'invalid'; name: string; version: string; detail: VersionMetaError }
    | { code: 'server'; name: string; version: string; fit: 'below' | 'above'; minServer?: string; maxServer?: string; suggest?: string }
    | { code: 'noServerFit'; name: string }
    | { code: 'offline'; name: string; version: string }
    | { code: 'notNewer'; name: string; version: string; installed: string }
    /** `invalidExcluded`: versions that would fit but whose package.json cannot be read. */
    | {
          code: 'conflict';
          name: string;
          requirements: Requirement[];
          installed?: string;
          serverExcluded: string[];
          offlineExcluded: string[];
          invalidExcluded?: string[];
          /** The hub could not be read: a version that fits may be on it. */
          hubDown?: boolean;
          duplicates?: string[];
      }
    | { code: 'breaks'; name: string; version: string; dependents: Dependent[]; suggest?: string };

export interface Plan {
    request: PlanRequest;
    /** The requested package's version (install / update). */
    target?: { name: string; version: string };
    /** Execution order: dependencies first. Empty when blocked. */
    steps: PlanStep[];
    /** Dependencies left exactly as they are. */
    keeps: PlanKeep[];
    /** Installed packages that use what this plan changes (all of them `ok` unless it is an uninstall). */
    dependents: Dependent[];
    /** Uninstall / update: installed packages whose package.json cannot be read — whether they need what this moves is not known. */
    unread?: string[];
    /** The requested version is in no catalog: what it needs and which server it runs on is not known. */
    unlisted?: boolean;
    blocked?: PlanBlock;
}

// ---------------------------------------------------------------------------

const newestFirst = (list: PkgVersionInfo[]): PkgVersionInfo[] =>
    [...list].sort((a, b) => {
        const c = comparePkgVersions(a.version, b.version);
        return c === null ? 0 : -c;
    });

/** `ok`, `below`, `above`, or `invalid` (unreadable metadata) for one version. */
const fitOf = (v: PkgVersionInfo, server: string) => (v.invalid ? 'invalid' : serverFit(v.minServer, v.maxServer, server));

/** Whether the bytes of `v` can be had right now. */
// Keep build metadata, even though SemVer ordering ignores it.
export const sameRelease = (a: string, b: string) => pkgVersionId(a) === pkgVersionId(b);

export const obtainable = (v: PkgVersionInfo, hub: CatalogMode) => v.origin.from === 'local' || hub !== 'offline';

/** Can this version be installed on its own merits (server, metadata, network)? */
const installable = (v: PkgVersionInfo, state: PlanState) => fitOf(v, state.serverVersion) === 'ok' && obtainable(v, state.hub);

const blockedPlan = (request: PlanRequest, blocked: PlanBlock, target?: Plan['target']): Plan => ({
    request,
    target,
    steps: [],
    keeps: [],
    dependents: [],
    blocked,
});

/** Refused for good: the hub's answer, if it is still to come, will not change it. */
export const isRefused = (plan: Plan): boolean => !!plan.blocked && plan.blocked.code !== 'waiting';

/** Installed packages, `names` left out, whose own needs could not be read. */
const unreadBeside = (state: PlanState, names: string[]): string[] =>
    Object.values(state.packages)
        .filter((p) => !names.includes(p.name) && p.installed?.needsUnread)
        .map((p) => p.name);

// The directory scan can report a version without reading the full dependency
// information. Keep it for display and removal, never plan a change from it.
export const unreadManifest = (invalid?: VersionMetaError) => typeof invalid === 'object' && invalid?.field === 'manifest';

/**
 * Turn one request into the package changes it takes, in order — or the reason it
 * cannot be done. See the header for the rules.
 */
export function planPackageChange(state: PlanState, request: PlanRequest): Plan {
    const pkg = state.packages[request.name];
    if (pkg?.pendingJob) return blockedPlan(request, { code: 'pendingJob', name: request.name });

    if (request.kind === 'uninstall') {
        if (!pkg?.installed) return blockedPlan(request, { code: 'notInstalled', name: request.name });
        // Uninstall is never refused for a dependent: the user is warned and may go
        // ahead. The dependents then show "needed package missing" on their cards.
        const dependents: Dependent[] = [];
        const unread = unreadBeside(state, [request.name]);
        for (const other of Object.values(state.packages)) {
            if (other.name === request.name || !other.installed) continue;
            const range = other.installed.neoDependencies?.[request.name];
            if (range !== undefined) dependents.push({ name: other.name, version: other.installed.version, uses: request.name, range, ok: false });
        }
        return {
            request,
            steps: [{ name: request.name, kind: 'uninstall', from: pkg.installed.version, reason: 'requested', neededBy: [] }],
            keeps: [],
            dependents,
            ...(unread.length ? { unread } : {}),
        };
    }

    if (request.kind !== 'install' && unreadManifest(pkg?.installed?.invalid)) return blockedPlan(request, { code: 'unread', name: request.name });
    if (request.kind === 'repair') {
        if (!pkg?.installed) return blockedPlan(request, { code: 'notInstalled', name: request.name });
        return resolveDependencies(state, request, undefined);
    }

    if (!pkg) return blockedPlan(request, notInCatalog(state, { name: request.name }));
    if (request.kind === 'install' && pkg.installed)
        return blockedPlan(request, { code: 'alreadyInstalled', name: request.name, version: pkg.installed.version });
    if (request.kind === 'update' && !pkg.installed) return blockedPlan(request, { code: 'notInstalled', name: request.name });

    if (pkg.installed && !pkg.installed.version) return blockedPlan(request, { code: 'unread', name: request.name });

    // ── The requested version ──────────────────────────────────────────────
    const asked = request.tag ?? request.version;
    if (!asked) {
        const version = defaultTarget(state, request.kind, request.name);
        if (!version) return blockedPlan(request, noTargetReason(state, request.kind, request.name));
        return planPackageChange(state, { ...request, version });
    }
    const wanted = pkgVersionId(asked);
    const listed = pkg.versions.find((v) => v.version === wanted);
    // A typed tag that is a listed version IS that version, however it was typed: its
    // source knows how the release spells it (`v1.0.0` or `1.0.0`), and the other spelling
    // does not exist there. Anything else is GitHub's, as typed — and nothing is known
    // about its server range or its dependencies.
    const cand: PkgVersionInfo | undefined = listed ?? (request.tag && pkg.repo ? { version: wanted, origin: { from: 'hub', ref: request.tag }, minServer: '' } : undefined);
    // (its archive was taken away, say, while the window was open; or a tag was typed for a
    // package whose repository is not known)
    if (!cand) return blockedPlan(request, notInCatalog(state, { name: request.name, version: wanted }));
    const target = { name: request.name, version: cand.version };
    if (cand.invalid) return blockedPlan(request, { code: 'invalid', name: request.name, version: cand.version, detail: cand.invalid }, target);
    const fit = fitOf(cand, state.serverVersion);
    if (fit === 'below' || fit === 'above') {
        return blockedPlan(
            request,
            {
                code: 'server',
                name: request.name,
                version: cand.version,
                fit,
                minServer: cand.minServer,
                maxServer: cand.maxServer,
                suggest: defaultTarget(state, request.kind, request.name),
            },
            target,
        );
    }
    if (!obtainable(cand, state.hub)) return blockedPlan(request, { code: 'offline', name: request.name, version: cand.version }, target);
    const installedVersion = pkg.installed?.version;
    const allowed = request.retryPublication
        ? pkg.unpublished && listed && installedVersion && sameRelease(installedVersion, listed.version)
        : !installedVersion || comparePkgVersions(installedVersion, cand.version) === -1;
    if (request.kind === 'update' && !allowed && installedVersion) {
        return blockedPlan(request, { code: 'notNewer', name: request.name, version: cand.version, installed: installedVersion }, target);
    }

    const plan = resolveDependencies(state, request, {
        target,
        change: { version: cand.version, origin: cand.origin, kind: request.kind, from: installedVersion, reason: 'requested', deps: cand.neoDependencies ?? {} },
    });
    return listed ? plan : { ...plan, unlisted: true };
}

/** Newest obtainable replacement that satisfies the version, server and upgrade rules. */
function chooseDependency(state: PlanState, pkg: PlanPackage, requirements: Requirement[]): Change | PlanBlock {
    const { name, installed } = pkg;
    if (installed && !installed.version) return { code: 'unread', name };
    const serverExcluded: string[] = [];
    const invalidExcluded: string[] = [];
    const offlineExcluded: string[] = [];
    for (const v of newestFirst(pkg.versions)) {
        // Only the explicitly requested package can be retried in place.
        if (installed && comparePkgVersions(installed.version, v.version) !== -1) continue;
        if (!requirements.every((r) => satisfiesPkgRange(v.version, r.range))) continue;
        if (v.invalid) invalidExcluded.push(v.version);
        else if (fitOf(v, state.serverVersion) !== 'ok') serverExcluded.push(v.version);
        else if (!obtainable(v, state.hub)) offlineExcluded.push(v.version);
        else return {
            version: v.version,
            origin: v.origin,
            kind: installed ? 'update' : 'install',
            from: installed?.version,
            reason: 'dependency',
            deps: v.neoDependencies ?? {},
        };
    }
    return dependencyConflict(state, pkg, requirements, serverExcluded, offlineExcluded, invalidExcluded);
}

function dependencyConflict(
    state: PlanState, pkg: PlanPackage, requirements: Requirement[],
    serverExcluded: string[] = [], offlineExcluded: string[] = [], invalidExcluded: string[] = []
): PlanBlock {
    const { name, installed } = pkg;
    if (state.hub === 'waiting') return { code: 'waiting', name, neededBy: requirements };
    return {
        code: 'conflict', name, requirements, installed: installed?.version, serverExcluded, offlineExcluded,
        ...(invalidExcluded.length ? { invalidExcluded } : {}),
        ...(state.hub === 'offline' ? { hubDown: true } : {}),
        ...duplicatesOf(state, name),
    };
}

type DependencyGraph = ReturnType<typeof dependencyGraph>;

/** The requested version is fixed. Check its users on every settled graph, including a trial keep. */
function targetConflict(state: PlanState, graph: DependencyGraph, root: string, active: Set<string>): PlanBlock | undefined {
    const requested = graph.changes.get(root);
    // Repair leaves the root in place. Only a dependency in this plan can
    // require a different root version and make the repair impossible.
    const onTarget = graph.requirementsOn(root).filter(r => requested !== undefined || active.has(r.by));
    if (!onTarget.length) return undefined;
    const version = graph.versionAfter(root);
    if (!version) return { code: 'unread', name: root };
    const dependents: Dependent[] = onTarget.map(r => ({
        name: r.by,
        version: graph.versionAfter(r.by) ?? '',
        uses: root,
        range: r.range,
        ok: satisfiesPkgRange(version, r.range),
    }));
    if (dependents.every(d => d.ok)) return undefined;
    if (!requested) return dependencyConflict(state, state.packages[root], onTarget);
    const suggest = newestFitting(state, root, requested.from, v => onTarget.every(r => satisfiesPkgRange(v.version, r.range)));
    return { code: 'breaks', name: root, version, dependents, suggest };
}

/** Settle one choice without making any optional changes. Search history belongs to this attempt alone. */
function settleDependencies(state: PlanState, graph: DependencyGraph, root: string, keep?: string) {
    const revisions = new Set<string>();
    // A detached candidate contributes no constraints. Keep only its version
    // choice so a different path back to it does not restart the same cycle.
    const candidates = new Map(graph.changes);
    if (keep !== undefined) graph.replace(keep);

    // Extending a chain needs no limit. Only replacing a previous choice can
    // repeat the same set of versions with the same unsatisfied dependency.
    function revisiting(name: string) {
        const key = JSON.stringify([name, Array.from(graph.changes, ([n, c]) => [n, c.version])]);
        if (revisions.has(key)) return true;
        revisions.add(key);
        return false;
    }

    for (;;) {
        const walk = graph.trace(name => !!state.packages[name]?.pendingJob);
        let moved = false;
        const canKeep = new Set<string>();
        let problem: PlanBlock | Missing | undefined;
        const also: Missing[] = [];
        for (const name of walk.active) {
            if (name === root) continue; // fixed by the user; checked as a dependent below
            const pkg = state.packages[name];
            const before = pkg?.installed?.version;
            const reqs = walk.constraintsOn(name);
            if (!reqs.length) continue;
            if (unreadManifest(pkg?.installed?.invalid)) {
                problem ??= { code: 'unread', name };
                continue;
            }
            if (!pkg) {
                const missing = { name, neededBy: reqs };
                if (problem) also.push(missing);
                else problem = missing;
                continue;
            }
            const accepts = (version: string) => reqs.every((r) => satisfiesPkgRange(version, r.range));
            const proposed = graph.changes.get(name);
            const current = proposed?.version ?? before;
            if (current && accepts(current)) {
                if (proposed && before && accepts(before)) canKeep.add(name);
                continue;
            }
            const candidate = candidates.get(name);
            const replacement = candidate && accepts(candidate.version) ? candidate : chooseDependency(state, pkg, reqs);
            // Resolve changes together before trying to restore an installed
            // version: its old requirements may have caused this very cycle.
            const choice = 'code' in replacement && before && accepts(before) ? undefined : replacement;
            if (choice && 'code' in choice) problem ??= choice;
            else if (proposed && revisiting(name)) problem ??= dependencyConflict(state, pkg, reqs);
            else {
                if (choice) candidates.set(name, choice);
                graph.replace(name, choice);
                moved = true;
            }
        }

        if (moved) continue;
        const failure = problem && !('code' in problem)
            ? notInCatalog(state, { ...problem, ...(also.length ? { also } : {}) })
            : problem;
        const blocked = failure ?? (walk.deferred === undefined ? targetConflict(state, graph, root, walk.active) : undefined);
        return { ...walk, canKeep, blocked };
    }
}

type Selection = { graph: DependencyGraph; dependencies: Set<string>; constraintsOn: (name: string) => Requirement[] };

/** First find a feasible graph. Then try to avoid each unnecessary upgrade once. */
function selectDependencies(state: PlanState, root: string, requested?: Change): PlanBlock | Selection {
    const graph = dependencyGraph(state, root, requested);
    const settle = (keep?: string) => settleDependencies(state, graph, root, keep);
    let result = settle();
    const originalFailure = result.blocked;

    // Depending on traversal order an installed copy may have been kept from
    // the start. Its own unsatisfied requirements can still force an upgrade.
    const triedAlternatives = new Set<string>();
    while (result.blocked && result.deferred === undefined) {
        let changed = false;
        // A candidate elsewhere can sustain the very cycle that triggered
        // this conflict. Prefer dropping optional upgrades before adding one.
        for (const name of [...result.canKeep, ...result.ancestorsOf(result.blocked.name)]) {
            if (triedAlternatives.has(name) || !graph.installedOf(name)) continue;
            triedAlternatives.add(name);
            if (result.canKeep.has(name)) graph.replace(name);
            else {
                if (graph.changes.has(name)) continue;
                const upgrade = chooseDependency(state, state.packages[name], result.constraintsOn(name));
                if ('code' in upgrade) continue;
                graph.replace(name, upgrade);
            }
            changed = true;
            break;
        }
        if (!changed) return originalFailure ?? result.blocked;
        result = settle();
    }

    // A keep is a preference, not a requirement. Its entire dependency tree
    // must work before it replaces a feasible graph. A pending job on that
    // tree is a recovery guard, never a reason to choose an upgrade instead.
    const triedKeeps = new Set<string>();
    while (!result.blocked) {
        const name = [...result.canKeep].find(n => !triedKeeps.has(n));
        if (name === undefined) break;
        triedKeeps.add(name);
        const rollback = graph.checkpoint();
        const trial = settle(name);
        if (trial.deferred === undefined && trial.blocked) rollback();
        else result = trial;
    }
    if (result.blocked) return result.blocked;
    if (result.deferred !== undefined) return { code: 'pendingJob', name: result.deferred };
    return { graph, dependencies: result.dependencies, constraintsOn: result.constraintsOn };
}

/**
 * The dependency half of a plan. `asked` is the requested package's own change (install
 * or update); a repair has none — the package stays as installed, and only what it needs
 * moves.
 */
function resolveDependencies(state: PlanState, request: PlanRequest, asked: { target: NonNullable<Plan['target']>; change: Change } | undefined): Plan {
    const target = asked?.target;
    const selection = selectDependencies(state, request.name, asked?.change);
    if ('code' in selection) return blockedPlan(request, selection, target);
    const { graph, dependencies, constraintsOn } = selection;
    const { changes, installedOf, depsOf, versionAfter, requirementsOn } = graph;

    // ── Order and the rest of the picture ──────────────────────────────────
    // Dependencies first — walking through installed packages that stay as they are
    // too, so a change reached only through one (app → installed mid → new zlib) still
    // comes before the package that needs it.
    const order: string[] = [];
    const visited = new Set<string>();
    const visit = (name: string, stack: Set<string>) => {
        if (visited.has(name) || stack.has(name)) return;
        stack.add(name);
        for (const dep of Object.keys(depsOf(name))) if (changes.has(dep) || installedOf(dep)) visit(dep, stack);
        stack.delete(name);
        visited.add(name);
        if (changes.has(name)) order.push(name);
    };
    for (const name of [...changes.keys()].sort()) visit(name, new Set());

    const steps: PlanStep[] = order.map((name) => {
        const c = changes.get(name) as Change;
        return {
            name,
            kind: c.kind,
            from: c.from,
            to: c.version,
            origin: c.origin,
            ...(c.origin.from === 'hub' ? { repo: state.packages[name]?.repo } : {}),
            reason: c.reason,
            neededBy: c.reason === 'dependency' ? constraintsOn(name) : [],
        };
    });

    const keeps: PlanKeep[] = [];
    for (const dep of dependencies) {
        if (changes.has(dep)) continue;
        const installed = installedOf(dep);
        if (installed) keeps.push({ name: dep, version: installed.version, neededBy: requirementsOn(dep).filter((r) => changes.has(r.by)) });
    }

    // Installed packages, left as they are, that use something this plan moves.
    const dependents: Dependent[] = [];
    for (const [name, change] of changes) {
        for (const r of requirementsOn(name)) {
            if (changes.has(r.by)) continue;
            // Count users that gain a working dependency, but not an unrelated
            // installation that was broken before and stays broken.
            const ok = satisfiesPkgRange(change.version, r.range);
            if (!ok && (!change.from || !satisfiesPkgRange(change.from, r.range))) continue;
            dependents.push({
                name: r.by,
                version: versionAfter(r.by) ?? '',
                uses: name,
                range: r.range,
                ok,
            });
        }
    }

    // (a package that was not there before has nobody using it)
    const unread = steps.some((s) => s.kind === 'update') ? unreadBeside(state, [request.name, ...changes.keys()]) : [];
    return { request, target, steps, keeps, dependents, ...(unread.length ? { unread } : {}) };
}

/** Newest version that installs on its own merits, is newer than `above`, and passes `accept`. */
function newestFitting(state: PlanState, name: string, above: string | undefined, accept: (v: PkgVersionInfo) => boolean = () => true): string | undefined {
    const pkg = state.packages[name];
    if (!pkg) return undefined;
    for (const v of newestFirst(pkg.versions)) {
        if (above && comparePkgVersions(above, v.version) !== -1) continue;
        if (installable(v, state) && accept(v)) return v.version;
    }
    return undefined;
}

/**
 * The version a plain Install / Update (no version picked) goes to: the newest one
 * that runs on this server and whose whole plan goes through; failing that, the
 * newest one that runs on this server, so the window can say why it does not go.
 * A version still waiting for the hub counts as going through: stepping down to an
 * older one because of an answer that is not in yet would be the wrong default.
 * `undefined` when no version runs here (or none is newer, for an update).
 */
export function defaultTarget(state: PlanState, kind: 'install' | 'update', name: string): string | undefined {
    const pkg = state.packages[name];
    if (!pkg || unreadManifest(pkg.installed?.invalid)) return undefined;
    const above = kind === 'update' ? pkg.installed?.version : undefined;
    let fallback: string | undefined;
    for (const v of newestFirst(pkg.versions)) {
        if (above && comparePkgVersions(above, v.version) !== -1) continue;
        if (!installable(v, state)) continue;
        fallback = fallback ?? v.version;
        if (!isRefused(planPackageChange(state, { kind, name, version: v.version }))) return v.version;
    }
    return fallback;
}

/** No catalog lists the package (or that version of it) — or none that has been heard from. */
const notInCatalog = (state: PlanState, what: { name: string; version?: string; neededBy?: Requirement[]; also?: Missing[] }): PlanBlock =>
    state.hub === 'waiting' ? { code: 'waiting', ...what } : { code: 'unknown', ...what, ...(state.hub === 'offline' ? { hubDown: true } : {}), ...duplicatesOf(state, what.name) };

/** A version is on the server twice, so it is not offered at all: the way out is to take one away. */
const duplicatesOf = (state: PlanState, name: string): { duplicates?: string[] } => (state.duplicates?.[name] ? { duplicates: state.duplicates[name] } : {});

/** Why there is no default target: nothing runs here, or nothing that runs here can be fetched. */
function noTargetReason(state: PlanState, kind: 'install' | 'update', name: string): PlanBlock {
    if (state.hub === 'waiting') return { code: 'waiting', name };
    const pkg = state.packages[name] as PlanPackage;
    const above = kind === 'update' ? pkg.installed?.version : undefined;
    const candidates = newestFirst(pkg.versions).filter((v) => !above || comparePkgVersions(above, v.version) === -1);
    const fitting = candidates.find((v) => fitOf(v, state.serverVersion) === 'ok');
    if (fitting) return { code: 'offline', name, version: fitting.version };
    if (kind === 'update' && candidates.length === 0 && above) return { code: 'notNewer', name, version: above, installed: above };
    // every version's package.json unreadable: that is the reason, not the server
    const unreadable = candidates.find((v) => v.invalid);
    if (unreadable?.invalid && candidates.every((v) => v.invalid)) return { code: 'invalid', name, version: unreadable.version, detail: unreadable.invalid };
    return { code: 'noServerFit', name };
}

// ---------------------------------------------------------------------------
// The card's status — the same rules, asked about what is installed NOW. Run when
// the App Store opens, after the server version changes and after a command-line
// install: nothing is changed, the card only says what is wrong and offers the fix.
// ---------------------------------------------------------------------------

export type PkgStatus =
    | { level: 'ok' }
    /** Not installed; the default install brings other packages along. */
    | { level: 'info'; code: 'alsoChanges'; changes: Array<{ name: string; kind: 'install' | 'update' }> }
    /** Installed; a newer version exists but needs another server. */
    | { level: 'mute'; code: 'newerNeedsServer'; version: string; minServer?: string; maxServer?: string }
    /** Installed; a newer version runs here, but updating to it is refused (it would break a package that uses this one, say). */
    | { level: 'mute'; code: 'updateBlocked'; version: string; block: PlanBlock }
    /** Not installed; the version that would be installed cannot be, because of what it needs (a loop, a package no catalog lists, a conflict). */
    | { level: 'warn'; code: 'cannotInstall'; block: PlanBlock }
    /** Not installed; no version runs on this server. */
    | { level: 'warn'; code: 'noServerFit'; minServer?: string; maxServer?: string }
    /** Installed; the installed version does not run on this server. */
    | { level: 'warn'; code: 'serverRange'; fit: 'below' | 'above'; minServer?: string; maxServer?: string; fix?: PlanRequest }
    /** Its package.json declares a range or dependency that cannot be read — the installed copy's, or (not installed) every version's. */
    | { level: 'warn'; code: 'invalid'; detail: VersionMetaError; installed?: boolean }
    /** Installed; a package it needs is not installed. `blocked`: why there is no fix. `others`: the rest that are wrong. */
    | { level: 'err'; code: 'depMissing'; dep: string; range: string; fix?: PlanRequest; blocked?: PlanBlock; others?: BrokenDep[] }
    /** Installed; a package it needs is installed at a version outside the range. `blocked`: why there is no fix. `others`: the rest that are wrong. */
    | { level: 'err'; code: 'depRange'; dep: string; range: string; installed: string; fix?: PlanRequest; blocked?: PlanBlock; others?: BrokenDep[] };

/** A package an installed one needs that is missing (`installed` undefined) or out of range. */
export interface BrokenDep {
    dep: string;
    range: string;
    installed?: string;
}

/** A fix is offered only when its plan goes through. */
const fixIf = (state: PlanState, request: PlanRequest): PlanRequest | undefined => {
    const plan = planPackageChange(state, request);
    if (plan.blocked) return undefined;
    if (request.kind === 'repair') return plan.steps.length > 0 ? request : undefined;
    if (!plan.target) return undefined;
    return { ...request, version: plan.target.version } as PlanRequest;
};

/** Refusals that come from what a version needs or what uses it — not from the version itself. */
const DEPENDENCY_BLOCKS = new Set<PlanBlock['code']>(['conflict', 'breaks', 'unknown', 'pendingJob']);

/**
 * The window behind a card's reason (issue #1587): clicking the reason opens the plan
 * window for what the reason is about — the update it refuses, the install it refuses,
 * the repair — so the user reads the whole why, and what to do first, there. An
 * installed card opens the app when clicked, so the reason is the only way in.
 * `undefined`: nothing to open (the tooltip says it all).
 */
export function statusRequest(status: PkgStatus, name: string): PlanRequest | undefined {
    switch (status.level) {
        case 'ok':
            return undefined;
        case 'info':
            return { kind: 'install', name };
        case 'mute':
            return { kind: 'update', name, version: status.version };
        case 'err':
            return status.fix ?? { kind: 'repair', name };
        case 'warn':
            if (status.code === 'cannotInstall' || status.code === 'noServerFit') return { kind: 'install', name };
            if (status.code === 'serverRange') return status.fix;
            return status.installed ? undefined : { kind: 'install', name };
    }
}

/** What the card of `name` has to say, most serious first. */
export function packageStatus(state: PlanState, name: string): PkgStatus {
    const pkg = state.packages[name];
    if (!pkg) return { level: 'ok' };
    const server = state.serverVersion;

    if (!pkg.installed) {
        const plan = planPackageChange(state, { kind: 'install', name });
        // No published version at all (a package whose only release is a pre-release) says
        // nothing about the server: the card offers the experiment-mode custom tag instead.
        // Every version's package.json is unreadable: that, not the server, is the reason.
        if (plan.blocked?.code === 'invalid' && !plan.target) return { level: 'warn', code: 'invalid', detail: plan.blocked.detail };
        if (plan.blocked?.code === 'noServerFit' && pkg.versions.length > 0) {
            const valid = newestFirst(pkg.versions).filter((v) => !v.invalid);
            const lowest = valid[valid.length - 1];
            return { level: 'warn', code: 'noServerFit', minServer: lowest.minServer, maxServer: lowest.maxServer };
        }
        // The install would be refused for what it needs: say so on the card, not only in the window.
        if (plan.blocked && DEPENDENCY_BLOCKS.has(plan.blocked.code)) return { level: 'warn', code: 'cannotInstall', block: plan.blocked };
        const others = plan.steps.filter((s) => s.reason === 'dependency').map((s) => ({ name: s.name, kind: s.kind as 'install' | 'update' }));
        return others.length > 0 ? { level: 'info', code: 'alsoChanges', changes: others } : { level: 'ok' };
    }

    const installed = pkg.installed;
    // The repair, once, for whichever dependency is out: its button, or why there is none.
    const repair = () => {
        const fix = fixIf(state, { kind: 'repair', name });
        return fix ? { fix } : { blocked: planPackageChange(state, { kind: 'repair', name }).blocked };
    };
    const broken: BrokenDep[] = [];
    for (const [dep, range] of Object.entries(installed.neoDependencies ?? {})) {
        const have = state.packages[dep]?.installed?.version;
        // (installed at a version that cannot be read is not known to be wrong)
        if (have === '') continue;
        if (!have || !satisfiesPkgRange(have, range)) broken.push({ dep, range, installed: have });
    }
    if (broken.length > 0) {
        const [first, ...rest] = broken;
        const others = rest.length > 0 ? { others: rest } : {};
        if (first.installed === undefined) return { level: 'err', code: 'depMissing', dep: first.dep, range: first.range, ...others, ...repair() };
        return { level: 'err', code: 'depRange', dep: first.dep, range: first.range, installed: first.installed, ...others, ...repair() };
    }
    if (installed.invalid) return { level: 'warn', code: 'invalid', detail: installed.invalid, installed: true };
    const fit = serverFit(installed.minServer, installed.maxServer, server);
    if (fit === 'below' || fit === 'above') {
        return {
            level: 'warn',
            code: 'serverRange',
            fit,
            minServer: installed.minServer,
            maxServer: installed.maxServer,
            fix: fixIf(state, { kind: 'update', name }),
        };
    }
    const newest = newestFirst(pkg.versions).find((v) => !v.invalid);
    if (
        newest &&
        comparePkgVersions(installed.version, newest.version) === -1 &&
        fitOf(newest, server) !== 'ok' &&
        !newestFitting(state, name, installed.version)
    ) {
        return { level: 'mute', code: 'newerNeedsServer', version: newest.version, minServer: newest.minServer, maxServer: newest.maxServer };
    }
    // A newer version runs here, but the update to it is refused for what uses it or
    // what it needs — the card must not offer an Update that can only be refused.
    const next = defaultTarget(state, 'update', name);
    if (next) {
        const update = planPackageChange(state, { kind: 'update', name, version: next });
        if (update.blocked && DEPENDENCY_BLOCKS.has(update.blocked.code)) return { level: 'mute', code: 'updateBlocked', version: next, block: update.blocked };
    }
    return { level: 'ok' };
}

/** One card as the planner sees it. */
export function packageOfCard(card: APP_INFO): PlanPackage {
    return {
        name: card.name,
        ...(card.installed_unpublished && { unpublished: true }),
        ...(card.pendingJob && { pendingJob: true }),
        versions: card.versions ?? [],
        repo: card.github?.full_name || undefined,
        installed: card.installed_frontend
            ? {
                  version: card.installed_version ?? '',
                  minServer: card.installed_minServer,
                  maxServer: card.installed_maxServer,
                  neoDependencies: card.installed_neoDependencies,
                  invalid: card.installed_invalid,
                  needsUnread: card.installed_needsUnread,
              }
            : undefined,
    };
}

/** The plan state for one catalog build. Stray directories are not packages and are left out. */
export function planStateFromCatalog(all: APP_INFO[], serverVersion: string, hub: CatalogMode, scanWarnings: LocalArchiveScanError[] = []): PlanState {
    const packages: Record<string, PlanPackage> = Object.create(null);
    for (const card of all) if (card?.name && !card.stray) packages[card.name] = packageOfCard(card);
    const duplicates: Record<string, string[]> = {};
    for (const w of scanWarnings) if (w.duplicateOf) (duplicates[w.duplicateOf] ??= []).push(w.archive);
    return { serverVersion, hub, packages, ...(Object.keys(duplicates).length ? { duplicates } : {}) };
}

/**
 * The state with `card` in it — `cardNow` for a component's own copy. The catalog's own
 * card is the word on a package; this one only stands in while the catalog has none, and
 * only if there is something to say: neither here nor offered is not in the catalog.
 */
export function planStateWith(state: PlanState, card?: APP_INFO): PlanState {
    if (!card?.name || card.stray || state.packages[card.name]) return state;
    if (!card.installed_frontend && !card.versions?.length) return state;
    return { ...state, packages: { ...state.packages, [card.name]: packageOfCard(card) } };
}
