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
//   2. a dependency keeps its installed version when that satisfies every package
//      that needs it, otherwise it moves to the newest version that satisfies all
//      of them AND runs on this server (never down) — no such version is a conflict;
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
// NO INSTALL RECORD. Who installed what, and why, is not stored: the installed
// copies' own package.json files are the whole truth, which is also why a package
// installed from the command line is checked by exactly the same rules.

import type { APP_INFO } from '@/api/repository/appStore';
import { comparePkgVersions, satisfiesPkgRange, serverFit, type PkgVersionInfo } from '@/utils/version/utils';

/** What the installed copy's own package.json says. */
export interface InstalledPkg {
    version: string;
    minServer?: string;
    maxServer?: string;
    neoDependencies?: Record<string, string>;
    invalid?: string;
}

export interface PlanPackage {
    name: string;
    /** Every version that could be installed: hub ∪ the server's archives. */
    versions: PkgVersionInfo[];
    installed?: InstalledPkg;
}

export interface PlanState {
    serverVersion: string;
    /** The hub answered: hub-only versions can be fetched. */
    online: boolean;
    packages: Record<string, PlanPackage>;
}

/**
 * `repair` (issue #1587, the card's and the detail page's Repair): leave the installed
 * package as it is and bring every package it needs into range — all of them, in one
 * plan — so it runs again.
 */
export type PlanRequest = { kind: 'install' | 'update'; name: string; version?: string } | { kind: 'uninstall'; name: string } | { kind: 'repair'; name: string };

/** `by` needs `range` of the package this is attached to. */
export interface Requirement {
    by: string;
    range: string;
}

export interface PlanStep {
    name: string;
    kind: 'install' | 'update' | 'uninstall';
    /** Installed version (update, uninstall). */
    from?: string;
    /** Version it ends at (install, update). */
    to?: string;
    source?: 'hub' | 'local';
    reason: 'requested' | 'dependency';
    /** Who needs this package, with the range each one asks for. */
    neededBy: Requirement[];
}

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

export type PlanBlock =
    /** `hubDown`: the hub could not be read, so a hub package is missing from the catalog too. */
    | { code: 'unknown'; name: string; neededBy?: Requirement[]; hubDown?: boolean }
    | { code: 'notInstalled'; name: string }
    | { code: 'alreadyInstalled'; name: string; version: string }
    | { code: 'invalid'; name: string; version: string; detail: string }
    | { code: 'server'; name: string; version: string; fit: 'below' | 'above'; minServer?: string; maxServer?: string; suggest?: string }
    | { code: 'noServerFit'; name: string }
    | { code: 'offline'; name: string; version: string }
    | { code: 'notNewer'; name: string; version: string; installed: string }
    /** `invalidExcluded`: versions that would fit but whose package.json cannot be read. */
    | { code: 'conflict'; name: string; requirements: Requirement[]; installed?: string; serverExcluded: string[]; offlineExcluded: string[]; invalidExcluded?: string[] }
    | { code: 'breaks'; name: string; version: string; dependents: Dependent[]; suggest?: string };

export interface Plan {
    request: PlanRequest;
    /** The requested package's version (install / update). */
    target?: { name: string; version: string; source?: 'hub' | 'local' };
    /** Execution order: dependencies first. Empty when blocked. */
    steps: PlanStep[];
    /** Dependencies left exactly as they are. */
    keeps: PlanKeep[];
    /** Installed packages that use what this plan changes (all of them `ok` unless it is an uninstall). */
    dependents: Dependent[];
    blocked?: PlanBlock;
}

// ---------------------------------------------------------------------------

const newestFirst = (list: PkgVersionInfo[]): PkgVersionInfo[] =>
    [...list].sort((a, b) => {
        const c = comparePkgVersions(a.version, b.version);
        return c === null ? 0 : -c;
    });

const sameVersion = (a: string, b: string) => a === b || comparePkgVersions(a, b) === 0;

/** `ok`, `below`, `above`, or `invalid` (unreadable metadata) for one version. */
const fitOf = (v: PkgVersionInfo, server: string) => (v.invalid ? 'invalid' : serverFit(v.minServer, v.maxServer, server));

/** Whether the bytes of `v` can be had right now. An untagged row is a hub row. */
const obtainable = (v: PkgVersionInfo, online: boolean) => online || v.source === 'local';

/** Can this version be installed on its own merits (server, metadata, network)? */
const installable = (v: PkgVersionInfo, state: PlanState) => fitOf(v, state.serverVersion) === 'ok' && obtainable(v, state.online);

const blockedPlan = (request: PlanRequest, blocked: PlanBlock, target?: Plan['target']): Plan => ({
    request,
    target,
    steps: [],
    keeps: [],
    dependents: [],
    blocked,
});

interface Change {
    version: string;
    source?: 'hub' | 'local';
    kind: 'install' | 'update';
    from?: string;
    reason: 'requested' | 'dependency';
    deps: Record<string, string>;
}

/**
 * Turn one request into the package changes it takes, in order — or the reason it
 * cannot be done. See the header for the rules.
 */
export function planPackageChange(state: PlanState, request: PlanRequest): Plan {
    const pkg = state.packages[request.name];

    if (request.kind === 'uninstall') {
        if (!pkg?.installed) return blockedPlan(request, { code: 'notInstalled', name: request.name });
        // Uninstall is never refused for a dependent: the user is warned and may go
        // ahead. The dependents then show "needed package missing" on their cards.
        const dependents: Dependent[] = [];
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
        };
    }

    if (request.kind === 'repair') {
        if (!pkg?.installed) return blockedPlan(request, { code: 'notInstalled', name: request.name });
        return resolveDependencies(state, request, undefined);
    }

    if (!pkg) return blockedPlan(request, { code: 'unknown', name: request.name, ...(state.online ? {} : { hubDown: true }) });
    if (request.kind === 'install' && pkg.installed)
        return blockedPlan(request, { code: 'alreadyInstalled', name: request.name, version: pkg.installed.version });
    if (request.kind === 'update' && !pkg.installed) return blockedPlan(request, { code: 'notInstalled', name: request.name });

    // ── The requested version ──────────────────────────────────────────────
    if (!request.version) {
        const version = defaultTarget(state, request.kind, request.name);
        if (!version) return blockedPlan(request, noTargetReason(state, request.kind, request.name));
        return planPackageChange(state, { ...request, version });
    }
    // A version the catalog does not list (the experiment-mode custom tag) is taken
    // as asked: nothing is known about its server range or its dependencies.
    const cand = pkg.versions.find((v) => sameVersion(v.version, request.version as string)) ?? { version: request.version, minServer: '' };
    const target = { name: request.name, version: cand.version, source: cand.source };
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
    if (!obtainable(cand, state.online)) return blockedPlan(request, { code: 'offline', name: request.name, version: cand.version }, target);
    const installedVersion = pkg.installed?.version;
    if (request.kind === 'update' && installedVersion && comparePkgVersions(installedVersion, cand.version) !== -1) {
        return blockedPlan(request, { code: 'notNewer', name: request.name, version: cand.version, installed: installedVersion }, target);
    }

    return resolveDependencies(state, request, {
        target,
        change: { version: cand.version, source: cand.source, kind: request.kind, from: installedVersion, reason: 'requested', deps: cand.neoDependencies ?? {} },
    });
}

/**
 * The dependency half of a plan. `asked` is the requested package's own change (install
 * or update); a repair has none — the package stays as installed, and only what it needs
 * moves.
 */
function resolveDependencies(state: PlanState, request: PlanRequest, asked: { target: NonNullable<Plan['target']>; change: Change } | undefined): Plan {
    const target = asked?.target;
    const installedVersion = state.packages[request.name]?.installed?.version;
    // ── Dependencies ───────────────────────────────────────────────────────
    const changes = new Map<string, Change>();
    if (asked) changes.set(request.name, asked.change);
    const installedOf = (name: string) => state.packages[name]?.installed;
    const depsOf = (name: string): Record<string, string> => changes.get(name)?.deps ?? installedOf(name)?.neoDependencies ?? {};
    const versionAfter = (name: string) => changes.get(name)?.version ?? installedOf(name)?.version;
    const presentAfter = () => {
        const names = new Set<string>(changes.keys());
        for (const p of Object.values(state.packages)) if (p.installed) names.add(p.name);
        return names;
    };
    const requirementsOn = (dep: string): Requirement[] => {
        const reqs: Requirement[] = [];
        for (const name of presentAfter()) {
            if (name === dep) continue;
            const range = depsOf(name)[dep];
            if (range !== undefined) reqs.push({ by: name, range });
        }
        return reqs.sort((a, b) => a.by.localeCompare(b.by));
    };
    const reachableDeps = (): string[] => {
        // A repair walks from the package itself, which is not a change.
        const roots = asked ? [...changes.keys()] : [request.name, ...changes.keys()];
        const seen = new Set<string>(roots);
        const order: string[] = [];
        const queue = [...roots];
        while (queue.length > 0) {
            const name = queue.shift() as string;
            for (const dep of Object.keys(depsOf(name))) {
                if (!order.includes(dep)) order.push(dep);
                if (!seen.has(dep)) {
                    seen.add(dep);
                    queue.push(dep);
                }
            }
        }
        return order;
    };

    // Fixed point: choosing a dependency version can bring in new requirements.
    // Every round either changes nothing (done) or moves some dependency UP, so the
    // bound is never reached by a sane catalog; it only stops a pathological one.
    for (let round = 0; round < 64; round++) {
        let moved = false;
        const reach = reachableDeps();
        const inPlan = new Set<string>([request.name, ...changes.keys(), ...reach]);
        for (const dep of reach) {
            if (dep === request.name) continue; // fixed by the user; checked as a dependent below
            // Requirements that count: those of the packages this plan touches or relies
            // on (the request, the changes, and everything they need — an installed
            // dependency included), and those of other installed packages the dependency
            // satisfies TODAY. A package outside the plan that is already broken over it
            // does not get to refuse a plan that leaves it exactly as broken as it was.
            const before = installedOf(dep)?.version;
            const reqs = requirementsOn(dep).filter((r) => inPlan.has(r.by) || (before !== undefined && satisfiesPkgRange(before, r.range)));
            // Nothing needs it any more (a version chosen earlier this round no longer does).
            if (reqs.length === 0) continue;
            const current = versionAfter(dep);
            if (current && reqs.every((r) => satisfiesPkgRange(current, r.range))) continue;

            const depPkg = state.packages[dep];
            if (!depPkg) return blockedPlan(request, { code: 'unknown', name: dep, neededBy: reqs, ...(state.online ? {} : { hubDown: true }) }, target);
            const installed = depPkg.installed?.version;
            const serverExcluded: string[] = [];
            const invalidExcluded: string[] = [];
            const offlineExcluded: string[] = [];
            let chosen: PkgVersionInfo | undefined;
            for (const v of newestFirst(depPkg.versions)) {
                // A dependency is installed or moved up, never down: there is no
                // downgrade anywhere else in the App Store either.
                if (installed && comparePkgVersions(installed, v.version) !== -1) continue;
                if (!reqs.every((r) => satisfiesPkgRange(v.version, r.range))) continue;
                // an unreadable package.json is its own reason, not the server's
                if (v.invalid) {
                    invalidExcluded.push(v.version);
                    continue;
                }
                if (fitOf(v, state.serverVersion) !== 'ok') {
                    serverExcluded.push(v.version);
                    continue;
                }
                if (!obtainable(v, state.online)) {
                    offlineExcluded.push(v.version);
                    continue;
                }
                chosen = v;
                break;
            }
            if (!chosen)
                return blockedPlan(
                    request,
                    { code: 'conflict', name: dep, requirements: reqs, installed, serverExcluded, offlineExcluded, ...(invalidExcluded.length ? { invalidExcluded } : {}) },
                    target
                );
            const prev = changes.get(dep);
            if (!prev || !sameVersion(prev.version, chosen.version)) {
                changes.set(dep, {
                    version: chosen.version,
                    source: chosen.source,
                    kind: installed !== undefined ? 'update' : 'install',
                    from: installed,
                    reason: 'dependency',
                    deps: chosen.neoDependencies ?? {},
                });
                moved = true;
            }
        }
        if (!moved) break;
    }

    // A dependency chosen in an early round may be needed by nobody in the end (the
    // package that wanted it moved to a version that does not): drop such changes, and
    // the ones only they needed, until nothing more falls away.
    for (let pruned = true; pruned; ) {
        pruned = false;
        for (const [name, c] of [...changes]) {
            if (c.reason !== 'dependency') continue;
            const reach = new Set<string>([request.name, ...changes.keys(), ...reachableDeps()]);
            if (requirementsOn(name).some((r) => reach.has(r.by) && r.by !== name)) continue;
            changes.delete(name);
            pruned = true;
        }
    }

    // ── Reverse check: the requested version against everything that uses it ──
    // (A repair does not move the package, so nothing that uses it can break.)
    if (asked) {
        const onTarget = requirementsOn(request.name);
        const targetDependents: Dependent[] = onTarget.map((r) => ({
            name: r.by,
            version: versionAfter(r.by) ?? '',
            uses: request.name,
            range: r.range,
            ok: satisfiesPkgRange(asked.change.version, r.range),
        }));
        if (targetDependents.some((d) => !d.ok)) {
            const suggest = newestFitting(state, request.name, installedVersion, (v) => onTarget.every((r) => satisfiesPkgRange(v.version, r.range)));
            return blockedPlan(request, { code: 'breaks', name: request.name, version: asked.change.version, dependents: targetDependents, suggest }, target);
        }
    }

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
            source: c.source,
            reason: c.reason,
            neededBy: c.reason === 'dependency' ? requirementsOn(name) : [],
        };
    });

    const keeps: PlanKeep[] = [];
    for (const dep of reachableDeps()) {
        if (changes.has(dep)) continue;
        const installed = installedOf(dep);
        if (installed) keeps.push({ name: dep, version: installed.version, neededBy: requirementsOn(dep).filter((r) => changes.has(r.by)) });
    }

    // Installed packages, left as they are, that use something this plan moves.
    const dependents: Dependent[] = [];
    for (const name of changes.keys()) {
        for (const r of requirementsOn(name)) {
            if (changes.has(r.by)) continue;
            dependents.push({
                name: r.by,
                version: versionAfter(r.by) ?? '',
                uses: name,
                range: r.range,
                ok: satisfiesPkgRange(changes.get(name)?.version ?? '', r.range),
            });
        }
    }

    return { request, target, steps, keeps, dependents };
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
 * `undefined` when no version runs here (or none is newer, for an update).
 */
export function defaultTarget(state: PlanState, kind: 'install' | 'update', name: string): string | undefined {
    const pkg = state.packages[name];
    if (!pkg) return undefined;
    const above = kind === 'update' ? pkg.installed?.version : undefined;
    let fallback: string | undefined;
    for (const v of newestFirst(pkg.versions)) {
        if (above && comparePkgVersions(above, v.version) !== -1) continue;
        if (!installable(v, state)) continue;
        fallback = fallback ?? v.version;
        if (!planPackageChange(state, { kind, name, version: v.version }).blocked) return v.version;
    }
    return fallback;
}

/** Why there is no default target: nothing runs here, or nothing that runs here can be fetched. */
function noTargetReason(state: PlanState, kind: 'install' | 'update', name: string): PlanBlock {
    const pkg = state.packages[name] as PlanPackage;
    const above = kind === 'update' ? pkg.installed?.version : undefined;
    const candidates = newestFirst(pkg.versions).filter((v) => !above || comparePkgVersions(above, v.version) === -1);
    const fitting = candidates.find((v) => fitOf(v, state.serverVersion) === 'ok');
    if (fitting) return { code: 'offline', name, version: fitting.version };
    if (kind === 'update' && candidates.length === 0 && above) return { code: 'notNewer', name, version: above, installed: above };
    // every version's package.json unreadable: that is the reason, not the server
    const unreadable = candidates.find((v) => v.invalid);
    if (unreadable && candidates.every((v) => v.invalid)) return { code: 'invalid', name, version: unreadable.version, detail: unreadable.invalid as string };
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
    | { level: 'warn'; code: 'invalid'; detail: string; installed?: boolean }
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
const DEPENDENCY_BLOCKS = new Set<PlanBlock['code']>(['conflict', 'breaks', 'unknown']);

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
        versions: card.versions ?? [],
        installed: card.installed_frontend
            ? {
                  version: card.installed_version ?? '',
                  minServer: card.installed_minServer,
                  maxServer: card.installed_maxServer,
                  neoDependencies: card.installed_neoDependencies,
                  invalid: card.installed_invalid,
              }
            : undefined,
    };
}

/** The plan state for one catalog build. Stray directories are not packages and are left out. */
export function planStateFromCatalog(all: APP_INFO[], serverVersion: string, online: boolean): PlanState {
    const packages: Record<string, PlanPackage> = {};
    for (const card of all) if (card?.name && !card.stray) packages[card.name] = packageOfCard(card);
    return { serverVersion, online, packages };
}

/**
 * The state with `card` as the word on its own package. A component holds its card
 * (the detail tab keeps one across rebuilds), and the catalog atom may not have it
 * yet — before the first build lands — so the card itself always takes part.
 */
export function planStateWith(state: PlanState, card?: APP_INFO): PlanState {
    if (!card?.name || card.stray) return state;
    return { ...state, packages: { ...state.packages, [card.name]: packageOfCard(card) } };
}
