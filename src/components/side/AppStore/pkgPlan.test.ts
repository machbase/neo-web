// issue #1587 — the install plan, driven by plain tables. Server 8.7.3 throughout
// unless a test says otherwise. The catalog is the design's example: media 3.2.0 is
// installed, player 2.1.0 uses media >=3.2.0 <3.4.0, and dashboard-video 1.2.0 needs
// media ^3.3.0.

import type { APP_INFO } from '@/api/repository/appStore';
import type { PkgVersionInfo } from '@/utils/version/utils';
import { installedMeta } from './pkgLifecycle/manifest';
import type { PkgManifest } from './pkgLifecycle/types';
import { defaultTarget, packageStatus, planPackageChange, planStateFromCatalog, planStateWith, type PlanPackage, type PlanState } from './pkgPlan';

const v = (version: string, extra: Partial<PkgVersionInfo> = {}): PkgVersionInfo => ({ version, minServer: '', origin: { from: 'hub', ref: version }, ...extra });

const MEDIA: PlanPackage = {
    name: 'neo-pkg-media',
    versions: [v('3.5.0', { minServer: '8.9.0' }), v('3.4.1', { minServer: '8.7.0', maxServer: '8.9.x' }), v('3.3.2', { minServer: '8.5.4' }), v('3.2.0')],
    installed: { version: '3.2.0' },
};
const PLAYER: PlanPackage = {
    name: 'neo-pkg-player',
    versions: [v('2.2.0', { neoDependencies: { 'neo-pkg-media': '>=3.2.0 <3.5.0' } }), v('2.1.0', { neoDependencies: { 'neo-pkg-media': '>=3.2.0 <3.4.0' } })],
    installed: { version: '2.1.0', neoDependencies: { 'neo-pkg-media': '>=3.2.0 <3.4.0' } },
};
const VIDEO: PlanPackage = {
    name: 'neo-pkg-dashboard-video',
    repo: 'machbase/neo-pkg-dashboard-video',
    versions: [
        v('1.3.0', { minServer: '8.9.0', neoDependencies: { 'neo-pkg-media': '^3.5.0' } }),
        v('1.2.0', { minServer: '8.7.0', maxServer: '8.9.x', neoDependencies: { 'neo-pkg-media': '^3.3.0' } }),
        v('1.1.0', { minServer: '8.5.4', neoDependencies: { 'neo-pkg-media': '~3.2.0' } }),
        v('0.9.0', { neoDependencies: { 'neo-pkg-media': '^2.0.0' } }),
    ],
};

const state = (packages: PlanPackage[], extra: Partial<PlanState> = {}): PlanState => ({
    serverVersion: '8.7.3-snapshot',
    hub: 'online',
    packages: Object.fromEntries(packages.map((p) => [p.name, p])),
    ...extra,
});
const WORLD = state([MEDIA, PLAYER, VIDEO]);

describe('install', () => {
    test('the default version brings its dependency up to the newest version every user accepts', () => {
        const plan = planPackageChange(WORLD, { kind: 'install', name: 'neo-pkg-dashboard-video' });
        expect(plan.blocked).toBeUndefined();
        expect(plan.target?.version).toBe('1.2.0');
        // 3.5.0 needs server 8.9, 3.4.1 breaks player (<3.4.0) → 3.3.2, and it runs FIRST.
        expect(plan.steps.map((s) => [s.name, s.kind, s.from, s.to, s.reason])).toEqual([
            ['neo-pkg-media', 'update', '3.2.0', '3.3.2', 'dependency'],
            ['neo-pkg-dashboard-video', 'install', undefined, '1.2.0', 'requested'],
        ]);
        expect(plan.steps[0].neededBy).toEqual([
            { by: 'neo-pkg-dashboard-video', range: '^3.3.0' },
            { by: 'neo-pkg-player', range: '>=3.2.0 <3.4.0' },
        ]);
        // player is left alone and is still satisfied by the moved media.
        expect(plan.dependents).toEqual([{ name: 'neo-pkg-player', version: '2.1.0', uses: 'neo-pkg-media', range: '>=3.2.0 <3.4.0', ok: true }]);
    });

    test('a dependency already installed at an accepted version is kept, and nothing else changes', () => {
        const plan = planPackageChange(WORLD, { kind: 'install', name: 'neo-pkg-dashboard-video', version: '1.1.0' });
        expect(plan.blocked).toBeUndefined();
        expect(plan.steps.map((s) => s.name)).toEqual(['neo-pkg-dashboard-video']);
        expect(plan.keeps).toEqual([{ name: 'neo-pkg-media', version: '3.2.0', neededBy: [{ by: 'neo-pkg-dashboard-video', range: '~3.2.0' }] }]);
    });

    test('a version outside the server range is refused, pointing at the newest one that fits', () => {
        const plan = planPackageChange(WORLD, { kind: 'install', name: 'neo-pkg-dashboard-video', version: '1.3.0' });
        expect(plan.blocked).toEqual({
            code: 'server',
            name: 'neo-pkg-dashboard-video',
            version: '1.3.0',
            fit: 'below',
            minServer: '8.9.0',
            maxServer: undefined,
            suggest: '1.2.0',
        });
        expect(plan.steps).toEqual([]);
    });

    test('the ceiling is inclusive and an x-range covers every patch', () => {
        const pkg: PlanPackage = { name: 'neo-pkg-x', versions: [v('1.0.0', { maxServer: '8.9.x' })] };
        expect(planPackageChange(state([pkg], { serverVersion: '8.9.7' }), { kind: 'install', name: 'neo-pkg-x' }).blocked).toBeUndefined();
        expect(planPackageChange(state([pkg], { serverVersion: '8.10.0' }), { kind: 'install', name: 'neo-pkg-x', version: '1.0.0' }).blocked).toMatchObject({
            code: 'server',
            fit: 'above',
        });
    });

    test('no version that satisfies every package needing the dependency is a conflict that names them', () => {
        const plan = planPackageChange(WORLD, { kind: 'install', name: 'neo-pkg-dashboard-video', version: '0.9.0' });
        expect(plan.blocked).toEqual({
            code: 'conflict',
            name: 'neo-pkg-media',
            installed: '3.2.0',
            requirements: [
                { by: 'neo-pkg-dashboard-video', range: '^2.0.0' },
                { by: 'neo-pkg-player', range: '>=3.2.0 <3.4.0' },
            ],
            serverExcluded: [],
            offlineExcluded: [],
        });
    });

    test('versions left out only by the server range are named in the conflict', () => {
        const solo = state([MEDIA, VIDEO]);
        const plan = planPackageChange(solo, { kind: 'install', name: 'neo-pkg-dashboard-video', version: '1.3.0' });
        expect(plan.blocked?.code).toBe('server');
        const needsNewMedia: PlanPackage = { name: 'neo-pkg-y', versions: [v('1.0.0', { neoDependencies: { 'neo-pkg-media': '^3.5.0' } })] };
        expect(planPackageChange(state([MEDIA, needsNewMedia]), { kind: 'install', name: 'neo-pkg-y' }).blocked).toMatchObject({
            code: 'conflict',
            name: 'neo-pkg-media',
            serverExcluded: ['3.5.0'],
        });
    });

    test('dependencies of dependencies are installed too, deepest first', () => {
        const x: PlanPackage = { name: 'neo-pkg-x', versions: [v('1.0.0', { neoDependencies: { 'neo-pkg-y': '^1.0.0' } })] };
        const y: PlanPackage = { name: 'neo-pkg-y', versions: [v('1.1.0', { neoDependencies: { 'neo-pkg-z': '^2.0.0' } })] };
        const z: PlanPackage = { name: 'neo-pkg-z', versions: [v('2.0.1'), v('1.9.0')] };
        const plan = planPackageChange(state([x, y, z]), { kind: 'install', name: 'neo-pkg-x' });
        expect(plan.steps.map((s) => `${s.name}@${s.to}`)).toEqual(['neo-pkg-z@2.0.1', 'neo-pkg-y@1.1.0', 'neo-pkg-x@1.0.0']);
    });

    test('packages that need each other are installed together — the other one first, the requested one last', () => {
        const a: PlanPackage = { name: 'neo-pkg-a', versions: [v('1.1.0', { neoDependencies: { 'neo-pkg-b': '^1.0.0' } }), v('1.0.0', { neoDependencies: { 'neo-pkg-b': '^1.0.0' } })] };
        const b: PlanPackage = { name: 'neo-pkg-b', versions: [v('1.0.0', { neoDependencies: { 'neo-pkg-a': '^1.0.0' } })] };
        const fresh = planPackageChange(state([a, b]), { kind: 'install', name: 'neo-pkg-a' });
        expect(fresh.blocked).toBeUndefined();
        expect(fresh.steps.map((s) => [s.name, s.kind])).toEqual([
            ['neo-pkg-b', 'install'],
            ['neo-pkg-a', 'install'],
        ]);
        // both installed: the pair can still update
        const ai = { ...a, installed: { version: '1.0.0', neoDependencies: { 'neo-pkg-b': '^1.0.0' } } };
        const bi = { ...b, installed: { version: '1.0.0', neoDependencies: { 'neo-pkg-a': '^1.0.0' } } };
        const update = planPackageChange(state([ai, bi]), { kind: 'update', name: 'neo-pkg-a', version: '1.1.0' });
        expect(update.blocked).toBeUndefined();
        expect(update.steps.map((s) => s.name)).toEqual(['neo-pkg-a']);
        expect(packageStatus(state([ai, bi]), 'neo-pkg-a')).toEqual({ level: 'ok' });
    });

    test('when two versions point back to each other, prefer a compatible upgrade over a repeating installed pair', () => {
        const one = '1.0.0', two = '2.0.0';
        const input = state([
            { name: 'app', versions: [v(one, { neoDependencies: { D: '<=2.0.0' } })] },
            { name: 'B', installed: { version: one, neoDependencies: { D: two } }, versions: [v('3.0.0', { neoDependencies: { D: one } }), v(two)] },
            { name: 'D', versions: [v(two, { neoDependencies: { B: '>=2.0.0' } }), v(one, { neoDependencies: { B: '<=2.0.0' } })] },
        ]);
        const plan = planPackageChange(input, { kind: 'install', name: 'app', version: one });
        expect(plan.blocked).toBeUndefined();
        expect(plan.steps.map(s => [s.name, s.to])).toEqual([['B', two], ['D', two], ['app', one]]);
    });

    test('a still usable candidate can return when the final dependency path needs it again', () => {
        const one = '1.0.0', two = '2.0.0';
        const input = state([
            { name: 'app', versions: [v(one, { neoDependencies: { D: '*' } })] },
            { name: 'C', installed: { version: one }, versions: [v('3.0.0', { neoDependencies: { E: one } }), v(two, { neoDependencies: { D: '<=2.0.0' } })] },
            { name: 'D', versions: [v('3.0.0', { neoDependencies: { C: two } }), v(two, { neoDependencies: { E: two } })] },
            { name: 'E', installed: { version: one }, versions: [v(two, { neoDependencies: { C: '>=2.0.0' } })] },
        ]);
        const plan = planPackageChange(input, { kind: 'install', name: 'app', version: one });
        expect(plan.blocked).toBeUndefined();
        // There is no topological order within the C/D/E cycle. All three
        // must be compatible and must precede the requested package.
        expect(plan.steps.map(s => [s.name, s.to])).toEqual([['E', two], ['D', two], ['C', two], ['app', one]]);
    });

    test('a cycle with no compatible pair cannot leave a partially checked plan', () => {
        const one = '1.0.0', two = '2.0.0';
        const input = state([
            { name: 'app', versions: [v(one, { neoDependencies: { B: '*', C: '*' } })] },
            { name: 'B', versions: [v(two, { neoDependencies: { C: one } }), v(one, { neoDependencies: { C: two } })] },
            { name: 'C', versions: [v(two, { neoDependencies: { B: two } }), v(one, { neoDependencies: { B: one } })] },
        ]);
        const plan = planPackageChange(input, { kind: 'install', name: 'app', version: one });
        expect(plan).toMatchObject({ steps: [], blocked: { code: 'conflict' } });
    });

    test('a dependency nobody publishes is refused with who needs it', () => {
        const x: PlanPackage = { name: 'neo-pkg-x', versions: [v('1.0.0', { neoDependencies: { 'neo-pkg-ghost': '^1.0.0' } })] };
        expect(planPackageChange(state([x]), { kind: 'install', name: 'neo-pkg-x' }).blocked).toEqual({
            code: 'unknown',
            name: 'neo-pkg-ghost',
            neededBy: [{ by: 'neo-pkg-x', range: '^1.0.0' }],
        });
    });

    test('offline, a dependency only the hub has cannot be used; one in the server archive can', () => {
        const x: PlanPackage = { name: 'neo-pkg-x', versions: [v('1.0.0', { origin: { from: 'local', ref: 'x' }, neoDependencies: { 'neo-pkg-media': '^3.3.0' } })] };
        const offline = state([MEDIA, x], { hub: 'offline' });
        expect(planPackageChange(offline, { kind: 'install', name: 'neo-pkg-x' }).blocked).toMatchObject({
            code: 'conflict',
            name: 'neo-pkg-media',
            offlineExcluded: ['3.4.1', '3.3.2'],
        });

        // A version found only in the server's archive is used exactly like a hub one.
        const media = { ...MEDIA, versions: [...MEDIA.versions.filter((r) => r.version !== '3.3.2'), v('3.3.2', { origin: { from: 'local', ref: 'x' } })] };
        const plan = planPackageChange(state([media, x], { hub: 'offline' }), { kind: 'install', name: 'neo-pkg-x' });
        expect(plan.blocked).toBeUndefined();
        expect(plan.steps[0]).toMatchObject({ name: 'neo-pkg-media', to: '3.3.2', origin: { from: 'local', ref: 'x' } });
    });

    test('unreadable metadata keeps a version out, with the reason', () => {
        const x: PlanPackage = { name: 'neo-pkg-x', versions: [v('1.0.0', { invalid: 'maxServerVersion "soon" is not a version' })] };
        expect(planPackageChange(state([x]), { kind: 'install', name: 'neo-pkg-x', version: '1.0.0' }).blocked).toEqual({
            code: 'invalid',
            name: 'neo-pkg-x',
            version: '1.0.0',
            detail: 'maxServerVersion "soon" is not a version',
        });
    });

    test('with no version picked and every package.json unreadable, that is the reason — not the server', () => {
        const x: PlanPackage = { name: 'neo-pkg-x', versions: [v('1.0.0', { invalid: 'maxServerVersion "soon" is not a version' })] };
        expect(planPackageChange(state([x]), { kind: 'install', name: 'neo-pkg-x' }).blocked).toEqual({
            code: 'invalid',
            name: 'neo-pkg-x',
            version: '1.0.0',
            detail: 'maxServerVersion "soon" is not a version',
        });
    });

    test('a tag the catalog does not list (experiment custom version) is taken as asked', () => {
        const plan = planPackageChange(WORLD, { kind: 'install', name: 'neo-pkg-dashboard-video', tag: '1.2.1-dev' });
        expect(plan.blocked).toBeUndefined();
        expect(plan.steps).toEqual([
            {
                name: 'neo-pkg-dashboard-video',
                kind: 'install',
                from: undefined,
                to: '1.2.1-dev',
                origin: { from: 'hub', ref: '1.2.1-dev' },
                repo: 'machbase/neo-pkg-dashboard-video',
                reason: 'requested',
                neededBy: [],
            },
        ]);
    });
});

describe('update', () => {
    test('an update that would break an installed package that uses it is refused, with the version that would not', () => {
        const plan = planPackageChange(WORLD, { kind: 'update', name: 'neo-pkg-media', version: '3.4.1' });
        expect(plan.blocked).toEqual({
            code: 'breaks',
            name: 'neo-pkg-media',
            version: '3.4.1',
            dependents: [{ name: 'neo-pkg-player', version: '2.1.0', uses: 'neo-pkg-media', range: '>=3.2.0 <3.4.0', ok: false }],
            suggest: '3.3.2',
        });
    });

    test('the default update skips versions that do not fit the server or would break a user', () => {
        expect(defaultTarget(WORLD, 'update', 'neo-pkg-media')).toBe('3.3.2');
        const plan = planPackageChange(WORLD, { kind: 'update', name: 'neo-pkg-media' });
        expect(plan.steps.map((s) => [s.name, s.from, s.to])).toEqual([['neo-pkg-media', '3.2.0', '3.3.2']]);
    });

    test('a version not newer than the installed one is refused', () => {
        expect(planPackageChange(WORLD, { kind: 'update', name: 'neo-pkg-media', version: '3.2.0' }).blocked).toMatchObject({ code: 'notNewer' });
    });

    test('an update whose new version needs more of a dependency moves the dependency first', () => {
        const plan = planPackageChange(WORLD, { kind: 'update', name: 'neo-pkg-player', version: '2.2.0' });
        expect(plan.blocked).toBeUndefined();
        expect(plan.steps.map((s) => s.name)).toEqual(['neo-pkg-player']);
        expect(plan.keeps).toEqual([{ name: 'neo-pkg-media', version: '3.2.0', neededBy: [{ by: 'neo-pkg-player', range: '>=3.2.0 <3.5.0' }] }]);
    });

    test('updating a package that is not installed is refused', () => {
        expect(planPackageChange(WORLD, { kind: 'update', name: 'neo-pkg-dashboard-video' }).blocked).toEqual({
            code: 'notInstalled',
            name: 'neo-pkg-dashboard-video',
        });
    });
});

describe('uninstall', () => {
    test('is never refused; every installed package that uses it is listed as losing it', () => {
        const video = { ...VIDEO, installed: { version: '1.2.0', neoDependencies: { 'neo-pkg-media': '^3.3.0' } } };
        const plan = planPackageChange(state([MEDIA, PLAYER, video]), { kind: 'uninstall', name: 'neo-pkg-media' });
        expect(plan.blocked).toBeUndefined();
        expect(plan.steps).toEqual([{ name: 'neo-pkg-media', kind: 'uninstall', from: '3.2.0', reason: 'requested', neededBy: [] }]);
        expect(plan.dependents.map((d) => [d.name, d.range, d.ok])).toEqual([
            ['neo-pkg-player', '>=3.2.0 <3.4.0', false],
            ['neo-pkg-dashboard-video', '^3.3.0', false],
        ]);
    });

    test('a package nobody uses goes without dependents', () => {
        expect(planPackageChange(WORLD, { kind: 'uninstall', name: 'neo-pkg-player' }).dependents).toEqual([]);
    });
});

describe('packageStatus — what the card says', () => {
    test('a missing dependency is the most serious, and offers the repair that installs it', () => {
        const report: PlanPackage = {
            name: 'neo-pkg-report',
            versions: [v('1.0.0')],
            installed: { version: '1.0.0', neoDependencies: { 'neo-pkg-pdf': '^1.0.0' } },
        };
        const pdf: PlanPackage = { name: 'neo-pkg-pdf', versions: [v('2.0.0'), v('1.4.0'), v('1.0.0')] };
        // 2.0.0 is newer but report needs ^1.0.0 — the repair installs 1.4.0.
        const world = state([report, pdf]);
        expect(packageStatus(world, 'neo-pkg-report')).toEqual({
            level: 'err',
            code: 'depMissing',
            dep: 'neo-pkg-pdf',
            range: '^1.0.0',
            fix: { kind: 'repair', name: 'neo-pkg-report' },
        });
        const plan = planPackageChange(world, { kind: 'repair', name: 'neo-pkg-report' });
        expect(plan.steps.map((s) => [s.name, s.kind, s.to])).toEqual([['neo-pkg-pdf', 'install', '1.4.0']]);
    });

    test('a dependency installed outside the range offers the update that fixes it', () => {
        const video = { ...VIDEO, installed: { version: '1.2.0', neoDependencies: { 'neo-pkg-media': '^3.3.0' } } };
        expect(packageStatus(state([MEDIA, PLAYER, video]), 'neo-pkg-dashboard-video')).toEqual({
            level: 'err',
            code: 'depRange',
            dep: 'neo-pkg-media',
            range: '^3.3.0',
            installed: '3.2.0',
            fix: { kind: 'repair', name: 'neo-pkg-dashboard-video' },
        });
        const plan = planPackageChange(state([MEDIA, PLAYER, video]), { kind: 'repair', name: 'neo-pkg-dashboard-video' });
        // media goes up to the newest version both video (^3.3.0) and player (<3.4.0) accept
        expect(plan.steps.map((s) => [s.name, s.kind, s.from, s.to])).toEqual([['neo-pkg-media', 'update', '3.2.0', '3.3.2']]);
        // the repaired package and player both use media; both still fit afterwards
        expect(plan.dependents.map((d) => [d.name, d.ok]).sort()).toEqual([
            ['neo-pkg-dashboard-video', true],
            ['neo-pkg-player', true],
        ]);
    });

    test('a repair brings in EVERY missing package at once, and leaves the package itself alone', () => {
        const dash: PlanPackage = {
            name: 'neo-pkg-dash',
            versions: [v('1.0.0')],
            installed: { version: '1.0.0', neoDependencies: { 'neo-pkg-mailer': '^1.0.0', 'neo-pkg-geo': '^2.0.0' } },
        };
        const mailer: PlanPackage = { name: 'neo-pkg-mailer', versions: [v('1.1.0')] };
        const geo: PlanPackage = { name: 'neo-pkg-geo', versions: [v('2.1.0', { neoDependencies: { 'neo-pkg-proj': '^1.0.0' } })] };
        const proj: PlanPackage = { name: 'neo-pkg-proj', versions: [v('1.2.0')] };
        const plan = planPackageChange(state([dash, mailer, geo, proj]), { kind: 'repair', name: 'neo-pkg-dash' });
        expect(plan.blocked).toBeUndefined();
        expect(plan.target).toBeUndefined();
        // geo's own dependency comes first; dash itself is not a step
        expect(plan.steps.map((s) => s.name).sort()).toEqual(['neo-pkg-geo', 'neo-pkg-mailer', 'neo-pkg-proj']);
        expect(plan.steps.findIndex((s) => s.name === 'neo-pkg-proj')).toBeLessThan(plan.steps.findIndex((s) => s.name === 'neo-pkg-geo'));
        expect(plan.steps.some((s) => s.name === 'neo-pkg-dash')).toBe(false);
    });

    test('a dependency whose only fitting version has an unreadable package.json says so — not "not this server"', () => {
        const app: PlanPackage = { name: 'neo-pkg-app', versions: [v('1.0.0', { neoDependencies: { 'neo-pkg-lib': '^2.0.0' } })] };
        const lib: PlanPackage = { name: 'neo-pkg-lib', versions: [v('2.1.0', { invalid: 'neoDependencies is not an object' })] };
        const plan = planPackageChange(state([app, lib]), { kind: 'install', name: 'neo-pkg-app' });
        expect(plan.blocked).toEqual(expect.objectContaining({ code: 'conflict', name: 'neo-pkg-lib', serverExcluded: [], invalidExcluded: ['2.1.0'] }));
    });

    test('a change reached only through an installed package still comes first (app → installed mid → new zlib)', () => {
        const app: PlanPackage = { name: 'neo-pkg-app', versions: [v('1.0.0', { neoDependencies: { 'neo-pkg-mid': '^1.0.0' } })] };
        const mid: PlanPackage = { name: 'neo-pkg-mid', versions: [v('1.0.0')], installed: { version: '1.0.0', neoDependencies: { 'neo-pkg-zlib': '^1.0.0' } } };
        const zlib: PlanPackage = { name: 'neo-pkg-zlib', versions: [v('1.2.0')] };
        const plan = planPackageChange(state([app, mid, zlib]), { kind: 'install', name: 'neo-pkg-app' });
        expect(plan.steps.map((s) => s.name)).toEqual(['neo-pkg-zlib', 'neo-pkg-app']);
    });

    test('a package nobody needs in the end is not installed', () => {
        // A needs B ^1 and D ^1; B 1.1.0 needs C; D needs B ~1.0.0 → B settles on 1.0.0, which needs no C
        const a: PlanPackage = { name: 'neo-pkg-a', versions: [v('1.0.0', { neoDependencies: { 'neo-pkg-b': '^1.0.0', 'neo-pkg-d': '^1.0.0' } })] };
        const b: PlanPackage = { name: 'neo-pkg-b', versions: [v('1.1.0', { neoDependencies: { 'neo-pkg-c': '^1.0.0' } }), v('1.0.0')] };
        const c: PlanPackage = { name: 'neo-pkg-c', versions: [v('1.0.0')] };
        const d: PlanPackage = { name: 'neo-pkg-d', versions: [v('1.0.0', { neoDependencies: { 'neo-pkg-b': '~1.0.0' } })] };
        const plan = planPackageChange(state([a, b, c, d]), { kind: 'install', name: 'neo-pkg-a' });
        expect(plan.blocked).toBeUndefined();
        expect(plan.steps.map((s) => [s.name, s.to])).not.toContainEqual(['neo-pkg-c', '1.0.0']);
        expect(plan.steps.find((s) => s.name === 'neo-pkg-b')?.to).toBe('1.0.0');
    });

    test('dropping a candidate also drops the upgrade only that candidate needed', () => {
        const one = '1.0.0', two = '2.0.0';
        const input = state([
            { name: 'app', versions: [v(one, { neoDependencies: { player: '*', media: '*', theme: one } })] },
            { name: 'player', versions: [v(two, { neoDependencies: { media: two } }), v(one)] },
            { name: 'media', installed: { version: one, neoDependencies: { codec: one } }, versions: [v(two)] },
            { name: 'theme', versions: [v(one, { neoDependencies: { player: one } })] },
            { name: 'codec', installed: { version: one }, versions: [] },
        ]);
        const request = { kind: 'install' as const, name: 'app', version: one };
        const plan = planPackageChange(input, request);
        expect(plan.steps.map(s => [s.name, s.to])).toEqual([['player', one], ['theme', one], ['app', one]]);
        expect(plan.keeps.map(k => k.name)).toEqual(['media', 'codec']);

        // Keeping media also keeps its original dependency on codec.
        input.packages.codec.pendingJob = true;
        expect(planPackageChange(input, request).blocked).toEqual({ code: 'pendingJob', name: 'codec' });
    });

    test('keeps a necessary upgrade when the installed copy would reintroduce a conflict', () => {
        const one = '1.0.0', two = '2.0.0';
        const input = state([
            { name: 'app', versions: [v(one, { neoDependencies: { player: '*', theme: two } })] },
            { name: 'player', installed: { version: one, neoDependencies: { media: two } }, versions: [v(two)] },
            { name: 'theme', installed: { version: one, neoDependencies: { player: two } }, versions: [v(two, { neoDependencies: { media: one } })] },
            { name: 'media', versions: [v(one), v(two)] },
        ]);
        const plan = planPackageChange(input, { kind: 'install', name: 'app', version: one });
        expect(plan.steps.map(s => [s.name, s.to])).toEqual([['player', two], ['media', one], ['theme', two], ['app', one]]);
    });

    test('an installed package that is already broken over a dependency does not refuse an unrelated install', () => {
        // X needs B ^1 but B 2.0.0 is installed (X already broken); A needs B ^2, which B 2.0.0 already is
        const x: PlanPackage = { name: 'neo-pkg-x', versions: [v('1.0.0')], installed: { version: '1.0.0', neoDependencies: { 'neo-pkg-b': '^1.0.0' } } };
        const b: PlanPackage = { name: 'neo-pkg-b', versions: [v('2.0.0'), v('1.0.0')], installed: { version: '2.0.0' } };
        const a: PlanPackage = { name: 'neo-pkg-a', versions: [v('1.0.0', { neoDependencies: { 'neo-pkg-b': '^2.0.0' } })] };
        const world = state([x, b, a]);
        const plan = planPackageChange(world, { kind: 'install', name: 'neo-pkg-a' });
        expect(plan.blocked).toBeUndefined();
        expect(plan.steps.map((s) => s.name)).toEqual(['neo-pkg-a']);
        expect(packageStatus(world, 'neo-pkg-a')).toEqual({ level: 'ok' });
        // X is still broken, and says so
        expect(packageStatus(world, 'neo-pkg-x')).toEqual(expect.objectContaining({ level: 'err', code: 'depRange', dep: 'neo-pkg-b' }));
    });

    test('every broken dependency is kept on the status, the first one leading', () => {
        const dash: PlanPackage = {
            name: 'neo-pkg-dash',
            versions: [v('1.0.0')],
            installed: { version: '1.0.0', neoDependencies: { 'neo-pkg-mailer': '^1.0.0', 'neo-pkg-geo': '^2.0.0' } },
        };
        const st = packageStatus(state([dash, { name: 'neo-pkg-mailer', versions: [v('1.1.0')] }, { name: 'neo-pkg-geo', versions: [v('2.1.0')] }]), 'neo-pkg-dash');
        expect(st).toEqual(expect.objectContaining({ code: 'depMissing', dep: 'neo-pkg-mailer', others: [{ dep: 'neo-pkg-geo', range: '^2.0.0', installed: undefined }], fix: { kind: 'repair', name: 'neo-pkg-dash' } }));
    });

    test('offline, a dependency only the hub has is "hub unreachable", not "no catalog lists it"', () => {
        const needs: PlanPackage = { name: 'neo-pkg-needshub', versions: [], installed: { version: '1.0.0', neoDependencies: { 'neo-pkg-opcua-client': '^1.0.0' } } };
        const st = packageStatus(state([needs], { hub: 'offline' }), 'neo-pkg-needshub');
        expect(st).toEqual(expect.objectContaining({ code: 'depMissing', blocked: expect.objectContaining({ code: 'unknown', name: 'neo-pkg-opcua-client', hubDown: true }) }));
    });

    test('a repair that cannot be done is not offered: the card keeps the reason, without a button', () => {
        const dash: PlanPackage = { name: 'neo-pkg-dash', versions: [v('1.0.0')], installed: { version: '1.0.0', neoDependencies: { 'neo-pkg-nowhere': '^1.0.0' } } };
        // no fix, and why: the reason the repair plan is refused
        expect(packageStatus(state([dash]), 'neo-pkg-dash')).toEqual({
            level: 'err',
            code: 'depMissing',
            dep: 'neo-pkg-nowhere',
            range: '^1.0.0',
            blocked: { code: 'unknown', name: 'neo-pkg-nowhere', neededBy: [{ by: 'neo-pkg-dash', range: '^1.0.0' }] },
        });
    });

    test('a package that cannot be installed for what it needs says so on its card', () => {
        const orphan: PlanPackage = { name: 'neo-pkg-orphan', versions: [v('1.0.0', { neoDependencies: { 'neo-pkg-nowhere': '^1.0.0' } })] };
        const world = state([orphan]);
        expect(packageStatus(world, 'neo-pkg-orphan')).toEqual(expect.objectContaining({ level: 'warn', code: 'cannotInstall', block: expect.objectContaining({ code: 'unknown', name: 'neo-pkg-nowhere' }) }));
    });

    test('every version unreadable: the card says package.json, not the server', () => {
        const bad: PlanPackage = { name: 'neo-pkg-badmeta', versions: [v('1.0.0', { maxServer: 'latest', invalid: 'maxServerVersion "latest" is not a version' })] };
        expect(packageStatus(state([bad]), 'neo-pkg-badmeta')).toEqual({ level: 'warn', code: 'invalid', detail: 'maxServerVersion "latest" is not a version' });
    });

    test('an update that can only be refused is not offered: muted reason instead', () => {
        const auth: PlanPackage = { name: 'neo-pkg-auth-core', versions: [v('3.0.0'), v('2.0.0')], installed: { version: '2.0.0' } };
        const portal: PlanPackage = { name: 'neo-pkg-portal', versions: [v('1.0.0')], installed: { version: '1.0.0', neoDependencies: { 'neo-pkg-auth-core': '^2.0.0' } } };
        expect(packageStatus(state([auth, portal]), 'neo-pkg-auth-core')).toEqual(
            expect.objectContaining({ level: 'mute', code: 'updateBlocked', version: '3.0.0', block: expect.objectContaining({ code: 'breaks' }) })
        );
    });

    test('an installed version past the server ceiling offers the newest version that fits', () => {
        const repl: PlanPackage = {
            name: 'neo-pkg-replication',
            versions: [v('1.5.0', { minServer: '8.7.0' }), v('1.4.0', { maxServer: '8.7.2' })],
            installed: { version: '1.4.0', maxServer: '8.7.2' },
        };
        expect(packageStatus(state([repl]), 'neo-pkg-replication')).toEqual({
            level: 'warn',
            code: 'serverRange',
            fit: 'above',
            minServer: undefined,
            maxServer: '8.7.2',
            fix: { kind: 'update', name: 'neo-pkg-replication', version: '1.5.0' },
        });
    });

    test('a newer version that only runs on another server is mentioned quietly', () => {
        const opc: PlanPackage = { name: 'neo-pkg-opcua-client', versions: [v('2.0.0', { minServer: '8.9.0' }), v('1.3.0')], installed: { version: '1.3.0' } };
        expect(packageStatus(state([opc]), 'neo-pkg-opcua-client')).toEqual({
            level: 'mute',
            code: 'newerNeedsServer',
            version: '2.0.0',
            minServer: '8.9.0',
            maxServer: undefined,
        });
    });

    test('not installed: says what else the install brings, or that nothing runs here', () => {
        // media is installed at 3.2.0 and has to move to 3.3.2: an update, not an install
        expect(packageStatus(WORLD, 'neo-pkg-dashboard-video')).toEqual({ level: 'info', code: 'alsoChanges', changes: [{ name: 'neo-pkg-media', kind: 'update' }] });
        const ml: PlanPackage = { name: 'neo-pkg-ml-forecast', versions: [v('2.0.0', { minServer: '8.9.0' }), v('1.0.0', { minServer: '8.9.0' })] };
        expect(packageStatus(state([ml]), 'neo-pkg-ml-forecast')).toEqual({ level: 'warn', code: 'noServerFit', minServer: '8.9.0', maxServer: undefined });
    });

    test('a package with no published version says nothing about the server', () => {
        expect(packageStatus(state([{ name: 'neo-pkg-dev-only', versions: [] }]), 'neo-pkg-dev-only')).toEqual({ level: 'ok' });
    });

    test('a healthy package has nothing to say', () => {
        expect(packageStatus(WORLD, 'neo-pkg-player')).toEqual({ level: 'ok' });
    });
});

describe('trying to keep an installed dependency', () => {
    const one = '1.0.0', two = '2.0.0';
    const request = { kind: 'install', name: 'app', version: one } as const;
    const catalog = (deps: Record<string, string> = { player: '*', media: '*', theme: one }) => state([
        { name: 'app', versions: [v(one, { neoDependencies: deps })] },
        { name: 'player', versions: [v(two, { neoDependencies: { media: two } }), v(one)] },
        { name: 'media', installed: { version: one, neoDependencies: { codec: one } }, versions: [v(two)] },
        { name: 'theme', versions: [v(one, { neoDependencies: { player: one } })] },
    ]);

    test.each([
        { deps: { player: '*', media: '*', theme: one }, order: ['player', 'media', 'theme', 'app'] },
        { deps: { theme: one, media: '*', player: '*' }, order: ['player', 'theme', 'media', 'app'] },
    ])('a missing installed dependency cannot veto a working upgrade ($order)', ({ deps, order }) => {
        const input = catalog(deps);
        const before = structuredClone(input);
        const plan = planPackageChange(input, request);
        expect(plan.blocked).toBeUndefined();
        expect(plan.steps.map(s => [s.name, s.to])).toEqual(order.map(name => [name, name === 'media' ? two : one]));
        expect(plan.steps.find(s => s.name === 'media')).toMatchObject({
            kind: 'update', from: one, neededBy: [{ by: 'app', range: '*' }],
        });
        expect(plan.keeps).toEqual([]);
        expect(plan.dependents).toEqual([]);
        expect(input).toEqual(before);
    });

    test('a temporary dependency cycle can be resolved by keeping the installed player and skin', () => {
        const input = state([
            { name: 'app', versions: [v(one, { neoDependencies: { media: one, player: '*' } })] },
            { name: 'media', versions: [v(one, { neoDependencies: { codec: '*' } })] },
            { name: 'codec', versions: [v(one, { neoDependencies: { engine: '*' } })] },
            { name: 'engine', versions: [v('3.0.0', { neoDependencies: { player: two } }), v(two, { neoDependencies: { skin: '*' } })] },
            { name: 'player', installed: { version: one }, versions: [v(two, { neoDependencies: { skin: two } }), v(one)] },
            { name: 'skin', installed: { version: one }, versions: [v(two, { neoDependencies: { media: two, engine: two } }), v(one)] },
        ]);
        const plan = planPackageChange(input, request);
        expect(plan.blocked).toBeUndefined();
        expect(plan.steps.map(s => s.name)).toEqual(['engine', 'codec', 'media', 'app']);
        expect(plan.steps[0].to).toBe(two);
    });

    test('restore a now optional upgrade before trying to replace another installed dependent', () => {
        const input = state([
            { name: 'app', versions: [v(one, { neoDependencies: { base: '*', media: '*', player: '*' } })] },
            { name: 'base', installed: { version: one, neoDependencies: { theme: '*' } }, versions: [v(two, { neoDependencies: { media: two } })] },
            { name: 'media', installed: { version: one }, versions: [v(two, { neoDependencies: { player: two, theme: one } })] },
            { name: 'player', versions: [v('3.0.0', { neoDependencies: { media: two } }), v(two)] },
            { name: 'theme', versions: [v(two)] },
        ]);
        const plan = planPackageChange(input, request);
        expect(plan.blocked).toBeUndefined();
        expect(plan.steps.map(s => [s.name, s.to])).toEqual([['theme', two], ['player', two], ['app', one]]);
    });

    test('a rejected keep leaves no transitive changes or requirements behind', () => {
        const input = catalog();
        input.packages.media.versions = [v(two, { neoDependencies: { engine: '*' } })];
        input.packages.engine = { name: 'engine', installed: { version: one }, versions: [v(two)] };
        input.packages.codec = { name: 'codec', versions: [v(one, { neoDependencies: { engine: two, missing: '*' } })] };
        const plan = planPackageChange(input, request);
        expect(plan.blocked).toBeUndefined();
        expect(plan.steps.map(s => s.name)).toEqual(['player', 'media', 'theme', 'app']);
        expect(plan.keeps).toEqual([{ name: 'engine', version: one, neededBy: [{ by: 'media', range: '*' }] }]);
        expect(plan.dependents).toEqual([]);
    });

    test('a failed keep does not prevent another installed copy from being kept', () => {
        const input = catalog({ player: '*', media: '*', audio: '*', theme: one });
        input.packages.player.versions[0] = v(two, { neoDependencies: { media: two, audio: two } });
        input.packages.audio = { name: 'audio', installed: { version: one }, versions: [v(two)] };
        input.packages.codec = { name: 'codec', installed: { version: '', needsUnread: true }, versions: [v(one)] };
        const plan = planPackageChange(input, request);
        expect(plan.steps.map(s => [s.name, s.to])).toEqual([['player', one], ['media', two], ['theme', one], ['app', one]]);
        expect(plan.keeps).toEqual([{ name: 'audio', version: one, neededBy: [{ by: 'app', range: '*' }] }]);
        expect(plan.unread).toEqual(['codec']);
    });

    test('keeping a version must also pass the reverse check on the requested package', () => {
        const input = catalog();
        input.packages.media.installed = { version: one, neoDependencies: { app: two } };
        const plan = planPackageChange(input, request);
        expect(plan.blocked).toBeUndefined();
        expect(plan.steps.find(s => s.name === 'media')?.to).toBe(two);
    });

    test('a working installed user can rule out the only upgrade', () => {
        const input = catalog();
        input.packages.viewer = { name: 'viewer', installed: { version: one, neoDependencies: { media: one } }, versions: [] };
        expect(planPackageChange(input, request)).toMatchObject({
            steps: [], keeps: [], dependents: [], blocked: { code: 'unknown', name: 'codec', neededBy: [{ by: 'media', range: one }] },
        });
    });

    test('unrelated broken users do not set constraints, but users helped by the upgrade are reported', () => {
        const input = catalog();
        input.packages.old = { name: 'old', installed: { version: one, neoDependencies: { media: '3.0.0' } }, versions: [] };
        input.packages.viewer = { name: 'viewer', installed: { version: one, neoDependencies: { media: two } }, versions: [] };
        const plan = planPackageChange(input, request);
        expect(plan.steps.find(s => s.name === 'media')?.neededBy).toEqual([{ by: 'app', range: '*' }]);
        expect(plan.dependents).toEqual([{ name: 'viewer', version: one, uses: 'media', range: two, ok: true }]);
    });

    test('offline only a local upgrade can replace the installed dependency', () => {
        const input = catalog({ media: '*' });
        input.hub = 'offline';
        const origin = { from: 'local', ref: two } as const;
        input.packages.app.versions[0].origin = { from: 'local', ref: one };
        expect(planPackageChange(input, request)).toMatchObject({
            steps: [], blocked: { code: 'unknown', name: 'codec', hubDown: true },
        });
        input.packages.media.versions = [v(two, { origin, minServer: '9.0.0' })];
        expect(planPackageChange(input, request).steps).toEqual([]);
        input.packages.media.versions = [v(two, { origin })];
        expect(planPackageChange(input, request).steps).toMatchObject([
            { name: 'media', from: one, to: two, origin }, { name: 'app', to: one, origin: { from: 'local', ref: one } },
        ]);
    });

    test('repair cannot install a dependency that needs a different version of the repaired package', () => {
        const input = state([
            { name: 'app', installed: { version: one, neoDependencies: { media: two } }, versions: [v(two)] },
            { name: 'media', versions: [v(two, { neoDependencies: { app: two } })] },
        ]);
        expect(planPackageChange(input, { kind: 'repair', name: 'app' })).toMatchObject({
            steps: [], keeps: [], blocked: { code: 'conflict', name: 'app', requirements: [{ by: 'media', range: two }] },
        });
    });

    test('a failed alternative cannot replace the original failure with its own missing dependency', () => {
        const input = catalog({ media: '*' });
        input.packages.media.versions = [v(two, { neoDependencies: { other: '*' } })];
        expect(planPackageChange(input, request)).toMatchObject({
            steps: [], keeps: [], blocked: { code: 'unknown', name: 'codec', neededBy: [{ by: 'media', range: one }] },
        });
    });
});

describe('planStateFromCatalog', () => {
    test('reads installed copies from the card, and leaves stray directories out', () => {
        const cards = [
            {
                name: 'neo-pkg-a',
                versions: [v('1.0.0')],
                installed_frontend: true,
                installed_version: '1.0.0',
                installed_neoDependencies: { 'neo-pkg-b': '^1' },
                installed_maxServer: '8.9.x',
            },
            { name: 'neo-pkg-b', versions: [v('1.0.0')] },
            { name: 'neo-pkg-a', versions: [], stray: { dir: 'neo-pkg-a-main', removable: true, duplicate: true } },
        ] as unknown as APP_INFO[];
        const s = planStateFromCatalog(cards, '8.7.3', 'offline');
        expect(s.hub).toBe('offline');
        expect(s.packages['neo-pkg-a'].installed).toEqual({
            version: '1.0.0',
            minServer: undefined,
            maxServer: '8.9.x',
            neoDependencies: { 'neo-pkg-b': '^1' },
            invalid: undefined,
        });
        expect(s.packages['neo-pkg-b'].installed).toBeUndefined();
    });
});

// The hub has been asked and has said nothing yet: what this server has is known, what
// only the hub could have is not.
describe('the hub has not answered yet', () => {
    const local = (version: string, extra: Partial<PkgVersionInfo> = {}) => v(version, { origin: { from: 'local', ref: version }, ...extra });
    const waiting = (...packages: PlanPackage[]) => state(packages, { hub: 'waiting' });
    const APP: PlanPackage = { name: 'neo-pkg-app', versions: [local('2.0.0', { neoDependencies: { 'neo-pkg-core': '^2.0.0' } }), local('1.0.0')] };

    test('a needed package this server does not have, or not in range, is being looked for — with who needs it', () => {
        const lookingFor = { code: 'waiting', name: 'neo-pkg-core', neededBy: [{ by: 'neo-pkg-app', range: '^2.0.0' }] };
        const install = { kind: 'install', name: 'neo-pkg-app', version: '2.0.0' } as const;
        expect(planPackageChange(waiting(APP), install).blocked).toEqual(lookingFor);
        const core: PlanPackage = { name: 'neo-pkg-core', versions: [local('1.0.0')] };
        expect(planPackageChange(waiting(APP, core), install).blocked).toEqual(lookingFor);
    });

    test('the default stays the newest version: an answer that is not in yet is no reason to step down', () => {
        expect(defaultTarget(waiting(APP), 'install', 'neo-pkg-app')).toBe('2.0.0');
        expect(defaultTarget(state([APP]), 'install', 'neo-pkg-app')).toBe('1.0.0');
    });

    test('what the hub cannot change is decided now', () => {
        const tooNew: PlanPackage = { name: 'neo-pkg-x', versions: [local('1.0.0', { minServer: '9.0.0' })] };
        expect(planPackageChange(waiting(tooNew), { kind: 'install', name: 'neo-pkg-x', version: '1.0.0' }).blocked).toMatchObject({ code: 'server', fit: 'below' });
        const media = { ...MEDIA, versions: [local('3.4.1')] };
        expect(planPackageChange(waiting(media, PLAYER), { kind: 'update', name: 'neo-pkg-media', version: '3.4.1' }).blocked).toMatchObject({ code: 'breaks' });
        expect(planPackageChange(waiting(media, PLAYER), { kind: 'uninstall', name: 'neo-pkg-media' }).dependents).toMatchObject([{ name: 'neo-pkg-player', ok: false }]);
    });

    test('a card says nothing it might have to take back — but what is wrong with an installed package, it says', () => {
        const nothingFits: PlanPackage = { name: 'neo-pkg-x', versions: [local('1.0.0', { minServer: '9.0.0' })] };
        expect(packageStatus(waiting(APP), 'neo-pkg-app')).toEqual({ level: 'ok' });
        expect(packageStatus(waiting(nothingFits), 'neo-pkg-x')).toEqual({ level: 'ok' });
        const needs: PlanPackage = { name: 'neo-pkg-y', versions: [], installed: { version: '1.0.0', neoDependencies: { 'neo-pkg-core': '^2.0.0' } } };
        expect(packageStatus(waiting(needs), 'neo-pkg-y')).toMatchObject({ level: 'err', code: 'depMissing', dep: 'neo-pkg-core', blocked: { code: 'waiting' } });
    });
});

describe('a version is looked up by what it is, and asked for as its source spells it', () => {
    const TAGGED: PlanPackage = {
        name: 'neo-pkg-t',
        repo: 'machbase/neo-pkg-t',
        versions: [v('1.1.0', { origin: { from: 'hub', ref: 'v1.1.0' } }), v('1.0.0', { origin: { from: 'local', ref: '1.0.0' } })],
    };

    test.each(['1.1.0', 'v1.1.0'])('asked for %s: the listed version, by its tag', (version) => {
        const [step] = planPackageChange(state([TAGGED]), { kind: 'install', name: 'neo-pkg-t', version }).steps;
        expect(step).toMatchObject({ to: '1.1.0', origin: { from: 'hub', ref: 'v1.1.0' } });
    });

    test.each([
        // the release is spelled v1.1.0: there is no 1.1.0 to download
        ['the hub lists it', '1.1.0', { to: '1.1.0', origin: { from: 'hub', ref: 'v1.1.0' } }],
        ['an archive has that version', 'v1.0.0', { to: '1.0.0', origin: { from: 'local', ref: '1.0.0' } }],
    ])('a typed tag that is a listed version is that version, from where it is: %s', (_, tag, step) => {
        const plan = planPackageChange(state([TAGGED]), { kind: 'install', name: 'neo-pkg-t', tag });
        expect(plan.steps[0]).toMatchObject(step);
        expect(plan.unlisted).toBeUndefined();
    });

    test.each([
        ['v1.2.0-dev', '1.2.0-dev'],
        ['main', 'main'],
    ])('a typed tag nobody lists goes to GitHub exactly as typed, and the plan says nothing is known of it: %s', (tag, to) => {
        const plan = planPackageChange(state([TAGGED]), { kind: 'install', name: 'neo-pkg-t', tag });
        expect(plan).toMatchObject({ target: { name: 'neo-pkg-t', version: to }, unlisted: true });
        expect(plan.steps[0]).toMatchObject({ to, origin: { from: 'hub', ref: tag }, repo: 'machbase/neo-pkg-t' });
        expect(planPackageChange(state([TAGGED], { hub: 'offline' }), { kind: 'install', name: 'neo-pkg-t', tag }).blocked).toMatchObject({ code: 'offline' });
    });

    test('what is known of the version still holds for a typed tag of it', () => {
        const needs: PlanPackage = { ...TAGGED, versions: [v('1.0.0', { origin: { from: 'local', ref: '1.0.0' }, minServer: '9.0.0' })] };
        expect(planPackageChange(state([needs]), { kind: 'install', name: 'neo-pkg-t', tag: 'v1.0.0' }).blocked).toMatchObject({ code: 'server' });
    });

    // Only the hub says where a package lives on GitHub, so an archive's package has no
    // repository to take a tag from until the hub has been heard.
    test('a typed tag needs a repository to take it from', () => {
        const archived = { ...TAGGED, repo: undefined };
        const request = { kind: 'install', name: 'neo-pkg-t', tag: 'v1.5.0' } as const;
        expect(planPackageChange(state([archived], { hub: 'waiting' }), request).blocked).toMatchObject({ code: 'waiting', version: '1.5.0' });
        expect(planPackageChange(state([archived]), request).blocked).toMatchObject({ code: 'unknown', version: '1.5.0' });
    });

    test('a version no longer listed is not taken for a tag', () => {
        const gone = { kind: 'install', name: 'neo-pkg-t', version: '0.9.0' } as const;
        expect(planPackageChange(state([TAGGED]), gone).blocked).toMatchObject({ code: 'unknown', version: '0.9.0' });
        expect(planPackageChange(state([TAGGED], { hub: 'waiting' }), gone).blocked).toMatchObject({ code: 'waiting' });
    });
});

test("the catalog's own card is the word on a package; a component's copy only stands in for one it has not", () => {
    const old = { name: 'neo-pkg-a', versions: [v('1.0.0')] } as APP_INFO;
    const catalog = planStateFromCatalog([{ ...old, versions: [v('2.0.0'), v('1.0.0')] }], '8.7.3', 'online');
    expect(planStateWith(catalog, old).packages['neo-pkg-a'].versions).toHaveLength(2);
    expect(planStateWith(planStateFromCatalog([], '8.7.3', 'waiting'), old).packages['neo-pkg-a'].versions).toHaveLength(1);
});

// issue #1587 — an installed package whose package.json cannot be read: its version and
// what it needs are not known, and that is not the same as "none".
describe('an installed package that cannot be read', () => {
    const LOST: PlanPackage = { name: 'neo-pkg-lost', versions: [v('2.0.0'), v('1.0.0')], installed: { version: '', invalid: 'the server did not return it', needsUnread: true } };

    test('an uninstall names it: it may need the one being removed', () => {
        const a: PlanPackage = { name: 'neo-pkg-a', versions: [], installed: { version: '1.0.0' } };
        const plan = planPackageChange(state([a, LOST]), { kind: 'uninstall', name: 'neo-pkg-a' });
        expect(plan.unread).toEqual(['neo-pkg-lost']);
        expect(plan.steps).toHaveLength(1);
        // it can be removed itself
        expect(planPackageChange(state([a, LOST]), { kind: 'uninstall', name: 'neo-pkg-lost' }).blocked).toBeUndefined();
    });

    test('one that was read is not named, whatever else is wrong with it', () => {
        const card = (name: string, manifest: PkgManifest) => ({ name, versions: [], installed_frontend: true, installed_version: '1.0.0', ...installedMeta(manifest) } as unknown as APP_INFO);
        const unreadWith = (manifest: PkgManifest) =>
            planPackageChange(planStateFromCatalog([card('neo-pkg-a', {}), card('neo-pkg-b', manifest)], '8.7.3', 'online'), { kind: 'uninstall', name: 'neo-pkg-a' }).unread;
        expect(unreadWith({ maxServerVersion: '<9' } as PkgManifest)).toBeUndefined();
        expect(unreadWith({ neoDependencies: ['neo-pkg-a'] } as unknown as PkgManifest)).toEqual(['neo-pkg-b']);
        expect(unreadWith({ maxServerVersion: '<9', neoDependencies: ['neo-pkg-a'] } as unknown as PkgManifest)).toEqual(['neo-pkg-b']);
    });

    test('an update names it too; an install of something new does not', () => {
        const a: PlanPackage = { name: 'neo-pkg-a', versions: [v('2.0.0')], installed: { version: '1.0.0' } };
        const b: PlanPackage = { name: 'neo-pkg-b', versions: [v('1.0.0')] };
        expect(planPackageChange(state([a, b, LOST]), { kind: 'update', name: 'neo-pkg-a' }).unread).toEqual(['neo-pkg-lost']);
        expect(planPackageChange(state([a, b, LOST]), { kind: 'install', name: 'neo-pkg-b' }).unread).toBeUndefined();
        // installing b moves a: that is an update of a
        const needsA: PlanPackage = { ...b, versions: [v('1.0.0', { neoDependencies: { 'neo-pkg-a': '^2.0.0' } })] };
        expect(planPackageChange(state([a, needsA, LOST]), { kind: 'install', name: 'neo-pkg-b' }).unread).toEqual(['neo-pkg-lost']);
    });

    test('no update of it, asked for or pulled in: it could take it back a version', () => {
        const app: PlanPackage = { name: 'neo-pkg-app', versions: [v('1.0.0', { neoDependencies: { 'neo-pkg-lost': '^1.0.0' } })] };
        expect(planPackageChange(state([LOST]), { kind: 'update', name: 'neo-pkg-lost', version: '1.0.0' }).blocked).toEqual({ code: 'unread', name: 'neo-pkg-lost' });
        expect(planPackageChange(state([LOST, app]), { kind: 'install', name: 'neo-pkg-app' }).blocked).toEqual({ code: 'unread', name: 'neo-pkg-lost' });
    });

    test('a package that needs it is not called broken', () => {
        const app: PlanPackage = { name: 'neo-pkg-app', versions: [], installed: { version: '1.0.0', neoDependencies: { 'neo-pkg-lost': '^1.0.0' } } };
        expect(packageStatus(state([LOST, app]), 'neo-pkg-app')).toEqual({ level: 'ok' });
    });
});

test('every package that is needed and nowhere is named at once', () => {
    const app: PlanPackage = { name: 'neo-pkg-app', versions: [v('1.0.0', { neoDependencies: { 'neo-pkg-x': '^1.0.0', 'neo-pkg-y': '^2.0.0' } })] };
    expect(planPackageChange(state([app]), { kind: 'install', name: 'neo-pkg-app' }).blocked).toEqual({
        code: 'unknown',
        name: 'neo-pkg-x',
        neededBy: [{ by: 'neo-pkg-app', range: '^1.0.0' }],
        also: [{ name: 'neo-pkg-y', neededBy: [{ by: 'neo-pkg-app', range: '^2.0.0' }] }],
    });
});

test('two archives of one version hide it: the refusal names them', () => {
    const app = { name: 'neo-pkg-app', versions: [v('1.0.0', { neoDependencies: { 'neo-pkg-x': '^1.0.0' } })] } as APP_INFO;
    const warnings = ['a.zip', 'b.zip'].map((archive) => ({ archive, error: 'duplicate', duplicateOf: 'neo-pkg-x' }));
    const plan = planPackageChange(planStateFromCatalog([app], '8.7.3', 'online', warnings), { kind: 'install', name: 'neo-pkg-app' });
    expect(plan.blocked).toMatchObject({ code: 'unknown', name: 'neo-pkg-x', duplicates: ['a.zip', 'b.zip'] });
});

describe('job recovery takes precedence over version checks', () => {
    test('checks the last dependency even when the chain needs more than 64 selections', () => {
        const chain = Array.from({ length: 66 }, (_, i) => ({
            name: `lib${i}`, versions: [v('1.0.0', { neoDependencies: { [`lib${i + 1}`]: '*' } })],
        }));
        const input = state([...chain, { name: 'lib66', versions: [], pendingJob: true }]);
        const plan = planPackageChange(input, { kind: 'install', name: 'lib0', version: '1.0.0' });
        expect(plan).toMatchObject({ steps: [], blocked: { code: 'pendingJob', name: 'lib66' } });
    });

    test('a pending dependency cannot force the upgrades that would remove it', () => {
        const one = '1.0.0', two = '2.0.0';
        const input = state([
            { name: 'app', versions: [v(one, { neoDependencies: { player: '*', media: '*' } })] },
            { name: 'player', installed: { version: one, neoDependencies: { codec: one } }, versions: [v(two)] },
            { name: 'media', installed: { version: one }, versions: [v(two, { neoDependencies: { player: two } })] },
            { name: 'codec', installed: { version: one, neoDependencies: { media: two } }, pendingJob: true, versions: [] },
        ]);
        const plan = planPackageChange(input, { kind: 'install', name: 'app', version: one });
        expect(plan).toMatchObject({ steps: [], blocked: { code: 'pendingJob', name: 'codec' } });
    });

    test.each(['B first', 'C first'])('ignores a pending job dropped by the final upgrade plan (%s)', order => {
        const deps = order === 'B first' ? { B: '>=1.0.0', C: '1.0.0' } : { C: '1.0.0', B: '>=1.0.0' };
        const packages: PlanPackage[] = [
            { name: 'A', versions: [v('1.0.0', { neoDependencies: deps })] },
            { name: 'B', installed: { version: '1.0.0', neoDependencies: { D: '1.0.0' } }, versions: [v('2.0.0')] },
            { name: 'C', versions: [v('1.0.0', { neoDependencies: { B: '2.0.0' } })] },
            { name: 'D', installed: { version: '1.0.0' }, pendingJob: true, versions: [] },
        ];
        const request = { kind: 'install' as const, name: 'A' };
        const plan = planPackageChange(state(packages), request);
        expect(plan.blocked).toBeUndefined();
        expect(plan.steps.map(s => s.name)).toEqual(['B', 'C', 'A']);
        expect(plan.keeps).toEqual([]);
        packages[1].versions = [v('2.0.0', { neoDependencies: { D: '1.0.0' } })];
        expect(planPackageChange(state(packages), request).blocked).toEqual({ code: 'pendingJob', name: 'D' });
    });

    const pending = { installName: MEDIA.name, corrupt: true, reason: 'incomplete' };
    const cards = (version?: string) => [
        { name: MEDIA.name, versions: MEDIA.versions, installed_frontend: !!version, installed_version: version, pendingJob: pending },
        { name: VIDEO.name, versions: VIDEO.versions },
    ] as APP_INFO[];
    test.each([undefined, '3.2.0', '3.3.2'])('blocks a dependency at %s before install, update or keep', version => {
        const input = planStateFromCatalog(cards(version), '8.7.3', 'online');
        const plan = planPackageChange(input, { kind: 'install', name: VIDEO.name, version: '1.2.0' });
        expect(plan).toMatchObject({ steps: [], blocked: { code: 'pendingJob', name: MEDIA.name } });
    });
    test.each(['update', 'uninstall', 'repair'] as const)('an older detail tab cannot remove the %s guard', kind => {
        const input = planStateFromCatalog(cards('3.2.0'), '8.7.3', 'online');
        const stale = { ...cards('3.2.0')[0], pendingJob: undefined };
        const plan = planPackageChange(planStateWith(input, stale), { kind, name: MEDIA.name });
        expect(plan).toMatchObject({ steps: [], blocked: { code: 'pendingJob', name: MEDIA.name } });
    });
});

test('retry selects the installed build even when a different build with equal SemVer precedence comes first', () => {
    const name = 'notes', version = '2.0.0+linux';
    const versions = [v('2.0.0+windows', { origin: { from: 'local', ref: '2.0.0+windows' } })];
    const input = state([{ name, installed: { version }, unpublished: true, versions }]);
    const retry = { kind: 'update' as const, name, version, retryPublication: true };
    expect(planPackageChange(input, retry).steps).toEqual([]);
    expect(planPackageChange(input, { ...retry, version: versions[0].version }).steps).toEqual([]);
    versions.push(v(version, { origin: { from: 'hub', ref: 'v' + version } }));
    expect(planPackageChange(input, retry).steps).toMatchObject([{ to: version, origin: { from: 'hub', ref: 'v' + version } }]);
    versions[1] = v(version, { origin: { from: 'local', ref: version } });
    expect(planPackageChange({ ...input, hub: 'offline' }, retry).steps).toMatchObject([{ to: version, origin: { from: 'local' } }]);
    expect(planPackageChange(input, { ...retry, retryPublication: false }).blocked?.code).toBe('notNewer');
});

test('only an explicit retry of a withdrawn, available release may update in place', () => {
    const name = 'notes';
    const versions = [v('2.0.0', { neoDependencies: { helper: '^1.0.0' } }), v('1.0.0')];
    const notes = { name, versions, installed_frontend: true, installed_version: '2.0.0', installed_unpublished: true };
    const state = planStateFromCatalog([notes, { name: 'helper', versions: [v('1.0.0')] }] as APP_INFO[], '8.9.0', 'online');
    const retry = { kind: 'update' as const, name, version: '2.0.0', retryPublication: true };
    expect(planPackageChange(state, retry).steps).toMatchObject([
        { kind: 'install', name: 'helper' }, { kind: 'update', name, from: '2.0.0', to: '2.0.0', origin: { from: 'hub' } },
    ]);
    expect(planPackageChange(state, { ...retry, retryPublication: false }).blocked?.code).toBe('notNewer');
    expect(planPackageChange(state, { ...retry, version: '1.0.0' }).blocked?.code).toBe('notNewer');
    expect(planPackageChange({ ...state, hub: 'offline' }, retry).blocked).toBeDefined();
    state.packages.notes.unpublished = false;
    expect(planPackageChange(state, retry).blocked?.code).toBe('notNewer');
});
