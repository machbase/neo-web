// issue #1587 — the detail page's checks of what is installed now (`installedChecks`):
// the server range and the packages it needs go left, the packages that use it right.

import type { Plan, PlanPackage, PlanState, PlanStep } from './pkgPlan';
import { blockText, andList, brokenSentence, installedChecks, planChanges, statusText, ver } from './pkgPlanText';

const pkg = (name: string, installed?: PlanPackage['installed']): PlanPackage => ({ name, versions: [], installed });
const state = (packages: PlanPackage[]): PlanState => ({
    serverVersion: '8.7.3-snapshot',
    hub: 'online',
    packages: Object.fromEntries(packages.map((p) => [p.name, p])),
});
const lines = (s: PlanState, name: string) => installedChecks(s, name).map((c) => [c.group, c.mark, c.text]);

test('a healthy installed package: its range, no dependencies, and who uses it', () => {
    const s = state([
        pkg('neo-pkg-media', { version: '3.3.2', minServer: '8.7.0' }),
        pkg('neo-pkg-player', { version: '2.1.0', neoDependencies: { 'neo-pkg-media': '>=3.2.0 <3.4.0' } }),
    ]);
    expect(lines(s, 'neo-pkg-media')).toEqual([
        ['server', 'ok', 'Server 8.7.0 or later'],
        ['deps', 'ok', 'No dependencies'],
        ['users', 'ok', 'neo-pkg-player v2.1.0 (needs >=3.2.0 <3.4.0)'],
    ]);
});

test('a package it needs is missing, or installed out of range', () => {
    const s = state([
        pkg('neo-pkg-report', { version: '1.0.0', neoDependencies: { 'neo-pkg-mailer': '^1.0.0', 'neo-pkg-auth-core': '^2.0.0' } }),
        pkg('neo-pkg-mailer'),
        pkg('neo-pkg-auth-core', { version: '3.0.0' }),
    ]);
    expect(lines(s, 'neo-pkg-report')).toEqual([
        ['server', 'ok', 'Any server version'],
        ['deps', 'bad', 'neo-pkg-mailer ^1.0.0 — not installed'],
        ['deps', 'bad', 'neo-pkg-auth-core v3.0.0 installed — needs ^2.0.0'],
        ['users', 'ok', 'No installed package uses it'],
    ]);
});

test('outside the server range, and a user it no longer satisfies', () => {
    const s = state([
        pkg('neo-pkg-legacy', { version: '0.9.0', minServer: '8.5.0', maxServer: '8.6.x' }),
        pkg('neo-pkg-old-view', { version: '1.0.0', neoDependencies: { 'neo-pkg-legacy': '^1.0.0' } }),
    ]);
    expect(lines(s, 'neo-pkg-legacy')).toEqual([
        ['server', 'bad', 'Server 8.5.0 – 8.6.x — this server is 8.7.3-snapshot'],
        ['deps', 'ok', 'No dependencies'],
        ['users', 'bad', 'neo-pkg-old-view v1.0.0 (needs ^1.0.0)'],
    ]);
});

test('not installed: nothing to say', () => {
    expect(installedChecks(state([pkg('neo-pkg-x')]), 'neo-pkg-x')).toEqual([]);
});

// The sentences the card's tooltip is made of: plain English however many there are.

test('a list reads "a", "a and b", "a, b and c"', () => {
    expect(andList(['a'])).toBe('a');
    expect(andList(['a', 'b'])).toBe('a and b');
    expect(andList(['a', 'b', 'c'])).toBe('a, b and c');
});

test('the missing dependencies share one sentence; each one out of range gets its own', () => {
    expect(brokenSentence([{ dep: 'neo-pkg-geo', range: '^2.0.0' }])).toBe('Needs neo-pkg-geo ^2.0.0, which is not installed.');
    expect(
        brokenSentence([
            { dep: 'neo-pkg-geo', range: '^2.0.0' },
            { dep: 'neo-pkg-media', range: '^3.3.0', installed: '3.2.0' },
            { dep: 'neo-pkg-mailer', range: '^1.0.0' },
        ])
    ).toBe('Needs neo-pkg-geo ^2.0.0 and neo-pkg-mailer ^1.0.0, which are not installed. Also needs neo-pkg-media ^3.3.0 — v3.2.0 is installed.');
});

test('what an install also brings, grouped by what happens to it', () => {
    const t = statusText(
        {
            level: 'info',
            code: 'alsoChanges',
            changes: [
                { name: 'neo-pkg-c3', kind: 'install' },
                { name: 'neo-pkg-c2', kind: 'install' },
                { name: 'neo-pkg-media', kind: 'update' },
            ],
        },
        '8.7.3'
    );
    expect(t.title).toBe('Installing this also installs neo-pkg-c3 and neo-pkg-c2, and updates neo-pkg-media.');
});

test('a repair that cannot be done says why once, without repeating the reason', () => {
    const missing = { level: 'err' as const, code: 'depMissing' as const, dep: 'neo-pkg-geo', range: '^2.0.0' };
    expect(statusText({ ...missing, blocked: { code: 'unknown', name: 'neo-pkg-geo' } }, '8.7.3').title).toBe(
        'Needs neo-pkg-geo ^2.0.0, which is not installed. No catalog lists neo-pkg-geo, so it can\'t be repaired here.'
    );
    expect(statusText({ ...missing, blocked: { code: 'unknown', name: 'neo-pkg-geo', hubDown: true } }, '8.7.3').title).toBe(
        'Needs neo-pkg-geo ^2.0.0, which is not installed. neo-pkg-geo is not on this server and the hub is unreachable, so it can\'t be repaired here. Try again online, or put its archive in /public and press Refresh.'
    );
});

test('the server reports its version with a "v"; the sentence drops it, like the range beside it', () => {
    const s = { ...state([pkg('neo-pkg-legacy', { version: '0.9.0', maxServer: '8.6.x' })]), serverVersion: 'v8.7.3-snapshot' };
    expect(lines(s, 'neo-pkg-legacy')[0]).toEqual(['server', 'bad', 'Server up to 8.6.x — this server is 8.7.3-snapshot']);
});

test('a version that is not listed is named with its package', () => {
    const block = { name: 'neo-pkg-a', version: '1.0.0' };
    expect(blockText({ code: 'unknown', ...block }, '8.7.3').text).toBe('neo-pkg-a v1.0.0 is not in the catalog.');
    expect(blockText({ code: 'unknown', ...block, hubDown: true }, '8.7.3').text).toBe('neo-pkg-a v1.0.0 is not on this server, and the hub is unreachable.');
    expect(blockText({ code: 'waiting', ...block }, '8.7.3').text).toBe('Looking for neo-pkg-a v1.0.0 on the hub…');
});

describe('issue #1587 — a refusal says what to do about it, in words that are true', () => {
    const by = (range: string, who = 'neo-pkg-app') => ({ by: who, range });

    test('one package that needs something is not a conflict', () => {
        const block = { code: 'conflict' as const, name: 'neo-pkg-x', requirements: [by('^2.0.0')], serverExcluded: [], offlineExcluded: [] };
        expect(blockText(block, '8.7.3')).toEqual({ text: 'neo-pkg-app needs ^2.0.0 of neo-pkg-x, and no version in the catalog fits.', hint: undefined });
        expect(blockText({ ...block, hubDown: true }, '8.7.3')).toEqual({
            text: 'neo-pkg-app needs ^2.0.0 of neo-pkg-x, and no version on this server fits.',
            hint: 'The hub is unreachable — try again online, or put an archive of a version that fits in /public and press Refresh.',
        });
        const card = statusText({ level: 'warn', code: 'cannotInstall', block }, '8.7.3');
        expect(card.text).toBe('Needs x ^2.0.0');
        expect(statusText({ level: 'warn', code: 'cannotInstall', block: { ...block, requirements: [by('^2.0.0'), by('^1.0.0', 'neo-pkg-b')] } }, '8.7.3').text).toBe('Conflict over x');
    });

    test('several that are nowhere are one sentence', () => {
        const block = { code: 'unknown' as const, name: 'neo-pkg-x', neededBy: [by('^1.0.0')], also: [{ name: 'neo-pkg-y', neededBy: [by('^2.0.0')] }] };
        expect(blockText(block, '8.7.3').text).toBe('No catalog lists these packages: neo-pkg-x, needed by neo-pkg-app (^1.0.0); neo-pkg-y, needed by neo-pkg-app (^2.0.0).');
        expect(blockText({ ...block, hubDown: true }, '8.7.3').hint).toBe('Try again online, or put their archives in /public and press Refresh.');
    });

    test('a version on the server twice: which files, and that one has to go', () => {
        expect(blockText({ code: 'unknown', name: 'neo-pkg-x', duplicates: ['a.zip', 'b.zip'] }, '8.7.3').hint).toBe(
            'a.zip and b.zip hold the same version of it, so none of them can be used. Remove all but one and press Refresh.'
        );
    });

    test('a branch is not a version: no "v" in front of it', () => {
        expect([ver('main'), ver('1.0.0'), ver('v1.0.0'), ver('v2.0.0-dev')]).toEqual(['main', 'v1.0.0', 'v1.0.0', 'v2.0.0-dev']);
    });
});

// issue #1587 — a window that was open while things changed says what its button would do now.
describe('planChanges', () => {
    const step = { name: 'neo-pkg-x', kind: 'install', to: '1.0.0', origin: { from: 'local', ref: '1.0.0' }, reason: 'dependency', neededBy: [] } as PlanStep;
    const plan = (over: object = {}, more: object = {}): Plan =>
        ({ request: { kind: 'install', name: 'neo-pkg-app' }, target: { name: 'neo-pkg-app', version: '2.0.0' }, steps: [{ ...step, ...over }], keeps: [], dependents: [], ...more }) as Plan;

    test.each<[string, Plan, string[]]>([
        ['nothing', plan(), []],
        ['another version', plan({ to: '1.1.0' }), ['neo-pkg-x is now v1.1.0, not v1.0.0']],
        ['the same version from GitHub', plan({ origin: { from: 'hub', ref: 'v1.0.0' } }), ['neo-pkg-x now comes from GitHub']],
        ['installed meanwhile', plan({ kind: 'update', from: '0.9.0' }), ['neo-pkg-x is installed at v0.9.0 now']],
        ['one more', plan({}, { steps: [step, { ...step, name: 'neo-pkg-y' }] }), ['neo-pkg-y also changes to v1.0.0']],
        ['one less', plan({}, { steps: [] }), ['neo-pkg-x no longer changes']],
        ['a typed version left the catalog', plan({}, { unlisted: true }), ['neo-pkg-app v2.0.0 is not in the catalog any more']],
    ])('%s', (_, now, said) => {
        expect(planChanges(plan(), now)).toEqual(said);
    });
});
