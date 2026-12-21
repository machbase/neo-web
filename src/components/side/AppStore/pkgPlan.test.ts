// issue #1587 — the install plan, driven by plain tables. Server 8.7.3 throughout
// unless a test says otherwise. The catalog is the design's example: media 3.2.0 is
// installed, player 2.1.0 uses media >=3.2.0 <3.4.0, and dashboard-video 1.2.0 needs
// media ^3.3.0.

import type { APP_INFO } from '@/api/repository/appStore';
import type { PkgVersionInfo } from '@/utils/version/utils';
import { defaultTarget, packageStatus, planPackageChange, planStateFromCatalog, type PlanPackage, type PlanState } from './pkgPlan';

const v = (version: string, extra: Partial<PkgVersionInfo> = {}): PkgVersionInfo => ({ version, minServer: '', source: 'hub', ...extra });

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
    versions: [
        v('1.3.0', { minServer: '8.9.0', neoDependencies: { 'neo-pkg-media': '^3.5.0' } }),
        v('1.2.0', { minServer: '8.7.0', maxServer: '8.9.x', neoDependencies: { 'neo-pkg-media': '^3.3.0' } }),
        v('1.1.0', { minServer: '8.5.4', neoDependencies: { 'neo-pkg-media': '~3.2.0' } }),
        v('0.9.0', { neoDependencies: { 'neo-pkg-media': '^2.0.0' } }),
    ],
};

const state = (packages: PlanPackage[], extra: Partial<PlanState> = {}): PlanState => ({
    serverVersion: '8.7.3-snapshot',
    online: true,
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

    test('a dependency nobody publishes is refused with who needs it', () => {
        const x: PlanPackage = { name: 'neo-pkg-x', versions: [v('1.0.0', { neoDependencies: { 'neo-pkg-ghost': '^1.0.0' } })] };
        expect(planPackageChange(state([x]), { kind: 'install', name: 'neo-pkg-x' }).blocked).toEqual({
            code: 'unknown',
            name: 'neo-pkg-ghost',
            neededBy: [{ by: 'neo-pkg-x', range: '^1.0.0' }],
        });
    });

    test('offline, a dependency only the hub has cannot be used; one in the server archive can', () => {
        const x: PlanPackage = { name: 'neo-pkg-x', versions: [v('1.0.0', { source: 'local', neoDependencies: { 'neo-pkg-media': '^3.3.0' } })] };
        const offline = state([MEDIA, x], { online: false });
        expect(planPackageChange(offline, { kind: 'install', name: 'neo-pkg-x' }).blocked).toMatchObject({
            code: 'conflict',
            name: 'neo-pkg-media',
            offlineExcluded: ['3.4.1', '3.3.2'],
        });

        // A version found only in the server's archive is used exactly like a hub one.
        const media = { ...MEDIA, versions: [...MEDIA.versions.filter((r) => r.version !== '3.3.2'), v('3.3.2', { source: 'local' })] };
        const plan = planPackageChange(state([media, x], { online: false }), { kind: 'install', name: 'neo-pkg-x' });
        expect(plan.blocked).toBeUndefined();
        expect(plan.steps[0]).toMatchObject({ name: 'neo-pkg-media', to: '3.3.2', source: 'local' });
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
        const plan = planPackageChange(WORLD, { kind: 'install', name: 'neo-pkg-dashboard-video', version: '1.2.1-dev' });
        expect(plan.blocked).toBeUndefined();
        expect(plan.steps).toEqual([
            { name: 'neo-pkg-dashboard-video', kind: 'install', from: undefined, to: '1.2.1-dev', source: undefined, reason: 'requested', neededBy: [] },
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
        const st = packageStatus(state([needs], { online: false }), 'neo-pkg-needshub');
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
        const s = planStateFromCatalog(cards, '8.7.3', false);
        expect(s.online).toBe(false);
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
