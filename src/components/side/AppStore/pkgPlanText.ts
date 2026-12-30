// issue #1587 — the words for an install plan: why it is blocked, what each package
// in it goes through, and what the card says about the installed state. One module,
// so the card, the version menu, the detail page and the window phrase the same
// fact the same way.

import type { TFunction } from 'i18next';
import { pkgVersionId, satisfiesPkgRange, serverFit, stripVPrefix, type ManifestReadReason, type VersionMetaError } from '@/utils/version/utils';
import type { PackageLog, StepFailure } from './pkgLifecycle/types';
import type { PkgTypeKey } from './pkgTypes';
import { unreadManifest, type BrokenDep, type Plan, type PlanBlock, type PlanState, type PkgStatus, type Requirement } from './pkgPlan';

export const ver = (v?: string) => (v ? (/^\d/.test(stripVPrefix(v)) ? `v${stripVPrefix(v)}` : v) : '');

/** The server's version as shown next to a version range. */
export const serverName = (v: string | undefined, t: TFunction) => (v ? stripVPrefix(v) : t('pkg-version.unknown.label'));

export const shortName = (name: string) => name.replace(/^neo-pkg-/, '');

export const pkgTypeNames = (types: PkgTypeKey[], t: TFunction) => types.map((type) => t(`pkg-type.${type}.label`)).join(', ');

export function stepFailureText(failure: Partial<StepFailure>, t: TFunction): string {
    const reason = failureReason(failure, t);
    return failure.gone && failure.issue ? t('pkg-command.files-removed.message', { reason }) : reason;
}

function manifestReasonText(reason: ManifestReadReason, t: TFunction): string {
    if (typeof reason === 'string') return reason;
    return reason.seconds === undefined
        ? t('pkg-command.no-answer.error')
        : t('pkg-command.timeout.error', { seconds: reason.seconds });
}

function failureReason({ issue, reason }: Partial<StepFailure>, t: TFunction): string {
    switch (issue?.kind) {
        case 'shell-not-run': return t('pkg-command.not-run.error', { command: issue.command });
        case 'exit-code': return t('pkg-command.exit-code.error', { exit: issue.exit });
        case 'copy-failed': return t('pkg-command.download.error', { source: issue.source, reason: stepFailureText(issue.detail, t) });
        case 'command-failed': return t('pkg-command.script.error', { script: issue.script, reason: stepFailureText(issue.detail, t) });
        case 'manifest-read': return t('pkg-command.manifest-read.error', { reason: manifestReasonText(issue.detail, t) });
        case 'no-version': return t('pkg-command.no-version.error', { name: issue.name });
        case 'unexpected': return t('pkg-command.unexpected.error');
        case 'missing-script': return t('pkg-command.missing-script.error', { script: issue.script });
        case 'archive-missing': return t('pkg-command.archive-missing.error', { path: issue.path });
        case 'empty-copy': return t('pkg-command.empty-copy.error', { source: issue.source, path: issue.path });
        case 'package-remains': return t('pkg-command.package-remains.error', { path: issue.path });
        case 'directory-remains': return t('pkg-command.directory-remains.error', { path: issue.path });
        case 'unsafe_directory_name': return t('stray-remove.invalid-name.error', { dir: issue.dir });
        case 'known_package_directory': return t('stray-remove.installed.error', { dir: issue.dir });
        case 'script-no-output': return t('pkg-command.script-no-output.error');
        case 'script-aborted': return t('pkg-command.script-aborted.error');
        case 'script-failed': return t('pkg-command.script-failed.error');
        case 'script-error': return t('pkg-command.script-error.error');
        case 'shell-failed': return t('pkg-command.shell-failed.error');
        case 'shell-error': return t('pkg-command.shell-error.error');
        case 'archive-scan-failed': return t('archive-warnings.scan.error');
        case 'incomplete-manifest': return t('archive-warnings.incomplete-manifest.error');
        default: return reason ?? '';
    }
}

export function pkgLogText({ log, entries }: PackageLog, t: TFunction): string {
    if (!entries) return log;
    return entries.map(entry => {
        if (typeof entry === 'string') return entry;
        if (entry.kind === 'error') return stepFailureText(entry, t);
        if (entry.kind === 'failure') return t('pkg-log.failure.message', { reason: stepFailureText(entry, t) });
        return t(`pkg-log.${entry.kind}.message`, entry);
    }).join('\n');
}

function versionErrorText(error: VersionMetaError, t: TFunction): string {
    if (typeof error === 'string') return error;
    switch (error.field) {
        case 'maxServerVersion':
            return error.value === undefined
                ? t('pkg-plan.invalid-server.error')
                : t('pkg-plan.invalid-server-value.error', { value: error.value });
        case 'neoDependencies':
            return t('pkg-plan.invalid-dependencies.error');
        case 'dependencyName':
            return t('pkg-plan.invalid-name.error', { name: error.name });
        case 'manifest':
            return error.reason === undefined
                ? t('pkg-plan.no-manifest.error')
                : t('pkg-plan.manifest-response.error', { reason: manifestReasonText(error.reason, t) });
        case 'dependencyRange':
            return t('pkg-plan.invalid-range.error', { name: error.name, range: error.range });
    }
}

export function serverRangeText(t: TFunction, min?: string, max?: string): string {
    if (min && max) return `${min} – ${max}`;
    if (min) return t('pkg-plan.minimum.label', { version: min });
    if (max) return t('pkg-plan.maximum.label', { version: max });
    return t('pkg-plan.any-server.label');
}

const list = (versions: string[]) => versions.map(ver).join(', ');

/** A package that was missing this dependency will start working, not "keep" working. */
export const dependentWhy = (d: Plan['dependents'][number], opened: PlanState, t: TFunction): string => {
    const options = { name: shortName(d.uses), range: d.range };
    if (!d.ok) return t('pkg-plan.without.label', options);
    const before = opened.packages[d.uses]?.installed?.version;
    return t(before && satisfiesPkgRange(before, d.range) ? 'pkg-plan.keeps.label' : 'pkg-plan.also-gets.label', options);
};

/** The sentence for a refusal, and the way out when there is one. */
const neededText = (reqs: Requirement[]) => reqs.map((r) => `${r.by} (${r.range})`).join(', ');
const requirementsText = (reqs: Requirement[], t: TFunction) => reqs.map((r) => t('pkg-plan.requires.label', { name: r.by, range: r.range })).join('; ');
const duplicateHint = (files: string[] | undefined, t: TFunction) =>
    files?.length ? t('pkg-plan.duplicates.hint', { files: andList(files, t) }) : undefined;

export function blockText(block: PlanBlock, serverVersion: string, t: TFunction): { text: string; hint?: string } {
    const server = serverName(serverVersion, t);
    const { name } = block;
    switch (block.code) {
        case 'waiting': {
            const looking = t('pkg-plan.looking.message', { name: block.version ? `${name} ${ver(block.version)}` : name });
            return { text: block.neededBy?.length ? `${looking} ${requirementsText(block.neededBy, t)}.` : looking };
        }
        case 'pendingJob':
            return { text: t('extension-ui.pending.label', { name }), hint: t('extension-ui.recover.label') };
        case 'unknown': {
            const hint = duplicateHint(block.duplicates, t);
            if (block.also?.length && block.neededBy) {
                const packages = [{ name, neededBy: block.neededBy }, ...block.also]
                    .map((m) => t('pkg-plan.needed-by.label', { name: m.name, users: neededText(m.neededBy) })).join('; ');
                return block.hubDown
                    ? { text: t('pkg-plan.many-offline.message', { packages }), hint: t('pkg-plan.many-offline.hint') }
                    : { text: t('pkg-plan.many-missing.message', { packages }), hint };
            }
            const pkg = block.version ? `${name} ${ver(block.version)}` : name;
            const users = block.neededBy?.length ? neededText(block.neededBy) : '';
            if (block.hubDown) return {
                text: users ? t('pkg-plan.missing-offline.message', { name: pkg, users }) : t('pkg-plan.absent-offline.message', { name: pkg }),
                hint: hint ?? t('pkg-plan.reconnect.hint'),
            };
            return { text: users ? t('pkg-plan.missing-catalog.message', { name, users }) : t('pkg-plan.absent-catalog.message', { name: pkg }), hint };
        }
        case 'unread':
            return { text: t('pkg-plan.unread.message', { name }), hint: t('pkg-plan.unread.hint') };
        case 'notInstalled':
            return { text: t('pkg-plan.not-installed.message', { name }) };
        case 'alreadyInstalled':
            return { text: t('pkg-plan.already-installed.message', { name, version: ver(block.version) }) };
        case 'invalid':
            return { text: t('pkg-plan.invalid.message', { name, version: ver(block.version), detail: versionErrorText(block.detail, t) }) };
        case 'server':
            return {
                text: t(block.fit === 'below' ? 'pkg-plan.server-old.message' : 'pkg-plan.server-new.message', {
                    name, version: ver(block.version), limit: block.fit === 'below' ? block.minServer : block.maxServer, server,
                }),
                hint: block.suggest ? t('pkg-plan.newest.hint', { version: ver(block.suggest) }) : undefined,
            };
        case 'noServerFit':
            return { text: t('pkg-plan.unsupported.message', { name, server }) };
        case 'offline':
            return {
                text: t('pkg-plan.offline.message', { name, version: ver(block.version) }),
                hint: t('pkg-plan.reconnect.hint'),
            };
        case 'notNewer':
            if (pkgVersionId(block.version) === pkgVersionId(block.installed)) return { text: t('pkg-plan.already-installed.message', { name, version: ver(block.version) }) };
            return { text: t('pkg-plan.not-newer.message', { version: ver(block.version), installed: ver(block.installed) }) };
        case 'conflict': {
            const needs = requirementsText(block.requirements, t);
            const hints: string[] = [];
            if (block.serverExcluded.length) hints.push(t('pkg-plan.excluded-server.hint', { versions: list(block.serverExcluded) }));
            if (block.invalidExcluded?.length) hints.push(t('pkg-plan.excluded-invalid.hint', { versions: list(block.invalidExcluded), count: block.invalidExcluded.length }));
            if (block.offlineExcluded.length) hints.push(t('pkg-plan.excluded-offline.hint', { versions: list(block.offlineExcluded) }));
            const duplicate = duplicateHint(block.duplicates, t);
            if (duplicate) hints.push(duplicate.slice(0, -1));
            else if (block.hubDown && !block.offlineExcluded.length) hints.push(t('pkg-plan.hub-unavailable.hint'));
            return {
                text: block.requirements.length === 1
                    ? t(block.hubDown ? 'pkg-plan.none-local.message' : 'pkg-plan.none-listed.message', { name, needs })
                    : t('pkg-plan.conflict.message', { name, needs }),
                hint: hints.length ? `${hints.join('; ')}.` : undefined,
            };
        }
        case 'breaks': {
            const broken = block.dependents.filter((d) => !d.ok);
            const users = broken.map((d) => t('pkg-plan.user-version.label', { name: d.name, version: ver(d.version), range: d.range })).join(', ');
            const first = broken[0]?.name ?? name;
            return {
                text: t('pkg-plan.breaks.message', { version: ver(block.version), users }),
                hint: block.suggest
                    ? t('pkg-plan.update-or-pick.hint', { name: first, version: ver(block.suggest) })
                    : t('pkg-plan.update-first.hint', { name: first }),
            };
        }
    }
}

export type CheckMark = 'ok' | 'bad' | 'add' | 'up' | 'off';
export interface CheckLine {
    mark: CheckMark;
    text: string;
    /** Which part of the check it is — the detail page puts the server and the dependencies on the left, the packages that use it on the right. */
    group?: 'server' | 'deps' | 'users';
}

/** Both the version picker and installed package details use the same compatibility check. */
function serverChecks(pkg: { minServer?: string; maxServer?: string; invalid?: VersionMetaError }, version: string, t: TFunction, unread = false): CheckLine[] {
    const { minServer, maxServer, invalid } = pkg;
    const out: CheckLine[] = [];
    if (invalid) out.push({ mark: 'bad', text: versionErrorText(invalid, t), group: 'server' });
    const fit = serverFit(minServer, maxServer, version);
    const range = serverRangeText(t, minServer, maxServer);
    if (fit === 'ok' && !unread) {
        const text = minServer || maxServer ? t('pkg-plan.server.label', { range }) : t('pkg-plan.any-version.label');
        out.push({ mark: 'ok', text, group: 'server' });
    } else if (fit === 'below' || fit === 'above') {
        out.push({ mark: 'bad', text: t('pkg-plan.server-mismatch.label', { range, server: serverName(version, t) }), group: 'server' });
    }
    return out;
}

export function planChecks(plan: Plan, state: PlanState, t: TFunction): CheckLine[] {
    const name = plan.request.name;
    const pkg = state.packages[name];
    const version = plan.target?.version;
    const cand = version ? pkg?.versions.find((v) => v.version === version) : undefined;
    const out: CheckLine[] = [];
    const block = plan.blocked;

    if (plan.request.kind === 'uninstall') {
        for (const d of plan.dependents) out.push({ mark: 'bad', text: t('pkg-plan.needs-it.label', { name: d.name, version: ver(d.version), range: d.range }), group: 'users' });
        if (plan.dependents.length === 0) out.push({ mark: 'ok', text: t('pkg-plan.independent.label'), group: 'users' });
        return out;
    }

    if (cand) out.push(...serverChecks(cand, state.serverVersion, t));
    else if (version) out.push({ mark: 'off', text: t('pkg-version.unknown-checks.message'), group: 'server' });
    if (block?.code === 'offline') out.push({ mark: 'bad', text: t('pkg-plan.offline.label'), group: 'server' });

    const deps = Object.entries(cand?.neoDependencies ?? {});
    const early = block && (block.code === 'invalid' || block.code === 'server' || block.code === 'offline');
    if (block?.code === 'notNewer') {
        // the installed version itself (or an older one): its dependencies are not the question
    } else if (deps.length > 0 && early) {
        out.push({ mark: 'off', text: t('pkg-plan.check-later.label'), group: 'deps' });
    } else {
        for (const [dep, range] of deps) {
            const step = plan.steps.find((s) => s.name === dep);
            const keep = plan.keeps.find((k) => k.name === dep);
            if (block?.code === 'conflict' && block.name === dep)
                out.push({ mark: 'bad', text: t('pkg-plan.no-fit.label', { name: dep, range }), group: 'deps' });
            else if (block?.code === 'unknown' && block.name === dep)
                out.push({ mark: 'bad', text: t(block.hubDown ? 'pkg-plan.absent-offline.label' : 'pkg-plan.absent-catalog.label', { name: dep, range }), group: 'deps' });
            else if (block?.code === 'waiting' && block.name === dep)
                out.push({ mark: 'off', text: t('pkg-plan.looking.label', { name: dep, range }), group: 'deps' });
            else if (step?.kind === 'install') out.push({ mark: 'add', text: t('pkg-plan.install-dep.label', { name: dep, version: ver(step.to), range }), group: 'deps' });
            else if (step?.kind === 'update') out.push({ mark: 'up', text: t('pkg-plan.update-dep.label', { name: dep, from: ver(step.from), version: ver(step.to), range }), group: 'deps' });
            else if (keep) out.push({ mark: 'ok', text: t('pkg-plan.installed-dep.label', { name: dep, version: ver(keep.version), range }), group: 'deps' });
            else out.push({ mark: 'off', text: `${dep} ${range}`, group: 'deps' });
        }
    }

    const dependents = block?.code === 'breaks' ? block.dependents : plan.dependents.filter((d) => d.uses === name);
    for (const d of dependents) out.push({ mark: d.ok ? 'ok' : 'bad', text: t('pkg-plan.used-by.label', { name: d.name, version: ver(d.version), range: d.range }), group: 'users' });
    return out;
}

/**
 * The checks of what is installed NOW — for the detail page of an installed package:
 * its own server range and each package its package.json needs (left), and the
 * installed packages that use it (right). Read from the installed copies, like the
 * card's status, so a package installed from the command line reads the same.
 */
export function installedChecks(state: PlanState, name: string, t: TFunction): CheckLine[] {
    const installed = state.packages[name]?.installed;
    if (!installed) return [];
    const out = serverChecks(installed, state.serverVersion, t, unreadManifest(installed.invalid) || (!installed.version && !!installed.invalid));

    const deps = Object.entries(installed.neoDependencies ?? {});
    if (deps.length === 0 && !installed.invalid) out.push({ mark: 'ok', text: t('pkg-version.no-deps.label'), group: 'deps' });
    for (const [dep, need] of deps) {
        const have = state.packages[dep]?.installed?.version;
        if (have === '') out.push({ mark: 'off', text: t('pkg-plan.unread-dep.label', { name: dep, range: need }), group: 'deps' });
        else if (!have) out.push({ mark: 'bad', text: t('pkg-plan.absent-dep.label', { name: dep, range: need }), group: 'deps' });
        else if (satisfiesPkgRange(have, need)) out.push({ mark: 'ok', text: t('pkg-plan.installed-dep.label', { name: dep, version: ver(have), range: need }), group: 'deps' });
        else out.push({ mark: 'bad', text: t('pkg-plan.wrong-dep.label', { name: dep, version: ver(have), range: need }), group: 'deps' });
    }

    const users = Object.values(state.packages).filter((p) => p.name !== name && p.installed?.neoDependencies?.[name] !== undefined);
    if (users.length === 0) out.push({ mark: 'ok', text: t('pkg-plan.unused.label'), group: 'users' });
    for (const p of users) {
        const need = p.installed?.neoDependencies?.[name] ?? '';
        out.push({ mark: satisfiesPkgRange(installed.version, need) ? 'ok' : 'bad', text: t('pkg-plan.user-version.label', { name: p.name, version: ver(p.installed?.version), range: need }), group: 'users' });
    }
    return out;
}

/** The one line under the menu's button. */
export function planHint(plan: Plan, serverVersion: string, t: TFunction): string {
    if (plan.blocked) {
        const reason = blockText(plan.blocked, serverVersion, t);
        return reason.hint ?? reason.text;
    }
    const count = plan.steps.filter((s) => s.name !== plan.request.name).length;
    if (!count && plan.unlisted) return t('pkg-plan.unlisted.hint');
    return count ? t('pkg-plan.other-changes.hint', { count }) : t('pkg-plan.single.message');
}

// Rechecking a plan only needs the number of changes. Defer formatting until
// the dialog renders so the language never affects whether confirmation is required.
export function planChanges(seen: Plan, now: Plan): ((t: TFunction) => string)[] {
    const out: ((t: TFunction) => string)[] = [];
    const wasTarget = seen.target?.version;
    const target = now.target?.version;
    const changedVersion = (name: string, before?: string, after?: string) =>
        out.push(t => t('pkg-change.version.message', { name, before: ver(before), after: ver(after) }));
    if (wasTarget && target && wasTarget !== target) changedVersion(now.request.name, wasTarget, target);
    if (seen.steps.length === 0) return out;

    for (const step of now.steps) {
        const { name, from, to } = step;
        if (name === now.target?.name && wasTarget !== target) continue;
        const was = seen.steps.find((s) => s.name === name);
        if (!was) out.push(t => to ? t('pkg-change.also-version.message', { name, version: ver(to) }) : t('pkg-change.also.message', { name }));
        else if (was.from !== from) {
            if (from === undefined) out.push(t => t('pkg-change.removed.message', { name }));
            else out.push(t => from ? t('pkg-change.installed-version.message', { name, version: ver(from) }) : t('pkg-change.installed.message', { name }));
        } else if (was.to !== to) changedVersion(name, was.to, to);
        else if (was.origin?.from !== step.origin?.from) out.push(t => t(step.origin?.from === 'local' ? 'pkg-change.local.message' : 'pkg-change.github.message', { name }));
    }
    for (const was of seen.steps) if (!now.steps.some((s) => s.name === was.name)) out.push(t => t('pkg-change.unchanged.message', { name: was.name }));
    if (now.unlisted && !seen.unlisted) out.push(t => t('pkg-change.unlisted.message', { name: now.request.name, version: ver(target) }));
    for (const d of now.dependents) if (!d.ok && !seen.dependents.some((x) => !x.ok && x.name === d.name)) out.push(t => t('pkg-change.needs.message', { name: d.name, dep: shortName(d.uses) }));
    for (const name of now.unread ?? []) if (!seen.unread?.includes(name)) out.push(t => t('pkg-change.unread.message', { name }));
    return out;
}

export const andList = (items: string[], t: TFunction) =>
    items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} ${t('pkg-plan.and.label')} ${items[items.length - 1]}`;

/** Keep missing packages together, followed by each incompatible installed version. */
export function brokenSentence(broken: BrokenDep[], t: TFunction): string {
    const missing = broken.filter((b) => !b.installed);
    const parts: string[] = [];
    if (missing.length) {
        const names = andList(missing.map((m) => `${m.dep} ${m.range}`), t);
        parts.push(t('pkg-plan.missing-deps.message', { names, count: missing.length }));
    }
    for (const { dep, range, installed } of broken) {
        if (installed) parts.push(t(parts.length ? 'pkg-plan.also-needs.message' : 'pkg-plan.needs.message', { name: dep, range, version: ver(installed) }));
    }
    return parts.join(' ');
}

const whyNoRepair = (blocked: PlanBlock, serverVersion: string, t: TFunction): string => {
    if (blocked.code === 'waiting') return t('pkg-plan.looking.message', { name: blocked.name });
    if (blocked.code === 'unknown') {
        return t(blocked.hubDown ? 'pkg-plan.repair-offline.message' : 'pkg-plan.repair-unlisted.message', { name: blocked.name });
    }
    const reason = blockText(blocked, serverVersion, t);
    return t('pkg-plan.repair-blocked.message', { reason: [reason.text, reason.hint].filter(Boolean).join(' ') });
};

/** The card's short status, tooltip and repair button. */
export function statusText(status: PkgStatus, serverVersion: string, t: TFunction): { text: string; title: string; fix?: string } {
    const server = serverName(serverVersion, t);
    switch (status.level) {
        case 'ok':
            return { text: '', title: '' };
        case 'info': {
            const installs = andList(status.changes.filter((c) => c.kind === 'install').map((c) => c.name), t);
            const updates = andList(status.changes.filter((c) => c.kind === 'update').map((c) => c.name), t);
            const name = status.changes[0].name + (status.changes.length > 1 ? ` +${status.changes.length - 1}` : '');
            if (installs && updates) return { text: t('pkg-plan.also-changes.label', { name }), title: t('pkg-plan.also-changes.title', { installs, updates }) };
            if (installs) return { text: t('pkg-plan.also-installs.label', { name }), title: t('pkg-plan.also-installs.title', { installs }) };
            return { text: t('pkg-plan.also-updates.label', { name }), title: t('pkg-plan.also-updates.title', { updates }) };
        }
        case 'mute': {
            const version = ver(status.version);
            if (status.code === 'updateBlocked') {
                const reason = blockText(status.block, serverVersion, t);
                const broken = status.block.code === 'breaks' ? status.block.dependents.find((d) => !d.ok) : undefined;
                return {
                    text: broken ? t('pkg-plan.breaks-version.label', { version, name: shortName(broken.name) }) : t('pkg-plan.cannot-version.label', { version }),
                    title: [reason.text, reason.hint].filter(Boolean).join(' '),
                };
            }
            const range = serverRangeText(t, status.minServer, status.maxServer);
            return {
                text: t('pkg-plan.newer-server.label', { version, range }),
                title: t('pkg-plan.newer-server.title', { version, range, server }),
            };
        }
        case 'warn':
            if (status.code === 'cannotInstall') {
                const b = status.block;
                const reason = blockText(b, serverVersion, t);
                const name = shortName(b.name);
                const text = b.code === 'unknown'
                    ? t(b.hubDown ? 'pkg-plan.needs-offline.label' : 'pkg-plan.needs-unlisted.label', { name })
                    : b.code === 'conflict'
                      ? b.requirements.length === 1 ? t('pkg-plan.needs-short.label', { name: `${name} ${b.requirements[0].range}` }) : t('pkg-plan.conflict.label', { name })
                      : b.code === 'breaks'
                        ? t('pkg-plan.breaks.label', { name: shortName(b.dependents.find((d) => !d.ok)?.name ?? b.name) })
                        : t('pkg-plan.cannot-install.label');
                return { text, title: [reason.text, reason.hint].filter(Boolean).join(' ') };
            }
            if (status.code === 'noServerFit') {
                return {
                    text: t('pkg-plan.needs-server.label', { range: serverRangeText(t, status.minServer, status.maxServer) }),
                    title: t('pkg-plan.needs-server.title', { server }),
                };
            }
            if (status.code === 'invalid') return {
                text: t('pkg-plan.invalid.label'),
                title: t(status.installed ? 'pkg-plan.invalid-installed.title' : 'pkg-plan.invalid.title', { detail: versionErrorText(status.detail, t) }),
            };
            if (status.fit === 'below') return {
                text: t('pkg-plan.needs-server.label', { range: serverRangeText(t, status.minServer) }),
                title: t('pkg-plan.server-old.title', { limit: status.minServer, server }),
            };
            return {
                text: t('pkg-plan.server-new.label', { server }),
                title: [
                    t('pkg-plan.server-new.title', { limit: status.maxServer, server }),
                    status.fix && 'version' in status.fix ? t('pkg-plan.server-fit.message', { version: ver(status.fix.version) }) : '',
                ].filter(Boolean).join(' '),
            };
        case 'err': {
            const { dep, range, others = [], blocked } = status;
            const installed = status.code === 'depRange' ? status.installed : undefined;
            const title = brokenSentence([{ dep, range, installed }, ...others], t);
            const name = status.code === 'depRange' ? `${shortName(dep)} ${range}` : shortName(dep);
            return {
                text: t('pkg-plan.needs-short.label', { name }) + (others.length ? ` +${others.length}` : ''),
                title: blocked ? `${title} ${whyNoRepair(blocked, serverVersion, t)}` : title,
                fix: status.fix ? t('pkg-plan.repair.label') : undefined,
            };
        }
    }
}
