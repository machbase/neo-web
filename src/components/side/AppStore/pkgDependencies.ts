import { satisfiesPkgRange, type PkgOrigin } from '@/utils/version/utils';
import type { PlanState, Requirement } from '@/extensions/jobTypes';

export interface Change {
    version: string;
    origin: PkgOrigin;
    kind: 'install' | 'update';
    from?: string;
    reason: 'requested' | 'dependency';
    deps: Record<string, string>;
}

/** One request's tentative versions over the installed copies. The catalog stays untouched. */
export function dependencyGraph(state: PlanState, root: string, requested?: Change) {
    const changes = new Map<string, Change>();
    const installedOf = (name: string) => state.packages[name]?.installed;
    const depsOf = (name: string) => changes.get(name)?.deps ?? installedOf(name)?.neoDependencies ?? {};
    const versionAfter = (name: string) => changes.get(name)?.version ?? installedOf(name)?.version;

    // Index installed users once. Replacing or withdrawing a candidate changes only its own edges.
    const users = new Map<string, Map<string, string>>();
    function addRequirements(by: string, deps: Record<string, string>) {
        for (const [dep, range] of Object.entries(deps)) {
            if (by === dep) continue;
            let ranges = users.get(dep);
            if (!ranges) {
                ranges = new Map();
                users.set(dep, ranges);
            }
            ranges.set(by, range);
        }
    }
    for (const pkg of Object.values(state.packages)) {
        if (pkg.installed?.neoDependencies) addRequirements(pkg.name, pkg.installed.neoDependencies);
    }
    function replace(name: string, change?: Change) {
        for (const dep of Object.keys(depsOf(name))) users.get(dep)?.delete(name);
        if (change) changes.set(name, change);
        else changes.delete(name);
        addRequirements(name, depsOf(name));
    }
    if (requested) replace(root, requested);

    // Only tentative changes need saving when trying to keep an installed version.
    function checkpoint() {
        const saved = new Map(changes);
        return () => {
            for (const name of changes.keys()) replace(name);
            for (const [name, change] of saved) replace(name, change);
        };
    }

    const requirementsOn = (dep: string): Requirement[] =>
        Array.from(users.get(dep) ?? [], ([by, range]) => ({ by, range })).sort((a, b) => a.by.localeCompare(b.by));

    // Only the request is a root, including for repair. A detached candidate (even a
    // cycle) cannot keep itself alive. Deferred names are dependencies, but never
    // active requesters. Like other installed users they retain reverse protection.
    function trace(defer: (name: string) => boolean) {
        const active = new Set([root]);
        const dependencies = new Set<string>();
        let deferred: string | undefined;
        for (const name of active) {
            for (const dep of Object.keys(depsOf(name))) {
                if (dependencies.has(dep)) continue;
                dependencies.add(dep);
                if (defer(dep)) deferred ??= dep;
                else active.add(dep);
            }
        }
        for (const name of changes.keys()) if (!active.has(name)) replace(name);

        // Protect working installations outside the request, without trying to fix broken ones.
        function constraintsOn(dep: string) {
            const before = installedOf(dep)?.version;
            return requirementsOn(dep).filter(r => active.has(r.by) || (before !== undefined && satisfiesPkgRange(before, r.range)));
        }

        // Walk back from a failure only through this request. Never change an
        // unrelated installed user, a pending job, or the requested version.
        function* ancestorsOf(dep: string) {
            const seen = new Set([dep]);
            for (const name of seen) {
                for (const { by } of requirementsOn(name)) {
                    if (by === root || !active.has(by) || seen.has(by)) continue;
                    seen.add(by);
                    yield by;
                }
            }
        }
        return { active, dependencies, deferred, constraintsOn, ancestorsOf };
    }

    return { changes, installedOf, depsOf, versionAfter, requirementsOn, replace, checkpoint, trace };
}
