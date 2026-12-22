// issue #1587 — the words for an install plan: why it is blocked, what each package
// in it goes through, and what the card says about the installed state. One module,
// so the card, the version menu, the detail page and the window phrase the same
// fact the same way.

import { pkgVersionId, satisfiesPkgRange, serverFit, stripVPrefix } from '@/utils/version/utils';
import type { BrokenDep, Plan, PlanBlock, PlanState, PkgStatus, Requirement } from './pkgPlan';

/** `v1.0.0` — and a branch or any other tag as it is (`main`). */
export const ver = (v?: string) => (v ? (/^\d/.test(stripVPrefix(v)) ? `v${stripVPrefix(v)}` : v) : '');

/** The server's version in a sentence: without the `v` it reports, like the ranges beside it (`up to 8.6.x — this server is 8.7.3`). */
export const serverName = (v?: string) => (v ? stripVPrefix(v) : 'unknown');

/** A package name as the card shows it in tight places: `neo-pkg-media` → `media`. */
export const shortName = (name: string) => name.replace(/^neo-pkg-/, '');

/** What a block is about: the package, or one version of it. */
const nameAt = (block: { name: string; version?: string }) => (block.version ? `${block.name} ${ver(block.version)}` : block.name);

/** `8.7.0 – 8.9.x`, `8.7.0 or later`, `up to 8.9.x`, `any server`. */
export function serverRangeText(minServer?: string, maxServer?: string): string {
    if (minServer && maxServer) return `${minServer} – ${maxServer}`;
    if (minServer) return `${minServer} or later`;
    if (maxServer) return `up to ${maxServer}`;
    return 'any server';
}

/** The server line of a check: "Server 8.7.0 – 8.9.x", or that no range is declared. */
const serverLine = (minServer?: string, maxServer?: string) => (minServer || maxServer ? `Server ${serverRangeText(minServer, maxServer)}` : 'Any server version');

const list = (names: string[]) => names.map(ver).join(', ');

/**
 * What happens to an installed package that uses something the plan changes. "Keeps
 * working" only when it worked before: one that was missing the package (or had it out
 * of range) is getting it now — saying it "keeps" working would be false.
 */
export const dependentWhy = (d: Plan['dependents'][number], opened: PlanState): string => {
    const dep = shortName(d.uses);
    if (!d.ok) return `Won't run without ${dep} (needs ${d.range})`;
    const before = opened.packages[d.uses]?.installed?.version;
    return before && satisfiesPkgRange(before, d.range) ? `Keeps working (needs ${dep} ${d.range})` : `Also gets ${dep} (needs ${d.range})`;
};

const neededText = (reqs: Requirement[]) => reqs.map((r) => `${r.by} (${r.range})`).join(', ');

/** Where an archive goes, and that the list is not read again by itself. */
const PUT_ARCHIVE = 'put its archive in /public and press Refresh';

/** Nothing else to do about it first: two archives of one version hide it. */
const duplicateHint = (files?: string[]) => (files?.length ? `${andList(files)} hold the same version of it, so none of them can be used. Remove all but one and press Refresh.` : undefined);

/** The sentence for a refusal, and the way out when there is one. */
export function blockText(block: PlanBlock, serverVersion: string): { text: string; hint?: string } {
    const server = serverName(serverVersion);
    switch (block.code) {
        case 'waiting':
            return { text: `Looking for ${nameAt(block)} on the hub…${block.neededBy?.length ? ` ${block.neededBy.map((r) => `${r.by} needs ${r.range}`).join('; ')}.` : ''}` };
        case 'unknown':
            if (block.also?.length && block.neededBy) {
                const all = [{ name: block.name, neededBy: block.neededBy }, ...block.also].map((m) => `${m.name}, needed by ${neededText(m.neededBy)}`);
                return block.hubDown
                    ? { text: `These packages are not on this server, and the hub is unreachable: ${all.join('; ')}.`, hint: 'Try again online, or put their archives in /public and press Refresh.' }
                    : { text: `No catalog lists these packages: ${all.join('; ')}.`, hint: duplicateHint(block.duplicates) };
            }
            if (block.hubDown) {
                const who = block.neededBy?.length ? ` is needed by ${neededText(block.neededBy)}, but it` : '';
                return { text: `${nameAt(block)}${who} is not on this server, and the hub is unreachable.`, hint: duplicateHint(block.duplicates) ?? `Try again online, or ${PUT_ARCHIVE}.` };
            }
            return block.neededBy?.length
                ? { text: `${block.name} is needed by ${neededText(block.neededBy)}, but no catalog lists it.`, hint: duplicateHint(block.duplicates) }
                : { text: `${nameAt(block)} is not in the catalog.`, hint: duplicateHint(block.duplicates) };
        case 'unread':
            return { text: `The installed ${block.name} has no package.json that can be read, so its version is not known.`, hint: 'Press Refresh to read it again, or uninstall it and install it anew.' };
        case 'notInstalled':
            return { text: `${block.name} is not installed.` };
        case 'alreadyInstalled':
            return { text: `${block.name} ${ver(block.version)} is already installed.` };
        case 'invalid':
            return { text: `${block.name} ${ver(block.version)} cannot be installed: ${block.detail}.` };
        case 'server':
            return {
                text:
                    block.fit === 'below'
                        ? `${block.name} ${ver(block.version)} needs server ${block.minServer} or later — this server is ${server}.`
                        : `${block.name} ${ver(block.version)} supports servers up to ${block.maxServer} — this server is ${server}.`,
                hint: block.suggest ? `Newest for this server: ${ver(block.suggest)}` : undefined,
            };
        case 'noServerFit':
            return { text: `No version of ${block.name} runs on server ${server}.` };
        case 'offline':
            return {
                text: `${block.name} ${ver(block.version)} is only on the hub, which is unreachable.`,
                hint: `Try again online, or ${PUT_ARCHIVE}.`,
            };
        case 'notNewer':
            if (pkgVersionId(block.version) === pkgVersionId(block.installed)) return { text: `${block.name} ${ver(block.version)} is already installed.` };
            return { text: `${ver(block.version)} is not newer than the installed ${ver(block.installed)}.` };
        case 'conflict': {
            const needs = block.requirements.map((r) => `${r.by} needs ${r.range}`).join('; ');
            const hints: string[] = [];
            if (block.serverExcluded.length > 0) hints.push(`${list(block.serverExcluded)} would fit, but not this server`);
            if (block.invalidExcluded?.length) hints.push(`${list(block.invalidExcluded)} would fit, but ${block.invalidExcluded.length > 1 ? 'their' : 'its'} package.json cannot be read`);
            if (block.offlineExcluded.length > 0) hints.push(`${list(block.offlineExcluded)} would fit, but only the hub has it`);
            const dup = duplicateHint(block.duplicates);
            if (dup) hints.push(dup.slice(0, -1));
            // (offline, a version that fits may simply not be on this server)
            else if (block.hubDown && !block.offlineExcluded.length) hints.push(`the hub is unreachable — try again online, or put an archive of a version that fits in /public and press Refresh`);
            const hint = hints.join('; ');
            return {
                text:
                    block.requirements.length === 1
                        ? `${needs} of ${block.name}, and no version ${block.hubDown ? 'on this server' : 'in the catalog'} fits.`
                        : `No version of ${block.name} satisfies every package that needs it: ${needs}.`,
                hint: hint ? `${hint[0].toUpperCase()}${hint.slice(1)}.` : undefined,
            };
        }
        case 'breaks': {
            const broken = block.dependents.filter((d) => !d.ok);
            const first = broken[0];
            return {
                text: `${ver(block.version)} would break ${broken.map((d) => `${d.name} ${ver(d.version)} (needs ${d.range})`).join(', ')}.`,
                hint: block.suggest ? `Update ${first?.name ?? 'it'} first, or pick ${ver(block.suggest)}.` : `Update ${first?.name ?? 'it'} first.`,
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

/**
 * The checks of one version, for the version menu and the detail page: its server
 * range, each package it needs, and the installed packages that use it.
 */
export function planChecks(plan: Plan, state: PlanState): CheckLine[] {
    const name = plan.request.name;
    const pkg = state.packages[name];
    const version = plan.target?.version;
    const cand = version ? pkg?.versions.find((v) => v.version === version) : undefined;
    const out: CheckLine[] = [];
    const block = plan.blocked;

    if (plan.request.kind === 'uninstall') {
        for (const d of plan.dependents) out.push({ mark: 'bad', text: `${d.name} ${ver(d.version)} needs it (${d.range})`, group: 'users' });
        if (plan.dependents.length === 0) out.push({ mark: 'ok', text: 'No installed package needs it', group: 'users' });
        return out;
    }

    if (cand) {
        if (cand.invalid) out.push({ mark: 'bad', text: cand.invalid, group: 'server' });
        const fit = serverFit(cand.minServer, cand.maxServer, state.serverVersion);
        const range = serverRangeText(cand.minServer, cand.maxServer);
        if (fit === 'ok') out.push({ mark: 'ok', text: serverLine(cand.minServer, cand.maxServer), group: 'server' });
        else if (fit !== 'invalid') out.push({ mark: 'bad', text: `Server ${range} — this server is ${serverName(state.serverVersion)}`, group: 'server' });
    } else if (version) {
        out.push({ mark: 'off', text: 'Not in the catalog — server range and dependencies unknown', group: 'server' });
    }
    if (block?.code === 'offline') out.push({ mark: 'bad', text: 'Only on the hub, which is unreachable', group: 'server' });

    const deps = Object.entries(cand?.neoDependencies ?? {});
    const early = block && (block.code === 'invalid' || block.code === 'server' || block.code === 'offline');
    if (block?.code === 'notNewer') {
        // the installed version itself (or an older one): its dependencies are not the question
    } else if (deps.length > 0 && early) {
        out.push({ mark: 'off', text: 'Dependencies are checked once this version can be installed', group: 'deps' });
    } else {
        for (const [dep, range] of deps) {
            const step = plan.steps.find((s) => s.name === dep);
            const keep = plan.keeps.find((k) => k.name === dep);
            if (block?.code === 'conflict' && block.name === dep)
                out.push({ mark: 'bad', text: `${dep} ${range} — no version fits every package that needs it`, group: 'deps' });
            else if (block?.code === 'unknown' && block.name === dep)
                out.push({ mark: 'bad', text: `${dep} ${range} — ${block.hubDown ? 'not on this server (hub unreachable)' : 'not in the catalog'}`, group: 'deps' });
            else if (block?.code === 'waiting' && block.name === dep) out.push({ mark: 'off', text: `${dep} ${range} — looking on the hub…`, group: 'deps' });
            else if (step?.kind === 'install') out.push({ mark: 'add', text: `Installs ${dep} ${ver(step.to)} (needs ${range})`, group: 'deps' });
            else if (step?.kind === 'update') out.push({ mark: 'up', text: `Updates ${dep} ${ver(step.from)} → ${ver(step.to)} (needs ${range})`, group: 'deps' });
            else if (keep) out.push({ mark: 'ok', text: `${dep} ${ver(keep.version)} installed (needs ${range})`, group: 'deps' });
            else out.push({ mark: 'off', text: `${dep} ${range}`, group: 'deps' });
        }
    }

    const dependents = block?.code === 'breaks' ? block.dependents : plan.dependents.filter((d) => d.uses === name);
    for (const d of dependents) out.push({ mark: d.ok ? 'ok' : 'bad', text: `Used by ${d.name} ${ver(d.version)} (needs ${d.range})`, group: 'users' });
    return out;
}

/**
 * The checks of what is installed NOW — for the detail page of an installed package:
 * its own server range and each package its package.json needs (left), and the
 * installed packages that use it (right). Read from the installed copies, like the
 * card's status, so a package installed from the command line reads the same.
 */
export function installedChecks(state: PlanState, name: string): CheckLine[] {
    const installed = state.packages[name]?.installed;
    if (!installed) return [];
    const out: CheckLine[] = [];
    const server = serverName(state.serverVersion);
    if (installed.invalid) out.push({ mark: 'bad', text: installed.invalid, group: 'server' });
    const fit = serverFit(installed.minServer, installed.maxServer, state.serverVersion);
    const range = serverRangeText(installed.minServer, installed.maxServer);
    if (fit === 'ok' && (installed.version || !installed.invalid)) out.push({ mark: 'ok', text: serverLine(installed.minServer, installed.maxServer), group: 'server' });
    else if (fit === 'below' || fit === 'above') out.push({ mark: 'bad', text: `Server ${range} — this server is ${server}`, group: 'server' });

    const deps = Object.entries(installed.neoDependencies ?? {});
    if (deps.length === 0 && !installed.invalid) out.push({ mark: 'ok', text: 'No dependencies', group: 'deps' });
    for (const [dep, need] of deps) {
        const have = state.packages[dep]?.installed?.version;
        if (have === '') out.push({ mark: 'off', text: `${dep} ${need} — installed, but its version cannot be read`, group: 'deps' });
        else if (!have) out.push({ mark: 'bad', text: `${dep} ${need} — not installed`, group: 'deps' });
        else if (satisfiesPkgRange(have, need)) out.push({ mark: 'ok', text: `${dep} ${ver(have)} installed (needs ${need})`, group: 'deps' });
        else out.push({ mark: 'bad', text: `${dep} ${ver(have)} installed — needs ${need}`, group: 'deps' });
    }

    const users = Object.values(state.packages).filter((p) => p.name !== name && p.installed?.neoDependencies?.[name] !== undefined);
    if (users.length === 0) out.push({ mark: 'ok', text: 'No installed package uses it', group: 'users' });
    for (const p of users) {
        const need = p.installed?.neoDependencies?.[name] ?? '';
        out.push({ mark: satisfiesPkgRange(installed.version, need) ? 'ok' : 'bad', text: `${p.name} ${ver(p.installed?.version)} (needs ${need})`, group: 'users' });
    }
    return out;
}

/** The one line under the menu's button. */
export function planHint(plan: Plan, serverVersion: string): string {
    if (plan.blocked) {
        const t = blockText(plan.blocked, serverVersion);
        return t.hint ?? t.text;
    }
    const others = plan.steps.filter((s) => s.name !== plan.request.name).length;
    if (others === 0) return plan.unlisted ? 'Not in the catalog: what it needs is not known.' : 'Only this package changes.';
    return `${others} other package${others > 1 ? 's also change' : ' also changes'} — listed in the next step.`;
}

/** " +1" after the first broken dependency on a card, when more are broken. */
const moreOf = (others?: BrokenDep[]) => (others?.length ? ` +${others.length}` : '');

/** "a and b", "a, b and c". */
export const andList = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

/**
 * What pressing the button would do now that `seen` did not say — one clause each, none when
 * it is still the same thing. A plan that could not be run yet (`seen` has no steps) only
 * promised its version.
 */
export function planChanges(seen: Plan, now: Plan): string[] {
    const out: string[] = [];
    const wasTarget = seen.target?.version;
    const target = now.target?.version;
    if (wasTarget && target && wasTarget !== target) out.push(`${now.request.name} is now ${ver(target)}, not ${ver(wasTarget)}`);
    if (seen.steps.length === 0) return out;

    for (const step of now.steps) {
        if (step.name === now.target?.name && wasTarget !== target) continue;
        const was = seen.steps.find((s) => s.name === step.name);
        if (!was) out.push(`${step.name} also changes${step.to ? ` to ${ver(step.to)}` : ''}`);
        else if (was.from !== step.from) out.push(step.from === undefined ? `${step.name} is not installed any more` : `${step.name} is installed${step.from ? ` at ${ver(step.from)}` : ''} now`);
        else if (was.to !== step.to) out.push(`${step.name} is now ${ver(step.to)}, not ${ver(was.to)}`);
        else if (was.origin?.from !== step.origin?.from) out.push(`${step.name} now comes from ${step.origin?.from === 'local' ? 'an archive on this server' : 'GitHub'}`);
    }
    for (const was of seen.steps) if (!now.steps.some((s) => s.name === was.name)) out.push(`${was.name} no longer changes`);
    if (now.unlisted && !seen.unlisted) out.push(`${now.request.name} ${ver(target)} is not in the catalog any more`);
    for (const d of now.dependents) if (!d.ok && !seen.dependents.some((x) => !x.ok && x.name === d.name)) out.push(`${d.name} needs ${shortName(d.uses)}`);
    for (const name of now.unread ?? []) if (!seen.unread?.includes(name)) out.push(`the package.json of ${name} cannot be read`);
    return out;
}

/**
 * Every broken dependency: the missing ones in one sentence ("Needs A ^1 and B ^2,
 * which are not installed."), then one per dependency out of range ("Also needs C ^1.3.0
 * — v1.1.0 is installed.").
 */
export function brokenSentence(broken: BrokenDep[]): string {
    const missing = broken.filter((b) => !b.installed);
    const parts: string[] = [];
    if (missing.length) parts.push(`${andList(missing.map((m) => `${m.dep} ${m.range}`))}, which ${missing.length > 1 ? 'are' : 'is'} not installed`);
    for (const o of broken) if (o.installed) parts.push(`${o.dep} ${o.range} — ${ver(o.installed)} is installed`);
    return parts.map((p, i) => `${i === 0 ? 'Needs' : 'Also needs'} ${p}.`).join(' ');
}

/** The sentence after a broken package's reason when no Repair is offered: why it cannot be repaired here. */
const whyNoRepair = (blocked: PlanBlock | undefined, serverVersion: string): string => {
    if (!blocked) return '';
    if (blocked.code === 'waiting') return ` Looking for ${blocked.name} on the hub…`;
    if (blocked.code === 'unknown' && blocked.hubDown)
        return ` ${blocked.name} is not on this server and the hub is unreachable, so it can't be repaired here. Try again online, or ${PUT_ARCHIVE}.`;
    if (blocked.code === 'unknown') return ` No catalog lists ${blocked.name}, so it can't be repaired here.`;
    const t = blockText(blocked, serverVersion);
    return ` It can't be repaired here: ${t.text}${t.hint ? ` ${t.hint}` : ''}`;
};

/**
 * What the card says instead of its description, the full sentence for its tooltip, and
 * the label of its fix — "Repair", the title of the window it opens: the button repairs
 * THIS package (what it installs or updates is listed in that window).
 */
export function statusText(status: PkgStatus, serverVersion: string): { text: string; title: string; fix?: string } {
    const server = serverName(serverVersion);
    switch (status.level) {
        case 'ok':
            return { text: '', title: '' };
        case 'info': {
            const verb = status.changes.every((c) => c.kind === 'install')
                ? 'installs'
                : status.changes.every((c) => c.kind === 'update')
                  ? 'updates'
                  : 'changes';
            const names = status.changes.map((c) => c.name);
            const installs = status.changes.filter((c) => c.kind === 'install').map((c) => c.name);
            const updates = status.changes.filter((c) => c.kind === 'update').map((c) => c.name);
            const what = [installs.length ? `installs ${andList(installs)}` : '', updates.length ? `updates ${andList(updates)}` : ''].filter(Boolean).join(', and ');
            return {
                text: `Also ${verb} ${names[0]}${names.length > 1 ? ` +${names.length - 1}` : ''}`,
                title: `Installing this also ${what}.`,
            };
        }
        case 'mute':
            if (status.code === 'updateBlocked') {
                const b = blockText(status.block, serverVersion);
                const broken = status.block.code === 'breaks' ? status.block.dependents.find((d) => !d.ok) : undefined;
                return {
                    text: broken ? `${ver(status.version)} would break ${shortName(broken.name)}` : `${ver(status.version)} can't be installed`,
                    title: `${b.text}${b.hint ? ` ${b.hint}` : ''}`,
                };
            }
            return {
                text: `${ver(status.version)} needs server ${serverRangeText(status.minServer, status.maxServer)}`,
                title: `A newer version, ${ver(status.version)}, runs on server ${serverRangeText(status.minServer, status.maxServer)} — this server is ${server}.`,
            };
        case 'warn':
            if (status.code === 'cannotInstall') {
                const b = status.block;
                const t = blockText(b, serverVersion);
                const text =
                    b.code === 'unknown'
                          ? `Needs ${shortName(b.name)} — ${b.hubDown ? 'hub unreachable' : 'not in any catalog'}`
                          : b.code === 'conflict'
                            ? b.requirements.length === 1
                                ? `Needs ${shortName(b.name)} ${b.requirements[0].range}`
                                : `Conflict over ${shortName(b.name)}`
                            : b.code === 'breaks'
                              ? `Would break ${shortName(b.dependents.find((d) => !d.ok)?.name ?? b.name)}`
                              : "Can't be installed";
                return { text, title: `${t.text}${t.hint ? ` ${t.hint}` : ''}` };
            }
            if (status.code === 'noServerFit') {
                return {
                    text: `Needs server ${serverRangeText(status.minServer, status.maxServer)}`,
                    title: `No version of this package runs on server ${server}.`,
                };
            }
            if (status.code === 'invalid')
                return { text: 'Unreadable package.json', title: `${status.installed ? 'The installed' : "This package's"} package.json cannot be read: ${status.detail}.` };
            return status.fit === 'below'
                ? {
                      text: `Needs server ${status.minServer} or later`,
                      title: `The installed version needs server ${status.minServer} or later — this server is ${server}.`,
                  }
                : {
                      text: `Not supported on ${server}`,
                      title: `The installed version supports servers up to ${status.maxServer} — this server is ${server}.${status.fix ? ` ${ver((status.fix as { version?: string }).version)} runs on this server.` : ''}`,
                  };
        case 'err':
            if (status.code === 'depMissing') {
                return {
                    text: `Needs ${shortName(status.dep)}${moreOf(status.others)}`,
                    title: `${brokenSentence([{ dep: status.dep, range: status.range }, ...(status.others ?? [])])}${whyNoRepair(status.blocked, serverVersion)}`,
                    fix: status.fix ? 'Repair' : undefined,
                };
            }
            return {
                text: `Needs ${shortName(status.dep)} ${status.range}${moreOf(status.others)}`,
                title: `${brokenSentence([{ dep: status.dep, range: status.range, installed: status.installed }, ...(status.others ?? [])])}${whyNoRepair(status.blocked, serverVersion)}`,
                fix: status.fix ? 'Repair' : undefined,
            };
    }
}
