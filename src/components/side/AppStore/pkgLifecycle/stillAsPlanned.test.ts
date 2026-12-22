// issue #1587 — right before a run the server is read again and the same request planned
// again. The planner, the catalog's order (`rebuildCatalog`) and the comparison are the
// real ones; only what the server holds is handed in.

import { snapshot_UNSTABLE, type RecoilState } from 'recoil';
import { gCatalogStatus, gServerVersion } from '@/recoil/appStore';
import { buildCatalog } from '../catalog';
import { planPackageChange, planStateFromCatalog, type PlanRequest } from '../pkgPlan';
import { stillAsPlanned, type Redo } from './stillAsPlanned';

jest.mock('../catalog', () => ({ buildCatalog: jest.fn() }));
jest.mock('@/api/repository/onpremCatalog', () => ({ invalidateLocalArchiveCache: jest.fn() }));

type Card = Record<string, any>;
const zip = (version: string, extra: object = {}) => ({ version, minServer: '', origin: { from: 'local', ref: version }, ...extra });
const hub = (version: string) => ({ version, minServer: '', origin: { from: 'hub', ref: `v${version}` } });
const pkg = (name: string, versions: object[], installed?: string, needs?: Record<string, string>): Card => ({
    name,
    github: { full_name: `machbase/${name}` },
    versions,
    ...(installed === undefined ? {} : { installed_frontend: true, installed_version: installed, installed_neoDependencies: needs }),
});
const app = (needs = '^1.0.0', extra: object = {}) => pkg('app', [zip('1.0.0', { neoDependencies: { media: needs }, ...extra })]);
const MEDIA = [zip('2.0.0'), zip('1.0.0')];

let atoms: Record<string, any>;
const set = <T>(state: RecoilState<T>, value: T | ((prev: T) => T)) => {
    const prev = state.key in atoms ? atoms[state.key] : snapshot_UNSTABLE().getLoadable(state).contents;
    atoms[state.key] = typeof value === 'function' ? (value as (p: T) => T)(prev) : value;
};
beforeEach(() => {
    atoms = { [gCatalogStatus.key]: { mode: 'online' }, [gServerVersion.key]: '8.7.3' };
});

/** `request` was planned on `before`; the server now holds `after`. */
const look = (request: PlanRequest, before: Card[], after: Card[], opts: { local?: object; redo?: Redo; steps?: string[]; card?: any } = {}) => {
    const plan = planPackageChange(planStateFromCatalog(before as any, '8.7.3', 'online'), request);
    expect(plan.blocked).toBeUndefined();
    if (opts.steps) plan.steps = plan.steps.filter((s) => opts.steps?.includes(s.name));
    (buildCatalog as jest.Mock).mockImplementation(async ({ onLocal }) => {
        onLocal({ all: after, otherHubList: false, scanWarnings: [], archivesRead: true, ...opts.local });
        return new Promise(() => {}); // the hub is never waited for
    });
    return stillAsPlanned(set, plan, { card: opts.card, redo: opts.redo });
};
const INSTALL: PlanRequest = { kind: 'install', name: 'app' };
const REMOVE: PlanRequest = { kind: 'uninstall', name: 'media' };
const REPAIR: PlanRequest = { kind: 'repair', name: 'app' };
const broken = (needs = '^1.0.0', version = '1.0.0') => pkg('app', [], version, { media: needs });

test.each<[string, PlanRequest, Card[], Card[]]>([
    ['nothing changed', INSTALL, [app(), pkg('media', MEDIA)], [app(), pkg('media', MEDIA)]],
    ['another package came', INSTALL, [app(), pkg('media', MEDIA)], [app(), pkg('media', MEDIA), pkg('other', [], '1.0.0')]],
    ['a package that used it is gone', REMOVE, [pkg('media', [], '1.0.0'), broken()], [pkg('media', [], '1.0.0')]],
    ['another version of a dependency, which fits as well', INSTALL, [app(), pkg('media', MEDIA, '1.0.0')], [app(), pkg('media', MEDIA, '1.0.5')]],
])('%s: it runs', async (_, request, before, after) => {
    expect(await look(request, before, after)).toEqual({ now: 'yes', there: undefined });
});

test.each<[string, PlanRequest, Card[], Card[]]>([
    ['a package that needs the one to remove was installed', REMOVE, [pkg('media', [], '1.0.0')], [pkg('media', [], '1.0.0'), broken()]],
    ['a package the update would break was installed', { kind: 'update', name: 'media' }, [pkg('media', MEDIA, '1.0.0')], [pkg('media', MEDIA, '1.0.0'), broken()]],
    ['it was updated already', { kind: 'update', name: 'media' }, [pkg('media', MEDIA, '1.0.0')], [pkg('media', MEDIA, '2.0.0')]],
    ['it is installed now', INSTALL, [app(), pkg('media', MEDIA)], [{ ...app(), ...broken(), versions: app().versions }, pkg('media', MEDIA, '1.0.0')]],
    ['a dependency it counted on is gone', INSTALL, [app(), pkg('media', MEDIA, '1.0.0')], [app(), pkg('media', MEDIA)]],
    ['the package to repair needs something else now', REPAIR, [broken(), pkg('media', MEDIA)], [broken('^2.0.0', '2.0.0'), pkg('media', MEDIA)]],
    ['the package to repair is gone', REPAIR, [broken(), pkg('media', MEDIA)], [pkg('media', MEDIA)]],
    ['the archive was replaced: the same version needs more', INSTALL, [pkg('app', [zip('1.0.0')]), pkg('media', MEDIA)], [app(), pkg('media', MEDIA)]],
    ['the archive was replaced: not for this server any more', INSTALL, [app(), pkg('media', MEDIA)], [app('^1.0.0', { minServer: '9.0.0' }), pkg('media', MEDIA)]],
    ['the archive is gone: the same version would come from GitHub', INSTALL, [pkg('app', [zip('1.0.0')])], [pkg('app', [hub('1.0.0')])]],
])('%s: it does not', async (_, request, before, after) => {
    expect(await look(request, before, after)).toEqual({ now: 'changed' });
});

test('what was not read is not "the same" and not "changed" either', async () => {
    const all = [app(), pkg('media', MEDIA)];
    expect(await look(INSTALL, all, all, { local: { serverError: 'x' } })).toEqual({ now: 'unread' });
    expect(await look(INSTALL, all, [], { local: { archivesRead: false } })).toEqual({ now: 'unread' });
    // nothing of it comes out of an archive
    expect(await look(REMOVE, [pkg('media', [], '1.0.0')], [pkg('media', [], '1.0.0')], { local: { archivesRead: false } })).toMatchObject({ now: 'yes' });
    (buildCatalog as jest.Mock).mockRejectedValue(new Error('x'));
    expect(await stillAsPlanned(set, planPackageChange(planStateFromCatalog(all as any, '8.7.3', 'online'), INSTALL))).toEqual({ now: 'unread' });
});

describe('a Retry', () => {
    const before = [app(), pkg('media', MEDIA)];
    const redo = { name: 'app' };
    const steps = ['app']; // media was done before app failed

    test('what the failed attempt left behind is copied over, not taken for an install', async () => {
        const half = { ...app(), installed_frontend: true, installed_version: '1.0.0' };
        expect(await look(INSTALL, before, [half, pkg('media', MEDIA, '1.0.0')], { redo, steps })).toEqual({ now: 'yes', there: '1.0.0' });
        const unreadable = { ...app(), installed_frontend: true, installed_version: '' };
        expect(await look(INSTALL, before, [unreadable, pkg('media', MEDIA, '1.0.0')], { redo, steps })).toEqual({ now: 'yes', there: '' });
        expect(await look(INSTALL, before, [app(), pkg('media', MEDIA, '1.0.0')], { redo, steps })).toEqual({ now: 'yes', there: undefined });
    });

    test('a dependency that was done is gone again', async () => {
        expect(await look(INSTALL, before, [app(), pkg('media', MEDIA)], { redo, steps })).toEqual({ now: 'changed' });
    });

    test('someone put a newer one there', async () => {
        const newer = { ...app(), installed_frontend: true, installed_version: '3.0.0' };
        expect(await look(INSTALL, before, [newer, pkg('media', MEDIA, '1.0.0')], { redo, steps })).toEqual({ now: 'changed' });
    });

    test('a failed update is still the update it was', async () => {
        const was = [pkg('media', MEDIA, '1.0.0')];
        const half = [pkg('media', MEDIA, '2.0.0')];
        expect(await look({ kind: 'update', name: 'media' }, was, half, { redo: { name: 'media', before: { version: '1.0.0' } } })).toEqual({ now: 'yes', there: '2.0.0' });
    });
});
