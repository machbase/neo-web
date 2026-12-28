import { invalidateRequestSession } from '@/api/core/requestSession';
import { discoverManagedPackages } from '@/extensions/discovery';
import { buildCatalog, mergeVersions, resetCatalogSyncTime } from './catalog';
import { searchPkgs } from './catalogSearch';
import { fetchPkgHubList, type APP_INFO } from '@/api/repository/appStore';
import { fetchLocalCatalog, type LocalCatalog } from '@/api/repository/onpremCatalog';
import { getFiles } from '@/api/repository/fileTree';
import { readManifest } from './pkgLifecycle';
import type { PkgVersionInfo } from '@/utils/version/utils';

// Only the three source legs are stubbed; the merge and the search run for real.
jest.mock('@/api/repository/appStore', () => ({
    ...jest.requireActual('@/api/repository/appStore'),
    fetchPkgHubList: jest.fn(),
}));
jest.mock('@/api/repository/onpremCatalog', () => ({
    ...jest.requireActual('@/api/repository/onpremCatalog'),
    fetchLocalCatalog: jest.fn(),
}));
jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn() }));
jest.mock('@/api/repository/api', () => ({ getFileList: jest.fn() }));
jest.mock('@/extensions/discovery', () => ({ discoverManagedPackages: jest.fn(async () => new Map()) }));
jest.mock('./pkgLifecycle', () => ({ readManifest: jest.fn() }));

const mockHub = fetchPkgHubList as jest.MockedFunction<typeof fetchPkgHubList>;
// One scan's answer, part by part: the cards, the installed copies' icon file names, what
// each /public/ directory's own package.json claims, and the files it could not use.
const mockLocal = jest.fn<Promise<APP_INFO[]>, []>();
const mockInstalledIcons = jest.fn<LocalCatalog['installedIcons'], []>();
const mockInstalledDirs = jest.fn<LocalCatalog['installedDirs'], []>();
const mockScanErrors = jest.fn<LocalCatalog['errors'], []>();
const mockGetFiles = getFiles as jest.MockedFunction<any>;
const mockManifest = readManifest as jest.MockedFunction<typeof readManifest>;

const github = (name: string, description = `${name} desc`) => ({
    organization: 'machbase',
    repo: name,
    full_name: `machbase/${name}`,
    description,
    default_branch: 'main',
    forks_count: 0,
    language: 'TypeScript',
    stargazers_count: 0,
    license: null,
});

const hubRow = (version: string, over: Partial<PkgVersionInfo> = {}): PkgVersionInfo => ({ version, origin: { from: 'hub', ref: version }, minServer: '', ...over });

/** A card as `fetchPkgHubList` would produce it. */
const hubCard = (name: string, over: Partial<APP_INFO> = {}): APP_INFO => ({
    name,
    latest_version: '1.0.0',
    published_at: '2026-01-01T00:00:00Z',
    versions: [{ version: '1.0.0', origin: { from: 'hub', ref: '1.0.0' }, minServer: '8.5.0', released_at: '2026-01-01T00:00:00Z' }],
    github: github(name),
    ...over,
});

/** A card as `fetchLocalCatalog` would produce it (rows already carry their origin). */
const localCard = (name: string, versions: string[] = ['1.0.0'], over: Partial<APP_INFO> = {}): APP_INFO =>
    hubCard(name, {
        latest_version: versions[0],
        versions: versions.map((version) => ({ version, minServer: '', origin: { from: 'local' as const, ref: version } })),
        github: github(name, `${name} from a local zip`),
        ...over,
    });

/** `/api/files/public/` listing holding the given installed package directories. */
const publicListing = (names: string[]) => ({
    data: { name: 'public', isDir: true, children: names.map((name) => ({ name, isDir: true })) },
});

const NO_LOCAL: APP_INFO[] = [];

beforeEach(() => {
    jest.clearAllMocks();
    resetCatalogSyncTime();
    mockHub.mockResolvedValue([]);
    (fetchLocalCatalog as jest.Mock).mockImplementation(async () => ({
        pkgs: await mockLocal(),
        installedIcons: mockInstalledIcons(),
        installedDirs: mockInstalledDirs(),
        errors: mockScanErrors(),
    }));
    mockLocal.mockResolvedValue(NO_LOCAL);
    // Default: the scan said nothing about icons — the pre-#1452 world, in which
    // every card falls back to the `icon.png` guess.
    mockInstalledIcons.mockReturnValue(undefined);
    // Default: the scan said nothing about any directory, which classifies every
    // one of them as `unclaimed` — the pre-stray-card behaviour.
    mockInstalledDirs.mockReturnValue({});
    // Default: the scan found nothing wrong with any file.
    mockScanErrors.mockReturnValue([]);
    mockManifest.mockResolvedValue(null);
    mockGetFiles.mockResolvedValue(publicListing([]));
});

describe('buildCatalog — hub reachable', () => {
    test('with no local archives the result is the plain hub catalog', async () => {
        mockHub.mockResolvedValue([hubCard('pkg-a'), hubCard('pkg-b')]);

        const res = await buildCatalog();

        expect(res.all.map((p) => p.name)).toEqual(['pkg-a', 'pkg-b']);
        expect(res.mode).toBe('online');
        expect(res.hubError).toBeUndefined();
        expect(res.lastSyncAt).toEqual(expect.any(Number));
        expect(res.all[0].versions?.map((v) => v.origin.from)).toEqual(['hub']);
    });

    test('installed state comes from /public + package.json, never from the hub', async () => {
        mockHub.mockResolvedValue([hubCard('pkg-a'), hubCard('pkg-b')]);
        mockGetFiles.mockResolvedValue(publicListing(['pkg-a']));
        mockManifest.mockResolvedValue({ version: '0.9.0', packageService: { managed: false, reason: 'child services' } });

        const { all: pkgs } = await buildCatalog();

        expect(pkgs[0]).toMatchObject({ name: 'pkg-a', installed_frontend: true, installed_version: '0.9.0' });
        expect(pkgs[0].installed_packageService).toEqual({ managed: false, reason: 'child services' });
        expect(pkgs[1].installed_frontend).toBeUndefined();
    });

    test('a theme package — one stylesheet or an index of them — is marked a theme (no run switch)', async () => {
        mockHub.mockResolvedValue([hubCard('neo-pkg-theme-light'), hubCard('neo-pkg-theme-builder'), hubCard('pkg-a')]);
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-theme-light', 'neo-pkg-theme-builder', 'pkg-a']));
        mockManifest.mockImplementation(async (aName: string) =>
            aName === 'neo-pkg-theme-light'
                ? { version: '1.0.0', neoTheme: { stylesheet: 'theme.css' } }
                : aName === 'neo-pkg-theme-builder'
                  ? { version: '1.0.0', neoTheme: { label: 'Theme Builder', index: ['themes.json'] } }
                  : { version: '1.0.0' }
        );

        const { all: pkgs } = await buildCatalog();

        expect(Object.fromEntries(pkgs.map((p) => [p.name, p.installed_theme]))).toEqual({ 'neo-pkg-theme-light': true, 'neo-pkg-theme-builder': true, 'pkg-a': false });
    });
});

// ---------------------------------------------------------------------------
// installed_icon — the real icon FILE NAME, not a guess (issue #1452)
// ---------------------------------------------------------------------------
// `/public/neo-pkg-dbus/icon.svg` exists; the browser used to ask for
// `icon.png` and get a 404. The scan reports the name it actually saw, and this
// is where it lands on the card. Three-valued on purpose — see `installedIconOf`.
describe('buildCatalog — installed_icon', () => {
    test('a known card carries the file name the scan reported', async () => {
        mockHub.mockResolvedValue([hubCard('neo-pkg-dbus'), hubCard('neo-pkg-opcua-client')]);
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-dbus', 'neo-pkg-opcua-client']));
        mockInstalledIcons.mockReturnValue({ 'neo-pkg-dbus': 'icon.svg', 'neo-pkg-opcua-client': 'icon.png' });

        const { all: pkgs } = await buildCatalog();

        expect(pkgs.map((p) => [p.name, p.installed_icon])).toEqual([
            ['neo-pkg-dbus', 'icon.svg'],
            ['neo-pkg-opcua-client', 'icon.png'],
        ]);
    });

    test('a scanned package with no icon gets "" — "there is none", not "unknown"', async () => {
        mockHub.mockResolvedValue([hubCard('pkg-a')]);
        mockGetFiles.mockResolvedValue(publicListing(['pkg-a']));
        mockInstalledIcons.mockReturnValue({ 'pkg-b': 'icon.svg' });

        const { all: pkgs } = await buildCatalog();

        expect(pkgs[0].installed_icon).toBe('');
    });

    test('no scan information ⇒ undefined, so the icon chain keeps the icon.png fallback', async () => {
        mockHub.mockResolvedValue([hubCard('pkg-a')]);
        mockGetFiles.mockResolvedValue(publicListing(['pkg-a']));
        mockInstalledIcons.mockReturnValue(undefined);

        const { all: pkgs } = await buildCatalog();

        expect(pkgs[0].installed_frontend).toBe(true);
        expect(pkgs[0].installed_icon).toBeUndefined();
    });

    test('a package that is not installed never gets the field', async () => {
        mockHub.mockResolvedValue([hubCard('pkg-a')]);
        mockGetFiles.mockResolvedValue(publicListing([]));
        mockInstalledIcons.mockReturnValue({ 'pkg-a': 'icon.svg' });

        const { all: pkgs } = await buildCatalog();

        expect(pkgs[0].installed_icon).toBeUndefined();
    });

    // The orphan path — installed, but no hub and no archive knows it. Those cards
    // are the only entry point to stop/uninstall a running package, so they need
    // the icon just as much.
    test('a synthesized (orphan) card carries it too', async () => {
        mockHub.mockRejectedValue(new Error('offline'));
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-dbus']));
        mockInstalledIcons.mockReturnValue({ 'neo-pkg-dbus': 'icon.svg' });

        const { all: pkgs } = await buildCatalog();

        expect(pkgs.map((p) => [p.name, p.installed_icon])).toEqual([['neo-pkg-dbus', 'icon.svg']]);
    });
});

describe('buildCatalog — hub unreachable (the #1452 regression)', () => {
    const offline = () => mockHub.mockRejectedValue(new Error('Failed to fetch pkg hub: 404'));

    test('local archives alone still produce a catalog', async () => {
        offline();
        mockLocal.mockResolvedValue([localCard('pkg-a'), localCard('pkg-b')]);

        const res = await buildCatalog();

        expect(res.all.map((p) => p.name)).toEqual(['pkg-a', 'pkg-b']);
        expect(res.mode).toBe('offline');
        expect(res.hubError).toBe('Failed to fetch pkg hub: 404');
        expect(res.all[0].versions?.map((v) => v.origin.from)).toEqual(['local']);
    });

    // THE core regression: no hub, no archive — but the package is installed and
    // possibly running. Losing the card loses uninstall and stop with it.
    test('an installed package with no hub and no archive keeps its card', async () => {
        offline();
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-installed']));
        mockManifest.mockResolvedValue({ version: '1.2.3' });

        const { all: pkgs, mode } = await buildCatalog();

        expect(mode).toBe('offline');
        expect(pkgs).toHaveLength(1);
        expect(pkgs[0]).toMatchObject({ name: 'neo-pkg-installed', installed_frontend: true, installed_version: '1.2.3' });
        // Nobody offers it, so there is no version to install (issue #1587).
        expect(pkgs[0].versions).toEqual([]);
        // Synthesized from package.json alone — must still be safe to search.
        expect(() => pkgs[0].github.description.toLowerCase()).not.toThrow();
    });

    // `/public/{name}/package.json` IS THE ONLY METADATA an installed copy has.
    // The `onprem.json` this used to prefer does not exist in any archive (real
    // ones are GitHub source zips rooted at `{repo}-{branch}`), so it never
    // reached `/public/` either — do not reintroduce a second reader.
    test('the same package gets its metadata back from its installed package.json', async () => {
        offline();
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-installed']));
        mockManifest.mockResolvedValue({ name: 'neo-pkg-installed', version: '1.2.3', description: 'shipped in a zip' });

        const { all: pkgs } = await buildCatalog();

        expect(pkgs[0].github.description).toBe('shipped in a zip');
        expect(pkgs[0].installed_frontend).toBe(true);
        expect(pkgs[0].installed_version).toBe('1.2.3');
    });

    // package.json's `description` is optional — neo-pkg-opcua-client 1.0.8 and
    // neo-pkg-replication 1.0.6 both ship without one.
    test('a package.json with no description still yields a searchable card', async () => {
        offline();
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-installed']));
        mockManifest.mockResolvedValue({ name: 'neo-pkg-installed', version: '1.0.8' });

        const pkgs = searchPkgs((await buildCatalog()).all, 'INSTALLED');

        expect(pkgs.map((p) => p.name)).toEqual(['neo-pkg-installed']);
        expect(pkgs[0].github.description).toBe('');
        expect(() => pkgs[0].github.description.toLowerCase()).not.toThrow();
    });

    // Defence in depth: fetchLocalCatalog and readManifest are both
    // documented never-throw, but buildCatalog must not be one regression in
    // either of them away from blanking the panel again.
    test('a card is kept even when every source but the /public listing throws', async () => {
        offline();
        mockLocal.mockRejectedValue(new Error('boom'));
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-installed']));
        mockManifest.mockRejectedValue(new Error('unreadable manifest'));

        const { all: pkgs, mode } = await buildCatalog();

        expect(mode).toBe('offline');
        expect(pkgs.map((p) => p.name)).toEqual(['neo-pkg-installed']);
        expect(pkgs[0].installed_frontend).toBe(true);
    });

    test('an unreadable /public listing degrades to "nothing installed", not to an empty catalog', async () => {
        offline();
        mockLocal.mockResolvedValue([localCard('pkg-a')]);
        mockGetFiles.mockRejectedValue(new Error('404'));

        const { all: pkgs } = await buildCatalog();
        expect(pkgs.map((p) => p.name)).toEqual(['pkg-a']);
        expect(pkgs[0].installed_frontend).toBeUndefined();
    });

    // issue #1587 — one failed listing showed every installed package as not installed.
    test('an unreadable /public listing: the scan of the same directory answers for it', async () => {
        mockGetFiles.mockRejectedValue(new Error('500'));
        mockInstalledIcons.mockReturnValue({});
        mockInstalledDirs.mockReturnValue({ 'neo-pkg-a': { name: 'neo-pkg-a', version: '1.0.0' } as any });
        mockManifest.mockResolvedValue({ version: '1.0.0' } as any);
        const { all, serverError } = await buildCatalog();
        expect(serverError).toBeUndefined();
        expect(all.map((p) => [p.name, p.installed_frontend])).toEqual([['neo-pkg-a', true]]);
    });

    test('…and with neither, it says so, in both landings', async () => {
        mockGetFiles.mockRejectedValue(new Error('500'));
        const onLocal = jest.fn();
        const { serverError } = await buildCatalog({ onLocal });
        expect(serverError).toBeTruthy();
        expect(onLocal).toHaveBeenCalledWith(expect.objectContaining({ serverError }));
    });

    test.each([
        ['there is none', () => mockManifest.mockResolvedValue(null), { field: 'manifest' }],
        ['the server failed', () => mockManifest.mockRejectedValue(new Error('boom')), { field: 'manifest', reason: 'boom' }],
    ])('an installed package.json that cannot be used keeps its card and says why: %s', async (_, given, problem) => {
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-a']));
        given();
        const { all } = await buildCatalog();
        expect(all[0]).toMatchObject({ name: 'neo-pkg-a', installed_frontend: true, installed_version: '', installed_invalid: problem });
    });

    test('lastSyncAt keeps reporting the last SUCCESSFUL sync after the hub drops', async () => {
        mockHub.mockResolvedValue([hubCard('pkg-a')]);
        const { lastSyncAt: first } = await buildCatalog();

        offline();
        const { lastSyncAt: second, mode } = await buildCatalog();

        expect(mode).toBe('offline');
        expect(second).toBe(first);
    });
});

// `/public/` is a web root, not a package registry — real servers keep backend
// work directories (`stage`) next to the installed packages, and synthesizing a
// card for those hands the user uninstall controls for a non-package.
describe('buildCatalog — /public/ directories that are not packages', () => {
    test('an unknown directory becomes a card only when it is named like a package', async () => {
        mockHub.mockRejectedValue(new Error('offline'));
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-a', 'stage']));
        mockManifest.mockResolvedValue({ version: '1.0.0' });

        const { all: pkgs } = await buildCatalog();

        expect(pkgs.map((p) => p.name)).toEqual(['neo-pkg-a']);
        expect(pkgs.map((p) => p.name)).not.toContain('stage');
    });

    test('a non-package directory is never even read off disk', async () => {
        mockGetFiles.mockResolvedValue(publicListing(['stage']));

        await buildCatalog();

        expect(mockManifest).not.toHaveBeenCalled();
    });

    // Regression guard for the fix itself: the prefix decides whether to SYNTHESIZE
    // a card, never whether a known package counts as installed. A hub package
    // published under some other name must keep its installed state.
    test('a known package in /public/ is still flagged installed, prefix or not', async () => {
        mockHub.mockResolvedValue([hubCard('neo-pkg-a'), hubCard('legacy-tool')]);
        mockLocal.mockResolvedValue([localCard('zipped-tool')]);
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-a', 'legacy-tool', 'zipped-tool', 'stage']));
        mockManifest.mockResolvedValue({ version: '0.9.0' });

        const { all: pkgs } = await buildCatalog();

        // All three are installed, so all three are local cards: listed by name.
        expect(pkgs.map((p) => p.name)).toEqual(['legacy-tool', 'neo-pkg-a', 'zipped-tool']);
        expect(pkgs.every((p) => p.installed_frontend === true)).toBe(true);
        expect(pkgs.find((p) => p.name === 'legacy-tool')?.installed_version).toBe('0.9.0');
    });

    // Decision: the prefix is the ONLY gate. `readManifest` reports a missing
    // package.json and a failed read identically (null), so a manifest guard would
    // drop the card of a running package on a flaky request — the very #1452
    // regression — and uninstall does not need a manifest anyway (rm -rf always
    // runs). A half-copied `neo-pkg-*` directory therefore keeps its card.
    test('a prefixed directory with no readable manifest still gets its card', async () => {
        mockHub.mockRejectedValue(new Error('offline'));
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-halfcopied']));
        mockManifest.mockResolvedValue(null);

        const { all: pkgs } = await buildCatalog();

        expect(pkgs.map((p) => p.name)).toEqual(['neo-pkg-halfcopied']);
        expect(pkgs[0].installed_frontend).toBe(true);
        expect(pkgs[0].installed_version).toBe('');
    });
});

// ---------------------------------------------------------------------------
// WHICH /public/ DIRECTORY IS WHAT (issue #1452)
// ---------------------------------------------------------------------------
// `/public/neo-pkg-foo-main/` is what unpacking `neo-pkg-foo.tar.gz` by hand
// leaves behind, and it is NOT dead: /public/ is statically served, so that tree's
// cgi-bin answers requests while nothing registered it as a service. It now gets a
// card of its own — stripped of every lifecycle action, because none of them apply
// — instead of being skipped with a warning.
//
// The rule itself is asserted in strayDirs.test.ts; these tests are about what
// buildCatalog DOES with each verdict.
describe('buildCatalog — stray directories', () => {
    /** The scan\'s answer for one hand-unpacked directory. */
    const unpacked = (dir: string, name: string, over: Record<string, unknown> = {}) => ({
        [dir]: { name, version: '1.0.0', description: `${name} desc`, git: false, ...over },
    });

    test('THE CASE: a hand-unpacked {repo}-{branch} directory gets a stray card', async () => {
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-foo-main']));
        mockInstalledDirs.mockReturnValue(unpacked('neo-pkg-foo-main', 'neo-pkg-foo'));

        const { all: pkgs } = await buildCatalog();

        // Named after the PACKAGE, identified by the DIRECTORY.
        expect(pkgs.map((p) => p.name)).toEqual(['neo-pkg-foo']);
        expect(pkgs[0].stray).toEqual({ dir: 'neo-pkg-foo-main', removable: true, duplicate: false });
        // NOT an install: every lifecycle affordance keys off this field.
        expect(pkgs[0].installed_frontend).toBeUndefined();
        // …and it offers no version to install either.
        expect(pkgs[0].versions).toEqual([]);
    });

    test('name / version / description come from the directory\'s own package.json', async () => {
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-foo-1.0.5']));
        mockInstalledDirs.mockReturnValue({ 'neo-pkg-foo-1.0.5': { name: 'neo-pkg-foo', version: '2.3.4', description: 'unpacked by hand', git: false } });

        const { all: pkgs } = await buildCatalog();

        expect(pkgs[0]).toMatchObject({ name: 'neo-pkg-foo', latest_version: '2.3.4' });
        expect(pkgs[0].github.description).toBe('unpacked by hand');
    });

    // RULE 1, AND IT OUTRANKS EVERYTHING. A directory named after a package the
    // catalog publishes IS that package's install, whatever its package.json says.
    test('a name the catalog knows is a normal install even when the manifest disagrees', async () => {
        mockHub.mockResolvedValue([hubCard('neo-pkg-foo')]);
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-foo']));
        mockManifest.mockResolvedValue({ version: '1.0.0' });
        mockInstalledDirs.mockReturnValue({ 'neo-pkg-foo': { name: 'something-else', git: false } });

        const { all: pkgs } = await buildCatalog();

        expect(pkgs.map((p) => p.name)).toEqual(['neo-pkg-foo']);
        expect(pkgs[0].stray).toBeUndefined();
        expect(pkgs[0]).toMatchObject({ installed_frontend: true, installed_version: '1.0.0' });
    });

    // RULE 2. An interrupted `pkg copy` has no package.json, and its card is the
    // only way to uninstall it. Never take that away.
    test('a directory with no manifest keeps its ordinary card', async () => {
        mockHub.mockRejectedValue(new Error('offline'));
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-halfcopied']));
        mockManifest.mockResolvedValue(null);
        mockInstalledDirs.mockReturnValue({});

        const { all: pkgs } = await buildCatalog();

        expect(pkgs.map((p) => p.name)).toEqual(['neo-pkg-halfcopied']);
        expect(pkgs[0].installed_frontend).toBe(true);
        expect(pkgs[0].stray).toBeUndefined();
    });

    // RULE 4 vs 5. `.git` is the whole difference between "somebody unpacked a zip"
    // and "somebody is working here".
    test('a prefix match WITH .git is a card without a Remove action', async () => {
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-foo-dev']));
        mockInstalledDirs.mockReturnValue(unpacked('neo-pkg-foo-dev', 'neo-pkg-foo', { git: true }));

        const { all: pkgs } = await buildCatalog();

        expect(pkgs[0].stray).toEqual({ dir: 'neo-pkg-foo-dev', removable: false, duplicate: false });
    });

    test('an unknown .git state is treated as a clone, never as removable', async () => {
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-foo-main']));
        mockInstalledDirs.mockReturnValue({ 'neo-pkg-foo-main': { name: 'neo-pkg-foo' } });

        const { all: pkgs } = await buildCatalog();

        expect(pkgs[0].stray?.removable).toBe(false);
    });

    // RULE 5 (prefix mismatch). `stage` is the backend's work directory; it happens
    // to contain a copy of a package and is none of the App Store's business.
    //
    // NO CARD AND NO WARNING. The warning was removed on user instruction: the
    // directory is not ours to act on, and "its name does not start with the
    // package name inside it" is equally true of a deliberate work directory and
    // of a mistake — so the line was an unactionable guess, re-filed on every
    // catalog build. Silence is the whole fix; if this test starts failing because
    // a warning came back, that is the regression.
    test('a directory whose name does not start with the package name is ignored entirely', async () => {
        mockGetFiles.mockResolvedValue(publicListing(['stage']));
        mockInstalledDirs.mockReturnValue({ stage: { name: 'neo-pkg-opcua-client', git: false } });

        const { all: pkgs, scanWarnings } = await buildCatalog();

        expect(pkgs).toEqual([]);
        expect(scanWarnings).toEqual([]);
    });

    // The same directory next to real cards: it must not cost them anything either.
    test('a foreign directory neither adds a card nor disturbs the real ones', async () => {
        mockHub.mockResolvedValue([hubCard('neo-pkg-foo')]);
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-foo', 'stage']));
        mockManifest.mockResolvedValue({ version: '1.0.0' });
        mockInstalledDirs.mockReturnValue({
            'neo-pkg-foo': { name: 'neo-pkg-foo', git: false },
            stage: { name: 'neo-pkg-opcua-client', git: false },
        });

        const { all: pkgs, scanWarnings } = await buildCatalog();

        expect(pkgs.map((p) => p.name)).toEqual(['neo-pkg-foo']);
        expect(scanWarnings).toEqual([]);
    });

    // RULE 6. dir === name and no catalog knows it: exactly what a synthesized
    // orphan card has always been.
    test('dir name === package name is an ordinary installed card', async () => {
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-orphan']));
        mockManifest.mockResolvedValue({ version: '1.0.0' });
        mockInstalledDirs.mockReturnValue({ 'neo-pkg-orphan': { name: 'neo-pkg-orphan', git: false } });

        const { all: pkgs } = await buildCatalog();

        expect(pkgs.map((p) => p.name)).toEqual(['neo-pkg-orphan']);
        expect(pkgs[0].stray).toBeUndefined();
        expect(pkgs[0].installed_frontend).toBe(true);
    });

    // TWO CARDS, ON PURPOSE. Both directories are on disk and both are served, so
    // merging them would leave the user unable to tell which one a button acts on.
    test('a real install and a stray copy of the same package produce two cards', async () => {
        mockHub.mockResolvedValue([hubCard('neo-pkg-foo')]);
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-foo', 'neo-pkg-foo-main']));
        mockManifest.mockResolvedValue({ version: '1.0.0' });
        mockInstalledDirs.mockReturnValue({
            'neo-pkg-foo': { name: 'neo-pkg-foo', git: false },
            ...unpacked('neo-pkg-foo-main', 'neo-pkg-foo'),
        });

        const { all: pkgs } = await buildCatalog();

        expect(pkgs).toHaveLength(2);
        const real = pkgs.find((p) => !p.stray)!;
        const stray = pkgs.find((p) => p.stray)!;
        expect(real).toMatchObject({ name: 'neo-pkg-foo', installed_frontend: true });
        expect(stray.stray).toEqual({ dir: 'neo-pkg-foo-main', removable: true, duplicate: true });
        expect(stray.installed_frontend).toBeUndefined();
    });

    // Strays are the cards with a problem, so they go below everything that works —
    // including `neo-pkg-foo`, which only the hub knows.
    test('several strays are ordered by directory, after every real card', async () => {
        mockHub.mockResolvedValue([hubCard('neo-pkg-foo')]);
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-zed-main', 'neo-pkg-foo-main']));
        mockInstalledDirs.mockReturnValue({
            ...unpacked('neo-pkg-zed-main', 'neo-pkg-zed'),
            ...unpacked('neo-pkg-foo-main', 'neo-pkg-foo'),
        });

        const { all: pkgs } = await buildCatalog();

        expect(pkgs.map((p) => p.stray?.dir ?? p.name)).toEqual(['neo-pkg-foo', 'neo-pkg-foo-main', 'neo-pkg-zed-main']);
    });

    test('the stray card is not read off disk as an installed package', async () => {
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-foo-main']));
        mockInstalledDirs.mockReturnValue(unpacked('neo-pkg-foo-main', 'neo-pkg-foo'));

        await buildCatalog();

        expect(mockManifest).not.toHaveBeenCalled();
    });

    test('the icon is looked up under the DIRECTORY, not the package name', async () => {
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-foo-main']));
        mockInstalledDirs.mockReturnValue(unpacked('neo-pkg-foo-main', 'neo-pkg-foo'));
        mockInstalledIcons.mockReturnValue({ 'neo-pkg-foo-main': 'icon.svg' });

        const { all: pkgs } = await buildCatalog();

        expect(pkgs[0].installed_icon).toBe('icon.svg');
    });

    test('a stray card is searchable by its directory name', async () => {
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-foo-main']));
        mockInstalledDirs.mockReturnValue(unpacked('neo-pkg-foo-main', 'neo-pkg-foo'));

        const pkgs = searchPkgs((await buildCatalog()).all, 'foo-main');

        expect(pkgs.map((p) => p.stray?.dir)).toEqual(['neo-pkg-foo-main']);
    });

    // An empty verdict map (an older script body, a failed scan) must leave the
    // catalog exactly as it was before stray cards existed.
    test('an empty verdict changes nothing', async () => {
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-foo-main']));
        mockManifest.mockResolvedValue({ version: '1.0.0' });
        mockInstalledDirs.mockReturnValue({});

        const { all: pkgs } = await buildCatalog();

        expect(pkgs.map((p) => p.name)).toEqual(['neo-pkg-foo-main']);
        expect(pkgs[0].stray).toBeUndefined();
    });
});

// ---------------------------------------------------------------------------
// THE SCAN'S FINDINGS RIDE OUT ON THE RESULT (issue #1452)
// ---------------------------------------------------------------------------
// They used to sit in module scope only (`getLastArchiveScanErrors`), where no
// component could subscribe to them: a React tree reading that side channel gets
// whatever the last scan left behind and never re-renders when it changes. Both
// `buildCatalog` call sites now push `scanWarnings` into `gCatalogScanWarnings`,
// so the value has to be ON the result.
describe('buildCatalog — scanWarnings', () => {
    test('a clean scan reports an empty list, never undefined', async () => {
        const res = await buildCatalog();
        expect(res.scanWarnings).toEqual([]);
    });

    // A HAND-UNPACKED DIRECTORY IS NOT IN HERE ANY MORE — it is a card. The same
    // finding in two places is how a user reads an accusation about a directory
    // they already removed.
    test('a stray directory produces a card and NO warning', async () => {
        mockLocal.mockResolvedValue([localCard('neo-pkg-foo')]);
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-foo-main']));
        mockInstalledDirs.mockReturnValue({ 'neo-pkg-foo-main': { name: 'neo-pkg-foo', git: false } });

        const res = await buildCatalog();

        expect(res.all.map((p) => p.stray?.dir ?? p.name)).toEqual(['neo-pkg-foo', 'neo-pkg-foo-main']);
        expect(res.scanWarnings).toEqual([]);
    });

    // A `foreign` directory USED TO file one here. It does not any more (user
    // decision — see the verdict branch in catalog.ts), and the risk of removing it
    // was that the removal would take the archive findings with it. It did not:
    // `scanWarnings` is now exactly the scan's own list, passed through untouched.
    test('a foreign directory contributes nothing, and the archive findings are unaffected', async () => {
        const archiveWarnings = [
            { archive: 'weird.tar.zst', error: 'unsupported compression (only zip, tar, tar.gz/tgz)' },
            { archive: 'broken.zip', error: 'zip: not a valid zip file' },
        ];
        mockGetFiles.mockResolvedValue(publicListing(['stage']));
        mockInstalledDirs.mockReturnValue({ stage: { name: 'neo-pkg-opcua-client', git: false } });
        mockScanErrors.mockReturnValue(archiveWarnings);

        const res = await buildCatalog();

        expect(res.scanWarnings).toEqual(archiveWarnings);
        expect(res.scanWarnings.map((w) => w.archive)).not.toContain('stage');
    });

    // EVERY OTHER FINDING KIND STILL REPORTS. Nothing about the `foreign` removal
    // may narrow the list to a subset of archive problems: these are real faults in
    // files the user placed on the server expecting them to be installable.
    test.each([
        ['unsupported compression', { archive: 'pkg.tar.zst', error: 'unsupported compression (only zip, tar, tar.gz/tgz)' }],
        ['a corrupt archive', { archive: 'broken.zip', error: 'zip: not a valid zip file' }],
        ['no root package.json', { archive: 'weird.zip', error: 'no <root>/package.json' }],
        ['a name+version collision', { archive: 'dup.zip', error: 'duplicate name+version (neo-pkg-foo@1.0.0)' }],
        ['an unreadable file', { archive: 'gone.zip', error: 'stat failed' }],
    ])('%s is still reported', async (_label, warning) => {
        mockScanErrors.mockReturnValue([warning]);

        const res = await buildCatalog();

        expect(res.scanWarnings).toEqual([warning]);
    });

    // A hub that answered normally must not suppress them — that is the whole
    // reason these do not live behind the offline banner.
    test('findings survive a perfectly healthy hub', async () => {
        mockHub.mockResolvedValue([hubCard('pkg-a')]);
        mockScanErrors.mockReturnValue([{ archive: 'weird.tar.zst', error: 'unsupported compression' }]);

        const res = await buildCatalog();

        expect(res.mode).toBe('online');
        expect(res.scanWarnings).toEqual([{ archive: 'weird.tar.zst', error: 'unsupported compression' }]);
    });

    // The scan is documented never-throw, but buildCatalog also promises never to
    // reject: if the leg blows up there are simply no findings to report.
    test('a scan that throws yields no findings rather than a crash', async () => {
        mockLocal.mockRejectedValue(new Error('scan exploded'));

        const res = await buildCatalog();

        expect(res.scanWarnings).toEqual([]);
    });
});

describe('buildCatalog — name-keyed union', () => {
    test('a package in both catalogs is one card whose versions[] is the union', async () => {
        mockHub.mockResolvedValue([hubCard('pkg-a', { versions: [hubRow('2.0.0', { minServer: '8.6.0' }), hubRow('1.0.0', { minServer: '8.5.0' })] })]);
        mockLocal.mockResolvedValue([localCard('pkg-a', ['1.0.0'])]);

        const { all: pkgs } = await buildCatalog();

        expect(pkgs).toHaveLength(1);
        // Union, newest first; the shared version folds into ONE row.
        expect(pkgs[0].versions).toEqual([
            { version: '2.0.0', minServer: '8.6.0', origin: { from: 'hub', ref: '2.0.0' } },
            // the archive's row (it is the only installable copy offline) but
            // must not lose the hub's minServer constraint.
            { version: '1.0.0', minServer: '8.5.0', origin: { from: 'local', ref: '1.0.0' } },
        ]);
        // Recomputed over the union — not the local card's "newest zip on disk".
        expect(pkgs[0].latest_version).toBe('2.0.0');
    });

    test("issue #1587 — what a package is: the hub's, else its archive's; an installed copy reads its own package.json", async () => {
        mockHub.mockResolvedValue([hubCard('pkg-a', { neoTypes: ['app'] }), hubCard('pkg-b')]);
        mockLocal.mockResolvedValue([localCard('pkg-a', ['1.0.0'], { neoTypes: ['library'] }), localCard('pkg-b', ['1.0.0'], { neoTypes: ['library'] })]);
        mockGetFiles.mockResolvedValue(publicListing(['pkg-b']));
        mockManifest.mockImplementation(async (name: string) => (name === 'pkg-b' ? ({ name: 'pkg-b', version: '1.0.0', neoTypes: ['app', 'library'] } as any) : null));

        const { all: pkgs } = await buildCatalog();
        const by = Object.fromEntries(pkgs.map((p) => [p.name, p]));

        expect(by['pkg-a'].neoTypes).toEqual(['app']);
        expect(by['pkg-b'].neoTypes).toEqual(['library']);
        expect(by['pkg-b'].installed_neoTypes).toEqual(['app', 'library']);
    });

    test('hub metadata wins over the frozen local copy', async () => {
        mockHub.mockResolvedValue([hubCard('pkg-a', { icon: 'hub.png', docs: 'HUB.md' })]);
        mockLocal.mockResolvedValue([localCard('pkg-a', ['1.0.0'], { icon: 'zip.png', docs: 'ZIP.md' })]);

        const { all: pkgs } = await buildCatalog();

        expect(pkgs[0]).toMatchObject({ icon: 'hub.png', docs: 'HUB.md' });
        expect(pkgs[0].github.description).toBe('pkg-a desc');
    });

    // `a` has an archive on this server, so it is a LOCAL card even though the hub
    // knows it too; `b` exists only in the hub.
    test('local cards come first (by name), hub-only packages follow in hub order', async () => {
        mockHub.mockResolvedValue([hubCard('b'), hubCard('a')]);
        mockLocal.mockResolvedValue([localCard('a'), localCard('z')]);

        const { all: pkgs } = await buildCatalog();
        expect(pkgs.map((p) => p.name)).toEqual(['a', 'z', 'b']);
    });

    // issue #1452 — the local leg publishes CARDS ONLY. It used to return an
    // `archivePathMap` that `buildCatalog` passed through to a recoil atom so the
    // install could quote a zip path back at the server; the install now finds the
    // zip itself from name+version, so there is nothing to thread through.
    test('the result carries no file paths for the caller to thread anywhere', async () => {
        mockLocal.mockResolvedValue([localCard('pkg-a')]);

        const res = await buildCatalog();

        // `scanWarnings` joined this list (issue #1452) and is NOT a path channel:
        // it holds the scan's DIAGNOSTIC records, which name a file only to say it
        // could not be used. Nothing installs from them — hence the `.zip` assertion
        // below, which still has to hold with the list present (it is empty here).
        // `hub` is the hub's own list, kept for the next build (issue #1587) — no paths either.
        expect(Object.keys(res).sort()).toEqual(['all', 'hub', 'hubError', 'lastSyncAt', 'mode', 'scanWarnings', 'serverError']);
        expect(JSON.stringify(res)).not.toContain('.zip');
        // The one thing the offline path DOES need survives: where the row comes from.
        expect(res.all[0].versions?.[0].origin.from).toBe('local');
    });
});

// ---------------------------------------------------------------------------
// LOCAL FIRST — two passes over one merge
// ---------------------------------------------------------------------------
// The panel used to stay blank until the hub answered, and on a closed network the
// hub answers only by timing out. Now the local legs land first (`onLocal`) and the
// hub's answer is merged in afterwards — which is also why there is no longer a
// policy switch to skip the hub: it is always asked, and waiting on it is never
// visible.
describe('buildCatalog — local first', () => {
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    const names = (pkgs: APP_INFO[]) => pkgs.map((p) => p.name);

    test('onLocal lands once, with the local cards, BEFORE the hub has answered', async () => {
        let answerHub!: (pkgs: APP_INFO[]) => void;
        mockHub.mockReturnValue(new Promise<APP_INFO[]>((resolve) => (answerHub = resolve)));
        mockLocal.mockResolvedValue([localCard('pkg-zip')]);
        const onLocal = jest.fn();

        const pending = buildCatalog({ onLocal });
        await flush();

        expect(onLocal).toHaveBeenCalledTimes(1);
        expect(names(onLocal.mock.calls[0][0].all)).toEqual(['pkg-zip']);

        answerHub([hubCard('pkg-hub')]);
        const res = await pending;
        expect(res.mode).toBe('online');
        expect(names(res.all)).toEqual(['pkg-zip', 'pkg-hub']);
        expect(onLocal).toHaveBeenCalledTimes(1);
    });

    // issue #1587 — asking the hub again must not make the panel forget what it said.
    // Which of the hub's two lists applies is the server's to say (`onSource`).
    const hubAt = (url: string, answer: Promise<APP_INFO[]>) => (onSource?: (u: string) => void) => {
        onSource?.(url);
        return answer;
    };

    test("a rebuild's first pass keeps the hub's last answer under what the server has now", async () => {
        mockHub.mockImplementationOnce(hubAt('list', Promise.resolve([hubCard('pkg-hub'), hubCard('pkg-zip', { versions: [hubRow('2.0.0')] })])));
        const { hub: lastHub } = await buildCatalog();
        mockHub.mockImplementationOnce(hubAt('list', new Promise(() => {})));
        mockLocal.mockResolvedValue([localCard('pkg-zip')]);
        const onLocal = jest.fn();

        void buildCatalog({ lastHub, onLocal });
        await flush();

        const { all, otherHubList } = onLocal.mock.calls[0][0];
        expect(otherHubList).toBe(false);
        expect(names(all)).toEqual(['pkg-zip', 'pkg-hub']);
        expect(all[0].versions?.map((v: PkgVersionInfo) => [v.version, v.origin.from])).toEqual([
            ['2.0.0', 'hub'],
            ['1.0.0', 'local'],
        ]);
    });

    // The experiment-mode list holds packages the other must not offer.
    test('…but not what the other hub list said', async () => {
        mockHub.mockImplementationOnce(hubAt('experiment', Promise.resolve([hubCard('pkg-hub')])));
        const { hub: lastHub } = await buildCatalog();
        mockHub.mockImplementationOnce(hubAt('list', new Promise(() => {})));
        mockLocal.mockResolvedValue([localCard('pkg-zip')]);
        const onLocal = jest.fn();

        void buildCatalog({ lastHub, onLocal });
        await flush();

        expect(onLocal.mock.calls[0][0]).toMatchObject({ otherHubList: true, all: [{ name: 'pkg-zip' }] });
    });

    test('a hub that did not answer leaves nothing for the next build', async () => {
        mockHub.mockRejectedValueOnce(new Error('aborted'));

        expect((await buildCatalog()).hub).toBeUndefined();
    });

    // The ordering is what makes two passes safe: the hub's cards land below every
    // local card, so a card the user is already reading never moves.
    test('the second pass never moves a local card', async () => {
        mockHub.mockResolvedValue([hubCard('b-hub'), hubCard('neo-pkg-installed')]);
        mockLocal.mockResolvedValue([localCard('z-zip')]);
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-installed']));
        mockManifest.mockResolvedValue({ version: '1.0.0' });
        const onLocal = jest.fn();

        const { all: pkgs } = await buildCatalog({ onLocal });

        expect(names(onLocal.mock.calls[0][0].all)).toEqual(['neo-pkg-installed', 'z-zip']);
        expect(names(pkgs)).toEqual(['neo-pkg-installed', 'z-zip', 'b-hub']);
    });

    // Installed packages sit at the very top, even when a package that is only
    // archived here sorts before them by name.
    test('installed cards come first, then packages archived on this server', async () => {
        mockHub.mockResolvedValue([hubCard('neo-pkg-hub')]);
        mockLocal.mockResolvedValue([localCard('neo-pkg-a-zip')]);
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-z-installed']));
        mockManifest.mockResolvedValue({ version: '1.0.0' });

        const { all: pkgs } = await buildCatalog();

        expect(names(pkgs)).toEqual(['neo-pkg-z-installed', 'neo-pkg-a-zip', 'neo-pkg-hub']);
    });

    // The one card the hub's answer DOES push down: strays are kept last in both
    // passes, below the hub-only cards too.
    test('strays stay at the very bottom in both passes', async () => {
        mockHub.mockResolvedValue([hubCard('neo-pkg-hub')]);
        mockLocal.mockResolvedValue([localCard('neo-pkg-zip')]);
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-foo-main']));
        mockInstalledDirs.mockReturnValue({ 'neo-pkg-foo-main': { name: 'neo-pkg-foo', git: false } });
        const onLocal = jest.fn();
        const label = (p: APP_INFO) => p.stray?.dir ?? p.name;

        const { all: pkgs } = await buildCatalog({ onLocal });

        expect(onLocal.mock.calls[0][0].all.map(label)).toEqual(['neo-pkg-zip', 'neo-pkg-foo-main']);
        expect(pkgs.map(label)).toEqual(['neo-pkg-zip', 'neo-pkg-hub', 'neo-pkg-foo-main']);
    });

    test('the hub is asked in parallel with the scan, not after it', async () => {
        let scanDone = false;
        let hubAskedDuringScan = false;
        mockLocal.mockImplementation(
            () =>
                new Promise((resolve) => {
                    setTimeout(() => {
                        scanDone = true;
                        resolve([]);
                    }, 10);
                })
        );
        mockHub.mockImplementation(async () => {
            hubAskedDuringScan = !scanDone;
            return [];
        });

        await buildCatalog();

        expect(hubAskedDuringScan).toBe(true);
    });

    test('a failed hub leaves the local list as the answer, mode offline', async () => {
        mockHub.mockRejectedValue(new Error('getaddrinfo ENOTFOUND'));
        mockLocal.mockResolvedValue([localCard('pkg-zip')]);
        const onLocal = jest.fn();

        const res = await buildCatalog({ onLocal });

        expect(res.mode).toBe('offline');
        expect(res.hubError).toBe('getaddrinfo ENOTFOUND');
        expect(names(res.all)).toEqual(names(onLocal.mock.calls[0][0].all));
    });

    test('each installed manifest is read once across both passes', async () => {
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-a', 'neo-pkg-b']));
        mockManifest.mockResolvedValue({ version: '1.0.0' });

        await buildCatalog({ onLocal: () => {} });

        expect(mockManifest).toHaveBeenCalledTimes(2);
    });

    test('a throwing onLocal does not cost the caller the finished catalog', async () => {
        mockHub.mockResolvedValue([hubCard('pkg-a')]);
        const onLocal = () => {
            throw new Error('render blew up');
        };

        await expect(buildCatalog({ onLocal })).resolves.toMatchObject({ mode: 'online' });
    });
});

describe('searchPkgs', () => {
    test('matches on name and on github.description, case-insensitively', async () => {
        mockHub.mockResolvedValue([hubCard('pkg-a', { github: github('pkg-a', 'Collects OPC UA tags') }), hubCard('pkg-b')]);

        const { all } = await buildCatalog();

        expect(searchPkgs(all, 'PKG-A').map((p) => p.name)).toEqual(['pkg-a']);
        expect(searchPkgs(all, 'opc ua').map((p) => p.name)).toEqual(['pkg-a']);
        expect(searchPkgs(all, 'nothing')).toEqual([]);
        expect(searchPkgs(all, '')).toEqual(all);
    });

    // Local entries come from a file on disk that may have no github block at all.
    // The filter dereferences github.description unguarded, so this used to be a
    // TypeError on the first keystroke.
    test('a degraded local-only entry matches without throwing', async () => {
        mockHub.mockRejectedValue(new Error('offline'));
        mockLocal.mockResolvedValue([localCard('pkg-a', ['1.0.0'], { github: {} as any })]);

        const pkgs = searchPkgs((await buildCatalog()).all, 'pkg');
        expect(pkgs.map((p) => p.name)).toEqual(['pkg-a']);
        expect(pkgs[0].github.description).toBe('');
    });

    test('a synthesized installed-only card is searchable too', async () => {
        mockHub.mockRejectedValue(new Error('offline'));
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-installed']));
        mockManifest.mockResolvedValue({ version: '1.2.3' });

        const pkgs = searchPkgs((await buildCatalog()).all, 'installed');
        expect(pkgs.map((p) => p.name)).toEqual(['neo-pkg-installed']);
    });
});

describe('mergeVersions', () => {
    const local = (version: string, over: Partial<PkgVersionInfo> = {}) => hubRow(version, { origin: { from: 'local', ref: version }, ...over });

    test('sorts newest-first, and every row keeps where it comes from', () => {
        expect(mergeVersions([hubRow('1.0.0')], [local('2.0.0')])).toEqual([local('2.0.0'), hubRow('1.0.0')]);
    });

    test('a version both have is one row: the archive, called what the archive calls it', () => {
        const hub = hubRow('1.0.0', { origin: { from: 'hub', ref: 'v1.0.0' }, neoDependencies: { 'neo-pkg-a': '^1.0.0' } });
        const zip = local('1.0.0', { neoDependencies: { 'neo-pkg-b': '^2.0.0' } });
        expect(mergeVersions([hub], [zip])).toEqual([zip]);
    });

    test('what the archive leaves blank does not erase what the hub knows of the same version', () => {
        const known = { minServer: '8.5.0', released_at: 'T', maxServer: '8.9.x', neoDependencies: { 'neo-pkg-a': '^1.0.0' } };
        expect(mergeVersions([hubRow('1.0.0', known)], [local('1.0.0')])).toEqual([local('1.0.0', known)]);
    });

    test("what the hub could not read is not held against an archive that says it", () => {
        const unreadable = hubRow('1.0.0', { maxServer: '<9', invalid: 'maxServerVersion "<9" is not a version' });
        expect(mergeVersions([unreadable], [local('1.0.0', { maxServer: '8.9.x' })])).toEqual([local('1.0.0', { maxServer: '8.9.x' })]);
        expect(mergeVersions([unreadable], [local('1.0.0')])[0]).toMatchObject({ origin: { from: 'local' }, maxServer: '<9', invalid: unreadable.invalid });
    });

    test('a repo tagged both v1.0.0 and 1.0.0: one row, the tag the hub lists first', () => {
        const [first, second] = ['v1.0.0', '1.0.0'].map((ref) => hubRow('1.0.0', { origin: { from: 'hub', ref } }));
        expect(mergeVersions([first, second], undefined)).toEqual([first]);
    });

    test('versions of equal rank but another build are two versions', () => {
        expect(mergeVersions([hubRow('1.0.0')], [local('1.0.0+site')]).map((v) => v.version)).toEqual(['1.0.0', '1.0.0+site']);
    });

    test('nothing from either side is an empty list', () => {
        expect(mergeVersions(undefined, undefined)).toEqual([]);
    });
});

// issue #1587 — the scan is what tells a clone or a hand-unpacked copy from an install.
// When it failed, both turned into installs, and Uninstall deleted them.
describe('the scan did not answer', () => {
    test.each(['neo-pkg-foo-main', 'neo-pkg-foo-dev'])('%s is still not an install, and cannot be removed: whether it is a clone is not known', async (dir) => {
        mockGetFiles.mockResolvedValue(publicListing([dir, 'neo-pkg-foo']));
        mockManifest.mockResolvedValue({ name: 'neo-pkg-foo', version: '1.0.0' });
        const { all } = await buildCatalog();
        const card = all.find((c) => c.stray);
        expect(card).toMatchObject({ name: 'neo-pkg-foo', stray: { dir, removable: false, duplicate: true } });
        expect(card?.installed_frontend).toBeUndefined();
        expect(all.find((c) => !c.stray)).toMatchObject({ name: 'neo-pkg-foo', installed_frontend: true });
    });

    test('a package.json that names nothing, or could not be read, is an install as before', async () => {
        mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-a', 'neo-pkg-b']));
        mockManifest.mockImplementation(async (name) => {
            if (name === 'neo-pkg-a') return { version: '1.0.0' };
            throw new Error('boom');
        });
        expect((await buildCatalog()).all.map((c) => [c.name, c.installed_frontend])).toEqual([
            ['neo-pkg-a', true],
            ['neo-pkg-b', true],
        ]);
    });
});


test('offline recovery cards include registrations and jobs after the package directory is removed', async () => {
    const job = { installName: 'half-deleted', action: 'uninstall' };
    (discoverManagedPackages as jest.Mock).mockResolvedValueOnce(new Map<string, unknown>([['constructor', null], ['half-deleted', job]]));
    mockHub.mockRejectedValue(new Error('offline'));
    mockGetFiles.mockResolvedValue(publicListing(['constructor']));
    const seen: string[][] = [];
    const result = await buildCatalog({ onLocal: local => seen.push(local.all.map(c => c.name)) });
    expect(seen[0]).toEqual(['constructor', 'half-deleted']);
    expect(result.all.find(c => c.name === 'half-deleted')?.pendingJob).toEqual(job);
});

test('managed discovery failure keeps the last package and reports the failed query', async () => {
    const discover = jest.mocked(discoverManagedPackages);
    discover.mockResolvedValueOnce(new Map([['old.demo', null]]));
    expect((await buildCatalog()).all.some(p => p.name === 'old.demo')).toBe(true);
    discover.mockRejectedValueOnce(new Error('discovery unavailable'));
    const result = await buildCatalog();
    expect(result.all.some(p => p.name === 'old.demo')).toBe(true);
    expect(result.scanWarnings).toContainEqual({ archive: 'Package registrations and jobs', error: 'discovery unavailable' });
    discover.mockResolvedValueOnce(new Map());
    expect((await buildCatalog()).all.some(p => p.name === 'old.demo')).toBe(false);
});

test('an admitted job without a package folder gets a recovery card without installed controls', async () => {
    const job = { action: 'install', stage: 'admitted' };
    (discoverManagedPackages as jest.Mock).mockResolvedValueOnce(new Map([['demo', job]]));
    const { all: pkgs } = await buildCatalog();
    expect(pkgs).toContainEqual(expect.objectContaining({ name: 'demo', pendingJob: job, installed_frontend: false }));
    expect(mockManifest).not.toHaveBeenCalled();
});

test.each(['local', 'hub'])('discard a catalog after the session changes during its %s pass', async pass => {
    const onLocal = jest.fn();
    mockGetFiles.mockResolvedValue(publicListing(['neo-pkg-demo']));
    if (pass === 'local') mockManifest.mockImplementationOnce(async () => { invalidateRequestSession(); return null; });
    else onLocal.mockImplementationOnce(() => invalidateRequestSession());
    await expect(buildCatalog({ onLocal })).rejects.toThrow(/session changed/i);
    expect(onLocal).toHaveBeenCalledTimes(pass === 'local' ? 0 : 1);
});

test('a pending installed extension survives both catalog passes and a search hiding its card', async () => {
    const name = 'neo-pkg-library';
    const job = { installName: name, action: 'update', outcome: 'pending_verification' };
    (discoverManagedPackages as jest.Mock).mockResolvedValueOnce(new Map([[name, job]]));
    mockHub.mockResolvedValue([hubCard(name, { neoTypes: ['app'] })]);
    mockLocal.mockResolvedValue([localCard(name)]);
    mockGetFiles.mockResolvedValue(publicListing([name]));
    mockManifest.mockResolvedValue({ version: '1.0.0', neoTypes: ['library'], maxServerVersion: '8.9.x', neoDependencies: { 'neo-pkg-core': '^1.0.0' } });
    const onLocal = jest.fn();
    const result = await buildCatalog({ onLocal });
    for (const pass of [onLocal.mock.calls[0][0], result]) {
        expect(searchPkgs(pass.all, 'other-package')).toEqual([]);
        expect(pass.all).toMatchObject([{ name, pendingJob: job, installed_maxServer: '8.9.x', installed_neoTypes: ['library'],
            installed_neoDependencies: { 'neo-pkg-core': '^1.0.0' } }]);
    }
    expect(mockManifest).toHaveBeenCalledTimes(1);
    expect(mockLocal).toHaveBeenCalledTimes(1);
});

test('a withdrawn registration offers recovery on its installed card after reset', async () => {
    const name = 'neo-pkg-notes';
    const managed = Object.assign(new Map([[name, null]]), { unpublished: new Set([name]) });
    jest.mocked(discoverManagedPackages).mockResolvedValueOnce(managed);
    mockHub.mockResolvedValue([hubCard(name)]);
    mockGetFiles.mockResolvedValue(publicListing([name]));
    mockManifest.mockResolvedValue({ version: '1.0.0' });
    const { all } = await buildCatalog();
    expect(all.find(c => c.name === name)).toMatchObject({ installed_version: '1.0.0', installed_unpublished: true });
});

test('only a verified missing registration permits retry of an installed extension after a first install reset', async () => {
    const name = 'notes';
    mockHub.mockResolvedValue([hubCard(name)]);
    mockGetFiles.mockResolvedValue(publicListing([name]));
    mockManifest.mockResolvedValue({ version: '1.0.0', neoExtensions: { apiVersion: 1, features: {} } });
    const discover = jest.mocked(discoverManagedPackages);
    const retry = async () => !!(await buildCatalog()).all.find(c => c.name === name)?.installed_unpublished;
    discover.mockResolvedValueOnce(Object.assign(new Map(), { registryNames: new Set<string>() }));
    expect(await retry()).toBe(true);
    discover.mockRejectedValueOnce(new Error('registry unavailable'));
    expect(await retry()).toBe(false);
    discover.mockResolvedValueOnce(Object.assign(new Map(), { registryNames: new Set([name]) }));
    expect(await retry()).toBe(false);
    mockManifest.mockResolvedValue({ version: '1.0.0' });
    discover.mockResolvedValueOnce(Object.assign(new Map(), { registryNames: new Set<string>() }));
    expect(await retry()).toBe(false);
});

test('an installed version alone is not a downloadable release even when the Hub is online', async () => {
    const name = 'neo-pkg-installed';
    mockHub.mockResolvedValue([]);
    mockGetFiles.mockResolvedValue(publicListing([name]));
    mockManifest.mockResolvedValue({ version: '1.0.0' });
    jest.mocked(discoverManagedPackages).mockResolvedValueOnce(Object.assign(new Map([[name, null]]), { unpublished: new Set([name]) }));
    const { all: pkgs } = await buildCatalog();
    expect(pkgs[0]).toMatchObject({ name, installed_version: '1.0.0', installed_unpublished: true, versions: [] });
});

test.each(['exception', 'error response'])('a failed public listing is distinct from a confirmed empty directory (%s)', async failure => {
    if (failure === 'exception') mockGetFiles.mockRejectedValueOnce(Error('offline'));
    else mockGetFiles.mockResolvedValueOnce({ data: { success: false } });
    expect(await buildCatalog()).toMatchObject({ installedScanFailed: true });
    mockGetFiles.mockResolvedValueOnce({ data: { isDir: true, children: [] } });
    expect((await buildCatalog()).installedScanFailed).toBeFalsy();
});

test('a successful empty public listing can omit children and still confirm removal', async () => {
    mockGetFiles.mockResolvedValueOnce({ success: true, data: { isDir: true, name: 'public', gitClone: false } });
    expect((await buildCatalog()).installedScanFailed).toBeFalsy();
    for (const response of [{ success: false, data: { isDir: true } }, { data: { isDir: false } }, { data: { isDir: true, children: {} } }]) {
        mockGetFiles.mockResolvedValueOnce(response);
        expect((await buildCatalog()).installedScanFailed).toBe(true);
    }
});

test.each([true, false])('a stale registration cannot turn a foreign folder into an installation (scan metadata: %s)', async scanned => {
    mockGetFiles.mockResolvedValue(publicListing(['stage']));
    const manifest = { name: 'neo-pkg-other', version: '1.0.0' };
    if (scanned) mockInstalledDirs.mockReturnValue({ stage: { ...manifest, git: false } });
    mockManifest.mockResolvedValue(manifest);
    jest.mocked(discoverManagedPackages).mockResolvedValueOnce(new Map([['stage', null]]));
    const onLocal = jest.fn();
    const result = await buildCatalog({ onLocal });
    for (const pass of [onLocal.mock.calls[0][0], result]) expect(pass.all).toEqual([]);
});

test('a stale registration and an unnamed project do not authorize package actions', async () => {
    mockGetFiles.mockResolvedValue(publicListing(['stage']));
    mockManifest.mockResolvedValue({ version: '1.0.0' });
    jest.mocked(discoverManagedPackages).mockResolvedValueOnce(Object.assign(new Map([['stage', null]]), { unpublished: new Set(['stage']) }));
    const result = await buildCatalog();
    expect(result.all.some(card => card.installed_frontend || card.installed_unpublished)).toBe(false);
});

test.each(['missing directory', 'other name', 'changed declaration', 'no registration', 'no evidence', 'name only'])(
    'a scan cannot authorize a non-prefixed installation with %s', async kind => {
        mockHub.mockRejectedValue(Error('offline'));
        const name = 'notes';
        mockGetFiles.mockResolvedValue(publicListing(kind === 'missing directory' ? [] : [name]));
        mockInstalledIcons.mockReturnValue({});
        mockInstalledDirs.mockReturnValue(kind === 'no evidence' ? {} : {
            notes: { name: kind === 'other name' ? 'other' : name, version: kind === 'name only' ? undefined : '1.0.0', git: false },
        });
        if (kind === 'changed declaration') mockManifest.mockResolvedValue({ name: 'other', version: '1.0.0' });
        else mockManifest.mockRejectedValue(Error('temporary failure'));
        if (kind !== 'no registration') jest.mocked(discoverManagedPackages).mockResolvedValueOnce(new Map([[name, null]]));
        const result = await buildCatalog();
        expect(result.all.some(card => card.installed_frontend || card.installed_unpublished || card.stray?.removable)).toBe(false);
    }
);
