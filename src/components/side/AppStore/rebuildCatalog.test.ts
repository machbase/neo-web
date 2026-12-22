// issue #1587 — builds overlap; only the one started last may write, and only it decides
// what "what the hub said last" is. `buildCatalog` is handed out by hand here: its two
// landings come when the test says so.

import { snapshot_UNSTABLE, type RecoilState } from 'recoil';
import { gCatalogAll, gCatalogScanWarnings, gCatalogStatus } from '@/recoil/appStore';
import { buildCatalog, type BuildCatalogOptions } from './catalog';
import { rebuildCatalog, resetCatalogRebuild } from './rebuildCatalog';

jest.mock('./catalog', () => ({ buildCatalog: jest.fn() }));

const mockBuild = buildCatalog as jest.Mock;
/** Every build asked for, in order: what it was given, and how to end it. */
let builds: { options: BuildCatalogOptions; end: (r: object) => Promise<void>; fail: () => Promise<void> }[] = [];
let atoms: Record<string, any>;
const set = <T,>(state: RecoilState<T>, value: T | ((prev: T) => T)) => {
    const prev = atoms[state.key] ?? snapshot_UNSTABLE().getLoadable(state).contents;
    atoms[state.key] = typeof value === 'function' ? (value as (p: T) => T)(prev) : value;
};
const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
};
const card = (name: string) => ({ name }) as any;
const local = (all: string[], over: object = {}) => ({ all: all.map(card), otherHubList: false, scanWarnings: [], ...over }) as any;
const result = (all: string[], over: object = {}) => ({ all: all.map(card), hub: { url: 'u', pkgs: [card('hub')] }, mode: 'online', scanWarnings: [], lastSyncAt: 1, ...over });
const names = () => (atoms.gCatalogAll ?? []).map((c: any) => c.name);
const status = () => atoms.gCatalogStatus;

beforeEach(() => {
    builds = [];
    atoms = {};
    resetCatalogRebuild();
    mockBuild.mockImplementation(
        (options) =>
            new Promise((resolve, reject) => {
                builds.push({ options, end: async (r) => (resolve(r), flush()), fail: async () => (reject(new Error('x')), flush()) });
            })
    );
});

test('the older build writes nothing once a newer one has started — not its first landing, not its last', async () => {
    rebuildCatalog(set);
    rebuildCatalog(set);
    builds[1].options.onLocal?.(local(['new']));
    builds[0].options.onLocal?.(local(['old'], { scanWarnings: [{ archive: 'x.zip', error: 'e' }] }));
    expect(names()).toEqual(['new']);
    expect(atoms.gCatalogScanWarnings).toEqual([]);
    await builds[1].end(result(['newest']));
    await builds[0].end(result(['oldest'], { mode: 'offline', hub: undefined }));
    expect(names()).toEqual(['newest']);
    expect(status().mode).toBe('online');
});

test('…but whoever waits for it is told: its local part has landed, and the hub did or did not answer', async () => {
    const older = rebuildCatalog(set);
    rebuildCatalog(set);
    builds[0].options.onLocal?.(local([]));
    await older.local;
    await builds[0].end(result([], { hub: undefined, mode: 'offline' }));
    expect(await older.done).toBe(false);
});

test('what the hub said last goes into the next build; a build it did not answer takes it back out', async () => {
    rebuildCatalog(set);
    await builds[0].end(result([]));
    rebuildCatalog(set);
    expect(builds[1].options.lastHub).toMatchObject({ url: 'u' });
    await builds[1].end(result([], { hub: undefined, mode: 'offline' }));
    rebuildCatalog(set);
    expect(builds[2].options.lastHub).toBeUndefined();
});

test("a rebuild keeps the last verdict until it has a new one — unless that was the other list's", async () => {
    rebuildCatalog(set);
    await builds[0].end(result([], { hub: undefined, mode: 'offline', hubError: 'down' }));
    rebuildCatalog(set);
    builds[1].options.onLocal?.(local([]));
    expect(status()).toMatchObject({ mode: 'offline', hubError: 'down' });
    rebuildCatalog(set);
    builds[2].options.onLocal?.(local([], { otherHubList: true }));
    expect(status()).toEqual({ mode: 'waiting', serverError: undefined });
});

test('what is installed could not be read: the list stays as it was, and it says why and since when', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(1000);
    rebuildCatalog(set);
    await builds[0].end(result(['neo-pkg-a']));
    (Date.now as jest.Mock).mockReturnValue(9000);
    rebuildCatalog(set);
    builds[1].options.onLocal?.(local([], { serverError: 'no' }));
    expect(names()).toEqual(['neo-pkg-a']);
    await builds[1].end(result(['only-the-hub'], { serverError: 'no' }));
    expect(names()).toEqual(['neo-pkg-a']);
    expect(status()).toMatchObject({ serverError: 'no', serverReadAt: 1000 });
    rebuildCatalog(set);
    await builds[2].end(result(['neo-pkg-b']));
    expect(names()).toEqual(['neo-pkg-b']);
    expect(status()).toMatchObject({ serverError: undefined, serverReadAt: 9000 });
    (Date.now as jest.Mock).mockRestore();
});

test('a build that blows up leaves the screen alone and nobody waiting', async () => {
    const { local: landed, done } = rebuildCatalog(set);
    await builds[0].fail();
    await landed;
    expect(await done).toBe(false);
    expect([gCatalogAll, gCatalogScanWarnings, gCatalogStatus].map((a) => atoms[a.key])).toEqual([undefined, undefined, undefined]);
});
