// issue #1587 — WHERE A PACKAGE COMES FROM, AND WHAT THE PANEL KNOWS WHEN.
//
// The whole App Store panel, clicked like a user, against a fake server and a fake hub.
// Only the wire is faked (TQL, the file API, the hub fetch), and the assertions are on
// what reaches the server and what the user reads — never on a helper in between. That
// is on purpose: the defects this file pins lived BETWEEN modules that each had green
// tests of their own.
//
//   1. one version is one row, however the hub's tag and the archive's package.json
//      spell it, and the row installs from the place it says it does — picked in the
//      menu or pulled in as a dependency;
//   2. what the SERVER knows (installed packages, archives) is used the moment it is
//      known. The hub only ever adds to it: a hub that never answers must not hide a
//      dependent from an uninstall, or an archive from an install;
//   3. builds of the catalog overlap (open, Refresh, search, a finished command), and
//      the one started last is the one that counts, in whatever order they end.

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RecoilRoot, useSetRecoilState } from 'recoil';
import { AppStoreSide } from './index';
import { gActivePkgView, gOpenPkgViews, gServerVersion } from '@/recoil/appStore';
import { resetPkgHubBackoff } from '@/api/repository/appStore';
import { getFileList } from '@/api/repository/api';
import { invalidateLocalArchiveCache } from '@/api/repository/onpremCatalog';
import i18n from '@/i18n';
import { buildCatalog, resetCatalogSyncTime } from './catalog';
import { READ_TIMEOUT_MS } from './pkgLifecycle/answerWithin';
import { stepReadManifest } from './pkgLifecycle/steps/readManifest';
import { packageStatus, planStateFromCatalog } from './pkgPlan';
import { installedChecks, statusText, stepFailureText } from './pkgPlanText';
import { resetCatalogRebuild } from './rebuildCatalog';

type Manifest = { name: string; version: string; neoDependencies?: Record<string, string>; minServerVersion?: string };

/** The server: what is unpacked under /public/, the archives next to it, and every request that would install something. */
const mockServer = {
    installed: new Map<string, Manifest>(),
    staged: new Map<string, Manifest>(),
    registered: new Set<string>(),
    archives: [] as Manifest[],
    requests: [] as string[],
    experiment: false,
    /** Holds the scan, or a removal, until the test lets it through. */
    scanning: undefined as Promise<void> | undefined,
    removing: undefined as Promise<void> | undefined,
    /** The file api refuses: the listing of /public/, or these packages' package.json. */
    listingFails: false,
    unreadable: new Set<string>(),
};
const REFUSED = { status: 500, headers: {}, data: { success: false, reason: 'disk error' } };
/** What `github.com/machbase/<name>@<tag>` would hand over. */
const releases = new Map<string, Manifest>();

const rows = (...lines: string[]) => ({ data: { success: true, data: { rows: lines } } });
/** What a command of the server's shell answers: what it printed, then its exit code. */
const ran = (exit: number, ...said: string[]) => rows('> repl', ...said, `__PKG_EXIT__${exit}`);
const mockTql = async (tql: string, params?: Record<string, string>) => {
    if (tql.includes('managed-packages.v1')) {
        const registryNames = [...mockServer.registered];
        const records = registryNames.map(name => ({ name, job: null, unpublished: false }));
        return rows(JSON.stringify({ marker: 'managed-packages.v1', records, registryNames, retries: [] }));
    }
    if (params?.path?.endsWith('/package.json')) {
        const name = params.path.split('/')[3];
        const manifest = mockServer.installed.get(name);
        const result = mockServer.unreadable.has(name) ? { status: 'error', reason: 'disk error' } : manifest ? { status: 'ok', manifest } : { status: 'missing' };
        return rows(JSON.stringify({ path: params.path, result }));
    }
    if (params?.operation) {
        const { name, operation, generation, jobId } = params;
        const reply = (value: unknown, reason?: string) =>
            rows(JSON.stringify({ marker: 'neo.job.v1', jobId, generation, operation, result: reason ? { ok: false, reason } : { ok: true, value } }));
        switch (operation) {
            case 'hub-release': {
                const repo = params.repo.split('/')[1];
                mockServer.requests.push(`github ${repo}@${params.tag}`);
                const manifest = releases.get(`${repo}@${params.tag}`);
                if (!manifest) return reply(null, 'Clone failed: could not resolve host');
                if (params.deferMerge) mockServer.staged.set(jobId, manifest);
                else mockServer.installed.set(name, manifest);
                return reply({ manifest, targets: [] });
            }
            case 'archive-release': {
                mockServer.requests.push(`archive ${name}@${params.version}`);
                const archive = mockServer.archives.find((a) => a.name === name && a.version === params.version);
                if (!archive) return reply(null, 'no matching archive');
                if (params.deferMerge) mockServer.staged.set(jobId, archive);
                else mockServer.installed.set(name, archive);
                return reply(archive);
            }
            case 'merge-release': {
                const staged = mockServer.staged.get(jobId);
                if (!staged) return reply(null, 'Missing staged release');
                mockServer.installed.set(name, staged);
                mockServer.staged.delete(jobId);
                return reply(null);
            }
            case 'delete-package':
                await mockServer.removing;
                mockServer.requests.push(`remove ${name}`);
                mockServer.installed.delete(name);
                return reply(null);
            case 'verify-removal': return mockServer.installed.has(name) ? reply(null, 'Package remains') : reply('');
            case 'finish':
                if (params.expectedKind === 'uninstall') {
                    if (mockServer.installed.has(name)) return reply({ outcome: 'failed', reason: 'Package remains', needsRecovery: true });
                    return reply({ stage: 'uninstall-confirmed', outcome: 'succeeded', reason: '', gone: true });
                }
                return reply({ outcome: params.outcome, reason: params.reason });
            case 'unpublish': return reply('missing');
            case 'delete-registration': return reply(false);
            case 'admit':
            case 'delete-assets': return reply(null);
            default: throw new Error(`Unexpected operation: ${operation}`);
        }
    }
    const argv: string[] = JSON.parse(/process\.exec\.apply\(process,(\[.*?\])\)/.exec(params?.code ?? '')?.[1] ?? '[]');
    if (argv[1] === 'copy') {
        const [, repo, tag] = /github\.com\/machbase\/([\w-]+)@(.+)/.exec(argv[argv.length - 2]) ?? [];
        mockServer.requests.push(`github ${repo}@${tag}`);
        const release = releases.get(`${repo}@${tag}`);
        if (!release) return ran(1, 'Clone failed: could not resolve host');
        mockServer.installed.set(repo, release);
        return ran(0, 'copied');
    }
    if (params?.staging) {
        mockServer.requests.push(`archive ${params.name}@${params.version}`);
        const archive = mockServer.archives.find((a) => a.name === params.name && a.version === params.version);
        if (!archive) return rows(`__PKG_SCRIPT_ERROR__ no archive holds ${params.name} ${params.version}`);
        mockServer.installed.set(archive.name, archive);
        return rows('extracted');
    }
    if (argv[0] === 'rm') {
        const removed = argv[argv.length - 1].split('/')[3];
        await mockServer.removing;
        mockServer.requests.push(`remove ${removed}`);
        mockServer.installed.delete(removed);
        return ran(0);
    }
    if (tql.includes('scanReport')) {
        // what the server had when it was asked, however late the answer is
        const had = [...mockServer.installed.entries()];
        await mockServer.scanning;
        const archives = mockServer.archives.map((a, i) => ({
            archive: `${a.name}-${i}.zip`,
            name: a.name,
            version: a.version,
            minServer: a.minServerVersion,
            neoDependencies: a.neoDependencies,
        }));
        const readable = had.filter(([dir]) => !mockServer.unreadable.has(dir));
        const installedNames = Object.fromEntries(readable.map(([dir, m]) => [dir, m.name]));
        const installedDirs = Object.fromEntries(readable.map(([dir, { name, version }]) => [dir, { name, version, git: false }]));
        return rows(JSON.stringify({ archives, installedIcons: {}, installedNames, installedDirs }));
    }
    return rows('ok');
};

jest.mock('@/api/repository/appStore', () => ({
    ...jest.requireActual('@/api/repository/appStore'),
    postPackageJob: (tql: string, params: Record<string, string>, current: () => boolean) => {
        if (!current()) throw new Error('Login session changed.');
        return jest.requireMock('@/api/repository/machiot').getTqlChart(tql, 'pkg', undefined, params);
    },
}));
jest.mock('@/api/repository/machiot', () => ({
    ...jest.requireActual('@/api/repository/machiot'),
    getTqlChart: jest.fn((tql: string, _type: string, _x: unknown, params?: Record<string, string>) => mockTql(tql, params)),
}));
jest.mock('@/api/repository/fileTree', () => ({
    ...jest.requireActual('@/api/repository/fileTree'),
    getFiles: jest.fn(async (path: string) => {
        if (mockServer.listingFails && path.startsWith('/public')) return REFUSED;
        const [, name] = /^\/public\/([^/]+)\/$/.exec(path) ?? [];
        if (name) return { status: 200, data: { isDir: true, children: mockServer.installed.has(name) ? [{ name: 'package.json', isDir: false }] : [] } };
        return { status: 200, data: { isDir: true, children: [...mockServer.installed.keys()].map((n) => ({ name: n, isDir: true })) } };
    }),
}));
jest.mock('@/api/repository/api', () => ({
    ...jest.requireActual('@/api/repository/api'),
    getFileList: jest.fn(async (_f: string, path: string) => {
        const name = path.split('/')[2];
        if (mockServer.unreadable.has(name)) return REFUSED;
        const manifest = mockServer.installed.get(name);
        return manifest ? { status: 200, headers: {}, data: manifest } : { status: 404, headers: {}, data: {} };
    }),
}));
jest.mock('@/api/repository/login', () => ({ getLogin: jest.fn(async () => ({ success: true, experimentMode: mockServer.experiment })) }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn(() => true), getUserName: jest.fn(() => 'sys') }));

const github = (name: string) => ({
    organization: 'machbase',
    repo: name,
    full_name: `machbase/${name}`,
    html_url: '',
    default_branch: 'main',
    language: '',
    license: null,
    stargazers_count: 0,
    forks_count: 0,
});
type HubVersion = { version: string; minServer?: string; neoDependencies?: Record<string, string> };
const hubEntry = (name: string, versions: HubVersion[]) => {
    for (const v of versions) releases.set(`${name}@${v.version}`, { name, version: v.version.replace(/^v/i, ''), neoDependencies: v.neoDependencies });
    return {
        name,
        description: `${name} description`,
        version: versions[0].version,
        versions: versions.map((v) => ({ minServer: '', ...v })),
        github: github(name),
    };
};

/** The hub: answers at once, or when the test says so — with entries, or not at all. */
type Answer = (entries: unknown[] | Error) => void;
let asked: Answer[] = [];
/** Answers what the hub was asked last. */
const answerHub: Answer = (a) => asked[asked.length - 1](a);
const hub = { entries: [] as unknown[], hold: false };
beforeEach(() => {
    localStorage.clear();
    mockServer.installed.clear();
    mockServer.staged.clear();
    mockServer.registered.clear();
    Object.assign(mockServer, { archives: [], requests: [], experiment: false, scanning: undefined, removing: undefined, listingFails: false, unreadable: new Set() });
    asked = [];
    releases.clear();
    hub.entries = [];
    hub.hold = false;
    resetPkgHubBackoff();
    invalidateLocalArchiveCache();
    resetCatalogSyncTime();
    resetCatalogRebuild();
    (global as any).fetch = jest.fn((url: string) => {
        if (!String(url).includes('neo-pkg-hub')) return Promise.reject(new Error('no health controller'));
        const ok = (entries: unknown[]) => ({ ok: true, json: async () => entries });
        if (!hub.hold) return Promise.resolve(ok(hub.entries));
        return new Promise((resolve, reject) => {
            asked.push((a) => (a instanceof Error ? reject(a) : resolve(ok(a))));
        });
    });
});

const card = (name: string) => within(screen.getByTestId(`package-item-${name}`));
const dialog = () => within(screen.getByTestId('pkg-plan-dialog'));
const renderPanel = () =>
    render(
        <RecoilRoot initializeState={({ set }) => set(gServerVersion, 'v8.7.3')}>
            <AppStoreSide />
        </RecoilRoot>,
    );
/** Opens the panel and waits for `name`'s card. */
const openPanel = async (name: string) => {
    renderPanel();
    await screen.findByTestId(`package-item-${name}`, undefined, { timeout: 3000 });
    if (!hub.hold) await settle();
};
const press = async (el: HTMLElement) => act(async () => void fireEvent.click(el));
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
/** The hub is asked for the `n`th time, and everything known without it is on screen. */
const hubAsked = async (n: number) => {
    await waitFor(() => expect(asked).toHaveLength(n), { timeout: 3000 });
    await settle();
};
/** One of the hub's requests ends: answered, or given up. */
const hubEnds = async (n: number, a: unknown[] | Error) => {
    await act(async () => asked[n - 1](a));
    await settle();
};
const refresh = () => press(screen.getAllByRole('button')[0]);
const cards = () =>
    [...document.querySelectorAll('[data-testid^="package-item-"]')].map((e) => (e.getAttribute('data-testid') ?? '').replace('package-item-', ''));
/** Confirms the open window and waits for the run to end. */
const confirm = async (label: string) => {
    await press(dialog().getByRole('button', { name: label }));
    await waitFor(() => expect(screen.queryByText('Working…')).not.toBeInTheDocument(), { timeout: 5000 });
};
/** Uninstall is in the card's version window, not on the card (#1610). */
const askUninstall = async (name: string) => {
    expect(card(name).queryByRole('button', { name: 'Uninstall' })).not.toBeInTheDocument();
    await press(card(name).getByRole('button', { name: 'Select version' }));
    await press(within(screen.getByTestId('pkg-version-menu')).getByRole('button', { name: 'Uninstall' }));
    expect(screen.queryByTestId('pkg-version-menu')).not.toBeInTheDocument();
};
const planRows = () =>
    [...screen.getByTestId('pkg-plan-dialog').querySelectorAll('.pkg-plan-row')].map((r) =>
        [...r.querySelectorAll('td')]
            .slice(0, 4)
            .map((c) => c.textContent)
            .join(' ')
            .trim(),
    );

test.each(['timeout', 'empty response', 'server reason'])('package.json %s in the install step and installed card', async source => {
    const name = 'neo-pkg-demo';
    mockServer.installed.set(name, { name, version: '1.0.0' });
    const raw = source === 'empty response' ? 'no answer' : 'no answer in 10 seconds';
    const response = source === 'timeout' ? new Promise(() => undefined) :
        Promise.resolve(source === 'empty response' ? undefined : { ...REFUSED, data: { success: false, reason: raw } });
    const read = getFileList as jest.Mock;
    read.mockReturnValueOnce(response).mockReturnValueOnce(response);
    jest.useFakeTimers();
    try {
        const step = stepReadManifest({ appName: name, fullName: '', logs: [] });
        const catalog = buildCatalog();
        await jest.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
        const failure = await step;
        if (failure.ok) throw new Error('Expected a failed manifest read');
        expect(failure.reason).toBe(`its package.json could not be read — ${raw}`);
        const { all, mode } = await catalog;
        const state = planStateFromCatalog(all, '8.7.3', mode);
        const translations = source === 'timeout'
            ? { ko: '10초 동안 응답이 없습니다', ja: '10秒以内に応答がありませんでした', zh: '10 秒内未收到响应' }
            : { ko: '응답이 없습니다', ja: '応答がありません', zh: '未收到响应' };
        for (const [lang, text] of Object.entries({ en: raw, ...translations })) {
            const t = i18n.getFixedT(lang);
            const expected = source === 'server reason' ? raw : text;
            expect(stepFailureText(failure, t)).toContain(expected);
            expect(installedChecks(state, name, t)[0].text).toContain(expected);
            expect(statusText(packageStatus(state, name), state.serverVersion, t).title).toContain(expected);
        }
        expect(mockServer.requests).toEqual([]);
    } finally {
        jest.useRealTimers();
    }
});

describe('one version, one row, one place it comes from', () => {
    // [the hub's release tag, the archive's package.json version]
    const SPELLINGS = [
        ['1.0.0', '1.0.0'],
        ['v1.0.0', '1.0.0'],
        ['1.0.0', 'v1.0.0'],
        ['v1.0.0', 'v1.0.0'],
        ['V1.0.0', '1.0.0'],
        ['v1.0.0-rc.1', '1.0.0-rc.1'],
    ];

    test.each(SPELLINGS)('hub %s + archive %s: the menu lists it once, as the archive, and installs the archive', async (tag, own) => {
        hub.entries = [hubEntry('neo-pkg-a', [{ version: tag }, { version: 'v0.9.0' }])];
        mockServer.archives = [{ name: 'neo-pkg-a', version: own }];
        await openPanel('neo-pkg-a');

        await press(card('neo-pkg-a').getByRole('button', { name: 'Select version' }));
        const menu = screen.getByTestId('pkg-version-menu');
        const shown = [...menu.querySelectorAll('.pkg-version-menu-row')].map((r) => (r.textContent ?? '').replace('default', '').trim());
        expect(shown).toEqual([`${own.replace(/^v/i, '')}local`, '0.9.0']);

        await press(within(menu).getByRole('button', { name: `Install ${own.replace(/^v/i, '')}` }));
        await confirm('Install');
        // its own spelling: the server finds the file by the version its package.json states
        expect(mockServer.requests).toEqual([`archive neo-pkg-a@${own}`]);
        expect(mockServer.installed.has('neo-pkg-a')).toBe(true);
    });

    test.each(SPELLINGS)('hub %s + archive %s: pulled in as a dependency, it is the archive too', async (tag, own) => {
        const range = tag.includes('-') ? '^1.0.0-rc.0' : '^1.0.0';
        hub.entries = [hubEntry('neo-pkg-a', [{ version: tag }]), hubEntry('neo-pkg-app', [{ version: 'v2.0.0', neoDependencies: { 'neo-pkg-a': range } }])];
        mockServer.archives = [{ name: 'neo-pkg-a', version: own }];
        await openPanel('neo-pkg-app');

        await press(card('neo-pkg-app').getByRole('button', { name: 'Install' }));
        await confirm('Install');
        expect(mockServer.requests).toEqual([`archive neo-pkg-a@${own}`, 'github neo-pkg-app@v2.0.0']);
    });

    test('hub only: GitHub is asked for the release tag exactly as it is spelled', async () => {
        hub.entries = [hubEntry('neo-pkg-a', [{ version: 'v1.0.0' }])];
        await openPanel('neo-pkg-a');
        await press(card('neo-pkg-a').getByRole('button', { name: 'Install' }));
        await confirm('Install');
        expect(mockServer.requests).toEqual(['github neo-pkg-a@v1.0.0']);
    });

    test('what the archive says it needs is what is checked, not what the hub says of the same version', async () => {
        hub.entries = [hubEntry('neo-pkg-a', [{ version: 'v1.0.0' }]), hubEntry('neo-pkg-b', [{ version: 'v1.4.0' }])];
        mockServer.archives = [{ name: 'neo-pkg-a', version: '1.0.0', neoDependencies: { 'neo-pkg-b': '^1.0.0' } }];
        await openPanel('neo-pkg-a');
        await press(card('neo-pkg-a').getByRole('button', { name: 'Install' }));
        expect(planRows()).toEqual(['Install neo-pkg-b — v1.4.0', 'Install neo-pkg-a — v1.0.0']);
    });

    test('an installed copy spelled with a v is the installed version, not an update', async () => {
        mockServer.installed.set('neo-pkg-a', { name: 'neo-pkg-a', version: 'v1.0.0' });
        hub.entries = [hubEntry('neo-pkg-a', [{ version: '1.0.0' }])];
        await openPanel('neo-pkg-a');
        expect(card('neo-pkg-a').queryByRole('button', { name: 'Update' })).not.toBeInTheDocument();
    });
});

describe('the hub has not answered yet', () => {
    beforeEach(() => {
        hub.hold = true;
    });

    test('an uninstall already lists the installed packages that use it', async () => {
        mockServer.installed.set('neo-pkg-media', { name: 'neo-pkg-media', version: '1.0.0' });
        mockServer.installed.set('neo-pkg-player', { name: 'neo-pkg-player', version: '1.0.0', neoDependencies: { 'neo-pkg-media': '^1.0.0' } });
        await openPanel('neo-pkg-media');

        await askUninstall('neo-pkg-media');
        expect(planRows()).toEqual(['Remove neo-pkg-media v1.0.0 —', 'Stops working neo-pkg-player v1.0.0 v1.0.0']);
        expect(dialog().getByRole('button', { name: 'Uninstall anyway' })).toBeEnabled();
    });

    test('an installed package that is missing something says so at once', async () => {
        mockServer.installed.set('neo-pkg-player', { name: 'neo-pkg-player', version: '1.0.0', neoDependencies: { 'neo-pkg-media': '^1.0.0' } });
        await openPanel('neo-pkg-player');
        expect(card('neo-pkg-player').getByTestId('package-status')).toHaveTextContent('Needs media');
    });

    test('an archive whose needs are on this server too installs without waiting', async () => {
        mockServer.archives = [
            { name: 'neo-pkg-app', version: '1.0.0', neoDependencies: { 'neo-pkg-core': '^1.0.0' } },
            { name: 'neo-pkg-core', version: '1.2.0' },
        ];
        await openPanel('neo-pkg-app');
        await press(card('neo-pkg-app').getByRole('button', { name: 'Install' }));
        expect(planRows()).toEqual(['Install neo-pkg-core — v1.2.0', 'Install neo-pkg-app — v1.0.0']);
        await press(dialog().getByRole('button', { name: 'Install' }));
        await waitFor(() => expect(mockServer.requests).toEqual(['archive neo-pkg-core@1.2.0', 'archive neo-pkg-app@1.0.0']), { timeout: 5000 });
    });

    test('something only the hub could have is being looked for, not refused — and the open window follows the answer', async () => {
        mockServer.archives = [{ name: 'neo-pkg-app', version: '1.0.0', neoDependencies: { 'neo-pkg-core': '^1.0.0' } }];
        await openPanel('neo-pkg-app');
        await press(card('neo-pkg-app').getByRole('button', { name: 'Install' }));
        expect(dialog().getByText(/Looking for neo-pkg-core on the hub/)).toBeInTheDocument();
        expect(dialog().queryByRole('alert')).not.toBeInTheDocument();
        expect(dialog().getByRole('button', { name: 'Install' })).toBeDisabled();

        await act(async () => answerHub([hubEntry('neo-pkg-core', [{ version: 'v1.3.0' }])]));
        await waitFor(() => expect(planRows()).toEqual(['Install neo-pkg-core — v1.3.0', 'Install neo-pkg-app — v1.0.0']));
        expect(dialog().getByRole('button', { name: 'Install' })).toBeEnabled();
    });

    test('…and is refused, with the reason, once the hub turns out to be unreachable', async () => {
        mockServer.archives = [{ name: 'neo-pkg-app', version: '1.0.0', neoDependencies: { 'neo-pkg-core': '^1.0.0' } }];
        await openPanel('neo-pkg-app');
        await press(card('neo-pkg-app').getByRole('button', { name: 'Install' }));
        await act(async () => answerHub(new Error('aborted')));
        await waitFor(() => expect(dialog().getByRole('alert')).toHaveTextContent('the hub is unreachable'));
        expect(dialog().getByRole('button', { name: 'Install' })).toBeDisabled();
    });

    test('a rebuild keeps what the hub said last, and adds what the server has now', async () => {
        hub.hold = false;
        hub.entries = [
            hubEntry('neo-pkg-app', [{ version: 'v1.0.0', neoDependencies: { 'neo-pkg-core': '^1.0.0', 'neo-pkg-new': '^1.0.0' } }]),
            hubEntry('neo-pkg-core', [{ version: 'v1.0.0' }]),
        ];
        mockServer.installed.set('neo-pkg-app', {
            name: 'neo-pkg-app',
            version: '1.0.0',
            neoDependencies: { 'neo-pkg-core': '^1.0.0', 'neo-pkg-new': '^1.0.0' },
        });
        await openPanel('neo-pkg-app');
        // neo-pkg-new is nowhere: no repair
        await waitFor(() => expect(card('neo-pkg-app').getByTestId('package-status')).toHaveTextContent('Needs core +1'));
        expect(card('neo-pkg-app').queryByRole('button', { name: 'Repair' })).not.toBeInTheDocument();

        // its archive is put on the server, and Refresh runs into a hub that hangs
        mockServer.archives = [{ name: 'neo-pkg-new', version: '1.0.0' }];
        hub.hold = true;
        await refresh();
        await press(await waitFor(() => card('neo-pkg-app').getByRole('button', { name: 'Repair' }), { timeout: 3000 }));
        // core still from the hub's last answer, the new one from the server
        await press(dialog().getByRole('button', { name: 'Install 2 packages' }));
        await waitFor(() => expect(mockServer.requests).toEqual(['github neo-pkg-core@v1.0.0', 'archive neo-pkg-new@1.0.0']), { timeout: 5000 });
    });
});

describe('builds that overlap', () => {
    const gaveUp = new Error('aborted');
    beforeEach(() => {
        hub.hold = true;
    });

    test('a removed package stays removed when an older build ends last', async () => {
        mockServer.installed.set('neo-pkg-media', { name: 'neo-pkg-media', version: '1.0.0' });
        await openPanel('neo-pkg-media'); // 1: hangs
        await askUninstall('neo-pkg-media');
        await press(dialog().getByRole('button', { name: 'Uninstall' }));
        await hubAsked(3); // 2: the look right before it ran
        await hubEnds(3, [hubEntry('neo-pkg-other', [{ version: 'v1.0.0' }])]);
        expect(cards()).toEqual(['neo-pkg-other']);

        await hubEnds(1, gaveUp);
        expect(cards()).toEqual(['neo-pkg-other']);
    });

    test('a package installed a moment ago still counts as one that uses another', async () => {
        mockServer.installed.set('neo-pkg-media', { name: 'neo-pkg-media', version: '1.0.0' });
        mockServer.archives = [{ name: 'neo-pkg-player', version: '1.0.0', neoDependencies: { 'neo-pkg-media': '^1.0.0' } }];
        await openPanel('neo-pkg-player'); // 1: hangs
        await press(card('neo-pkg-player').getByRole('button', { name: 'Install' }));
        await confirm('Install');
        await hubAsked(3);
        await hubEnds(3, []);
        await press(dialog().getAllByRole('button', { name: 'Close' }).pop() as HTMLElement);
        await hubEnds(1, gaveUp);

        await askUninstall('neo-pkg-media');
        expect(planRows()).toContain('Stops working neo-pkg-player v1.0.0 v1.0.0');
    });

    test.each([
        ['an older request fails after a newer one was answered', 2],
        ['two requests hang and the older one gives up', 1],
    ])('what the hub said last is not lost: %s', async (_, answered) => {
        mockServer.archives = [{ name: 'neo-pkg-app', version: '1.0.0', neoDependencies: { 'neo-pkg-core': '^1.0.0' } }];
        await openPanel('neo-pkg-app');
        if (answered === 1) await hubEnds(1, [hubEntry('neo-pkg-core', [{ version: 'v1.3.0' }])]);
        await refresh();
        await hubAsked(2);
        if (answered === 2) await hubEnds(2, [hubEntry('neo-pkg-core', [{ version: 'v1.3.0' }])]);
        else {
            await refresh();
            await hubAsked(3);
        }
        await hubEnds(answered === 2 ? 1 : 2, gaveUp);

        await refresh(); // and once more: the hub is being asked
        await hubAsked(answered === 2 ? 3 : 4);
        expect(cards()).toEqual(['neo-pkg-app', 'neo-pkg-core']);
        await press(card('neo-pkg-app').getByRole('button', { name: 'Install' }));
        expect(planRows()).toEqual(['Install neo-pkg-core — v1.3.0', 'Install neo-pkg-app — v1.0.0']);
    });

    test('experiment mode switched off: what only it lists is gone before the other list answers', async () => {
        mockServer.experiment = true;
        mockServer.archives = [{ name: 'neo-pkg-app', version: '1.0.0' }];
        await openPanel('neo-pkg-app');
        await hubEnds(1, [hubEntry('neo-pkg-unreleased', [{ version: 'v0.1.0' }])]);
        expect(cards()).toContain('neo-pkg-unreleased');

        mockServer.experiment = false;
        await refresh();
        await hubAsked(2);
        expect(cards()).toEqual(['neo-pkg-app']);
    });

    test('a finished command does not wait for the hub', async () => {
        mockServer.installed.set('neo-pkg-media', { name: 'neo-pkg-media', version: '1.0.0' });
        await openPanel('neo-pkg-media');
        await askUninstall('neo-pkg-media');
        await confirm('Uninstall'); // (the hub never answers here)
        expect(mockServer.requests).toEqual(['remove neo-pkg-media']);
        await waitFor(() => expect(cards()).toEqual([]));
    });

    test('a search typed while a command runs still holds when it has finished', async () => {
        mockServer.installed.set('neo-pkg-media', { name: 'neo-pkg-media', version: '1.0.0' });
        mockServer.installed.set('neo-pkg-player', { name: 'neo-pkg-player', version: '1.0.0' });
        mockServer.installed.set('neo-pkg-web', { name: 'neo-pkg-web', version: '1.0.0' });
        await openPanel('neo-pkg-media');
        let remove: () => void = () => {};
        mockServer.removing = new Promise((resolve) => (remove = resolve));
        await askUninstall('neo-pkg-media');
        await press(dialog().getByRole('button', { name: 'Uninstall' }));

        await press(screen.getByTestId('packages-search-toggle'));
        await act(async () => void fireEvent.change(screen.getByTestId('packages-search'), { target: { value: 'player' } }));
        await hubAsked(3);
        expect(cards()).toEqual(['neo-pkg-player']);

        await act(async () => remove());
        await hubAsked(4);
        await hubEnds(4, []);
        expect(mockServer.requests).toEqual(['remove neo-pkg-media']);
        expect(cards()).toEqual(['neo-pkg-player']);
    });

    test('the archive in an open window is taken off the server: refused, not fetched from GitHub instead', async () => {
        const entries = [hubEntry('neo-pkg-app', [{ version: 'v0.9.0' }])];
        mockServer.archives = [{ name: 'neo-pkg-app', version: '1.0.0' }];
        await openPanel('neo-pkg-app');
        await hubEnds(1, entries);

        let scanned: () => void = () => {};
        mockServer.scanning = new Promise((resolve) => (scanned = resolve));
        mockServer.archives = [];
        await refresh();
        await press(card('neo-pkg-app').getByRole('button', { name: 'Select version' }));
        await press(within(screen.getByTestId('pkg-version-menu')).getByRole('button', { name: 'Install 1.0.0' }));
        expect(planRows()).toEqual(['Install neo-pkg-app — v1.0.0']);

        await act(async () => scanned());
        await settle();
        expect(dialog().getByRole('button', { name: 'Install' })).toBeDisabled();
        expect(mockServer.requests).toEqual([]);
    });

    test('a typed version waits until the hub has said where the package lives', async () => {
        mockServer.experiment = true;
        localStorage.setItem('experimentMode', 'true');
        mockServer.archives = [{ name: 'neo-pkg-app', version: '1.0.0' }];
        await openPanel('neo-pkg-app');
        await press(card('neo-pkg-app').getByRole('button', { name: 'Select version' }));
        const menu = within(screen.getByTestId('pkg-version-menu'));
        await press(menu.getByText('Other version…'));
        await act(async () => void fireEvent.change(menu.getByLabelText('install another version'), { target: { value: 'v2.0.0-dev' } }));
        expect(menu.getByRole('button', { name: 'Install v2.0.0-dev' })).toBeDisabled();

        releases.set('neo-pkg-app@v2.0.0-dev', { name: 'neo-pkg-app', version: '2.0.0-dev' });
        await hubEnds(1, [hubEntry('neo-pkg-app', [{ version: 'v0.9.0' }])]);
        await press(menu.getByRole('button', { name: 'Install v2.0.0-dev' }));
        await confirm('Install');
        expect(mockServer.requests).toEqual(['github neo-pkg-app@v2.0.0-dev']);
    });
});

describe('a window that is open while things change', () => {
    const gaveUp = new Error('aborted');
    beforeEach(() => {
        hub.hold = true;
    });
    const openWithHub = async (name: string, entries: unknown[]) => {
        render(
            <RecoilRoot initializeState={({ set }) => set(gServerVersion, 'v8.7.3')}>
                <AppStoreSide />
            </RecoilRoot>,
        );
        await hubAsked(1);
        await hubEnds(1, entries);
        expect(cards()).toContain(name);
    };

    test('a plain Install opened before the hub is found unreachable moves to the version that can be installed', async () => {
        mockServer.archives = [
            { name: 'neo-pkg-app', version: '2.0.0', neoDependencies: { 'neo-pkg-core': '^2.0.0' } },
            { name: 'neo-pkg-app', version: '1.0.0', neoDependencies: { 'neo-pkg-core': '^1.0.0' } },
            { name: 'neo-pkg-core', version: '1.2.0' },
        ];
        await openPanel('neo-pkg-app');
        await press(card('neo-pkg-app').getByRole('button', { name: 'Install' }));
        expect(screen.getByText('Install neo-pkg-app v2.0.0')).toBeInTheDocument();
        await hubEnds(1, gaveUp);
        expect(screen.getByText('Install neo-pkg-app v1.0.0')).toBeInTheDocument();
        // it said v2.0.0 when it opened: that has to be noticed before anything runs
        expect(dialog().queryByRole('button', { name: 'Install' })).not.toBeInTheDocument();
        await press(dialog().getByRole('button', { name: 'Accept change' }));
        expect(dialog().getByRole('button', { name: 'Install' })).toBeEnabled();
    });

    test('the archive a plain Install would unpack is taken away: the other version is not installed unnoticed', async () => {
        mockServer.archives = [{ name: 'neo-pkg-app', version: '1.0.0' }];
        await openWithHub('neo-pkg-app', [hubEntry('neo-pkg-app', [{ version: 'v0.9.0' }])]);
        await press(card('neo-pkg-app').getByRole('button', { name: 'Install' }));
        expect(planRows()).toEqual(['Install neo-pkg-app — v1.0.0']);

        mockServer.archives = [];
        await refresh();
        await hubAsked(2);
        await hubEnds(2, [hubEntry('neo-pkg-app', [{ version: 'v0.9.0' }])]);
        expect(dialog().getByRole('status')).toHaveTextContent('This changed while the window was open: neo-pkg-app is now v0.9.0, not v1.0.0.');
        await press(dialog().getByRole('button', { name: 'Accept change' }));
        expect(mockServer.requests).toEqual([]);
        await press(dialog().getByRole('button', { name: 'Install' }));
        await settle();
        expect(mockServer.requests).toEqual(['github neo-pkg-app@v0.9.0']);
    });

    test('a package that needs the one to remove was installed from elsewhere: it is named before anything is removed', async () => {
        mockServer.installed.set('neo-pkg-media', { name: 'neo-pkg-media', version: '1.0.0' });
        await openWithHub('neo-pkg-media', []);
        await askUninstall('neo-pkg-media');
        mockServer.installed.set('neo-pkg-player', { name: 'neo-pkg-player', version: '1.0.0', neoDependencies: { 'neo-pkg-media': '^1.0.0' } });
        await confirm('Uninstall');
        expect(mockServer.requests).toEqual([]);
        expect(dialog().getByRole('status')).toHaveTextContent(/Something changed on this server/);
        expect(planRows()).toContain('Stops working neo-pkg-player v1.0.0 v1.0.0');
        // that has been seen now: no second question
        await press(dialog().getByRole('button', { name: 'Uninstall anyway' }));
        await waitFor(() => expect(mockServer.requests).toEqual(['remove neo-pkg-media']), { timeout: 5000 });
    });

    test('its card leaves the list: the window stays and says why', async () => {
        await openWithHub('neo-pkg-web', [hubEntry('neo-pkg-web', [{ version: 'v1.0.0' }])]);
        await refresh();
        await hubAsked(2);
        await press(card('neo-pkg-web').getByRole('button', { name: 'Install' }));
        await hubEnds(2, gaveUp);
        expect(cards()).toEqual([]);
        expect(dialog().getByRole('alert').textContent).toMatch(/unreachable/);
        expect(dialog().getByRole('button', { name: 'Install' })).toBeDisabled();
    });

    test('the only archive of a package is taken off the server: refused, not installed from the old card', async () => {
        mockServer.archives = [{ name: 'neo-pkg-app', version: '1.0.0' }];
        await openPanel('neo-pkg-app');
        await hubEnds(1, []);
        await press(card('neo-pkg-app').getByRole('button', { name: 'Install' }));
        expect(dialog().getByRole('button', { name: 'Install' })).toBeEnabled();
        mockServer.archives = [];
        await refresh();
        await hubAsked(2);
        await hubEnds(2, []);
        expect(cards()).toEqual([]);
        expect(dialog().getByRole('alert').textContent).toBe('neo-pkg-app is not in the catalog.');
        expect(dialog().getByRole('button', { name: 'Install' })).toBeDisabled();
    });

    test('a package removed elsewhere while its uninstall window is open is not removed again', async () => {
        mockServer.installed.set('neo-pkg-media', { name: 'neo-pkg-media', version: '1.0.0' });
        await openPanel('neo-pkg-media');
        await hubEnds(1, []);
        await askUninstall('neo-pkg-media');
        mockServer.installed.clear();
        await refresh();
        await settle();
        expect(dialog().getByRole('alert').textContent).toBe('neo-pkg-media is not installed.');
        expect(dialog().getByRole('button', { name: 'Uninstall' })).toBeDisabled();
    });

    test('an uninstall whose card goes away ends on Done, like one whose card stays', async () => {
        mockServer.installed.set('neo-pkg-media', { name: 'neo-pkg-media', version: '1.0.0' });
        await openPanel('neo-pkg-media');
        await askUninstall('neo-pkg-media');
        await confirm('Uninstall');
        expect(cards()).toEqual([]);
        expect(dialog().getByText('Done', { selector: '.pkg-plan-progress-top span' })).toBeInTheDocument();
        await press(dialog().getAllByRole('button', { name: 'Close' }).pop() as HTMLElement);
        expect(screen.queryByTestId('pkg-plan-dialog')).not.toBeInTheDocument();
    });

    test('a download that fails keeps its Retry; Retry asks the hub again and goes on once the network is back', async () => {
        const entries = [hubEntry('neo-pkg-web', [{ version: 'v1.0.0' }])];
        const release = releases.get('neo-pkg-web@v1.0.0') as Manifest;
        await openWithHub('neo-pkg-web', entries);
        releases.clear(); // GitHub is out of reach
        await press(card('neo-pkg-web').getByRole('button', { name: 'Install' }));
        await confirm('Install');
        await hubAsked(3);
        await hubEnds(3, gaveUp);
        expect(cards()).toEqual([]);

        // still down: said, not tried
        const sent = mockServer.requests.length;
        await press(dialog().getByRole('button', { name: 'Retry' }));
        await hubAsked(4);
        await hubEnds(4, gaveUp);
        expect(dialog().getByRole('alert').textContent).toMatch(/unreachable/);
        expect(mockServer.requests).toHaveLength(sent);

        // back
        releases.set('neo-pkg-web@v1.0.0', release);
        await press(dialog().getByRole('button', { name: 'Retry' }));
        await hubAsked(5);
        await hubEnds(5, entries);
        await waitFor(() => expect(screen.queryByText('Working…')).not.toBeInTheDocument(), { timeout: 5000 });
        expect(mockServer.installed.get('neo-pkg-web')?.version).toBe('1.0.0');
        expect(dialog().queryByRole('alert')).not.toBeInTheDocument();
    });
});

test('an old scan that ends after a newer one changes nothing', async () => {
    mockServer.installed.set('neo-pkg-media', { name: 'neo-pkg-media', version: '1.0.0' });
    await openPanel('neo-pkg-media');
    let end: () => void = () => {};
    mockServer.scanning = new Promise((r) => (end = r));
    await refresh();
    await settle();
    mockServer.scanning = undefined;
    mockServer.installed.set('neo-pkg-foo-main', { name: 'neo-pkg-foo', version: '1.0.0' }); // unpacked by hand
    await refresh();
    await settle();
    expect(card('neo-pkg-foo').getByText(/^Not installed/)).toBeInTheDocument();
    await act(async () => end());
    await settle();
    await press(screen.getByTestId('packages-search-toggle'));
    await act(async () => void fireEvent.change(screen.getByTestId('packages-search'), { target: { value: 'foo' } }));
    await act(async () => void (await new Promise((r) => setTimeout(r, 700)))); // the debounce, and the rebuild
    expect(cards()).toEqual(['neo-pkg-foo']);
    expect(card('neo-pkg-foo').queryByRole('button', { name: 'Select version' })).not.toBeInTheDocument();
});

describe('what the server has could not be read', () => {
    test('the offline notes card keeps management after a single failed file request', async () => {
        mockServer.installed.set('notes', { name: 'notes', version: '1.0.0' });
        mockServer.registered.add('notes');
        (getFileList as jest.Mock).mockResolvedValueOnce(REFUSED);
        hub.hold = true;
        await openPanel('notes');
        await hubAsked(1);
        await hubEnds(1, Error('offline'));
        expect(card('notes').getByText('1.0.0')).toBeInTheDocument();
        expect(card('notes').getByTestId('package-status')).toBeInTheDocument();
        expect(card('notes').queryByRole('button', { name: 'Install' })).not.toBeInTheDocument();
        await askUninstall('notes');
        expect(dialog().getByRole('button', { name: 'Uninstall' })).toBeEnabled();
        expect(mockServer.requests).toEqual([]);
    });

    test('a failed Refresh keeps the list, says so, and the next one takes it back', async () => {
        mockServer.installed.set('neo-pkg-media', { name: 'neo-pkg-media', version: '1.0.0' });
        await openPanel('neo-pkg-media');
        mockServer.listingFails = true;
        // (the scan reads the same directory and answers for it — unless it is down too)
        const { getTqlChart } = jest.requireMock('@/api/repository/machiot') as { getTqlChart: jest.Mock };
        const answers = getTqlChart.getMockImplementation();
        getTqlChart.mockResolvedValue({ data: { success: false, reason: 'down' } });
        await refresh();
        await settle();
        expect(card('neo-pkg-media').getByRole('button', { name: 'Select version' })).toBeEnabled();
        expect(screen.getByTestId('packages-load-error')).toBeInTheDocument();

        getTqlChart.mockImplementation(answers);
        mockServer.listingFails = false;
        await refresh();
        await settle();
        expect(screen.queryByTestId('packages-load-error')).not.toBeInTheDocument();
        expect(cards()).toEqual(['neo-pkg-media']);
    });

    test('an uninstall names the installed packages that may need it, and are not known to', async () => {
        mockServer.installed.set('neo-pkg-media', { name: 'neo-pkg-media', version: '1.0.0' });
        mockServer.installed.set('neo-pkg-player', { name: 'neo-pkg-player', version: '1.0.0', neoDependencies: { 'neo-pkg-media': '^1.0.0' } });
        mockServer.unreadable.add('neo-pkg-player');
        await openPanel('neo-pkg-media');
        expect(card('neo-pkg-player').getByText('version unknown')).toBeInTheDocument();
        await askUninstall('neo-pkg-media');
        expect(dialog().getByText(/The package.json of neo-pkg-player cannot be read, so whether it needs neo-pkg-media is not known/)).toBeInTheDocument();
        expect(dialog().queryByText('No installed package needs it.')).not.toBeInTheDocument();
    });
});

describe('the window and the server', () => {
    test('installed from elsewhere while the window was open: nothing runs, and the window follows', async () => {
        hub.entries = [hubEntry('neo-pkg-a', [{ version: 'v1.0.0' }])];
        await openPanel('neo-pkg-a');
        await press(card('neo-pkg-a').getByRole('button', { name: 'Install' }));
        mockServer.installed.set('neo-pkg-a', { name: 'neo-pkg-a', version: '2.0.0' });
        await press(dialog().getByRole('button', { name: 'Install' }));
        await settle();
        expect(mockServer.requests).toEqual([]);
        expect(dialog().getByText(/Something changed on this server/)).toBeInTheDocument();
        expect(dialog().getByRole('alert')).toHaveTextContent('neo-pkg-a v2.0.0 is already installed.');
    });

    test("a running plan's window outlives the panel's switch to a package view", async () => {
        mockServer.installed.set('neo-pkg-media', { name: 'neo-pkg-media', version: '1.0.0' });
        let remove: () => void = () => {};
        mockServer.removing = new Promise((r) => (remove = r));
        let showView!: (name: string | null) => void;
        const View = () => {
            showView = useSetRecoilState(gActivePkgView);
            return null;
        };
        render(
            <RecoilRoot
                initializeState={({ set }) => {
                    set(gServerVersion, 'v8.7.3');
                    set(gOpenPkgViews, ['neo-pkg-x']);
                }}
            >
                <View />
                <AppStoreSide />
            </RecoilRoot>,
        );
        await screen.findByTestId('package-item-neo-pkg-media', undefined, { timeout: 3000 });
        await askUninstall('neo-pkg-media');
        await press(dialog().getByRole('button', { name: 'Uninstall' }));
        await act(async () => showView('neo-pkg-x'));
        expect(screen.queryByTestId('package-item-neo-pkg-media')).not.toBeInTheDocument();
        expect(dialog().getByText('Working…')).toBeInTheDocument();
        await act(async () => remove());
        await waitFor(() => expect(dialog().getByText('Done', { selector: '.pkg-plan-progress-top span' })).toBeInTheDocument(), { timeout: 5000 });
    });
});

test('the card names the version its button installs, and where that one comes from', async () => {
    hub.entries = [hubEntry('neo-pkg-a', [{ version: 'v2.0.0', neoDependencies: { 'neo-pkg-nowhere': '^1.0.0' } }])];
    mockServer.archives = [{ name: 'neo-pkg-a', version: '1.0.0' }];
    await openPanel('neo-pkg-a');
    // v2.0.0 is newer and runs on this server, but cannot be had
    expect(card('neo-pkg-a').getByText('1.0.0')).toBeInTheDocument();
    expect(card('neo-pkg-a').getByText('local')).toBeInTheDocument();
    await press(card('neo-pkg-a').getByRole('button', { name: 'Install' }));
    expect(screen.getByText('Install neo-pkg-a v1.0.0')).toBeInTheDocument();
});

test('a search that matches nothing says so, with the way back; spaces around it do not count', async () => {
    hub.entries = [hubEntry('neo-pkg-a', [{ version: 'v1.0.0' }]), hubEntry('neo-pkg-b', [{ version: 'v1.0.0' }])];
    await openPanel('neo-pkg-a');
    const search = async (value: string) => {
        await act(async () => void fireEvent.change(screen.getByTestId('packages-search'), { target: { value } }));
        await act(async () => void (await new Promise((r) => setTimeout(r, 700))));
    };
    await press(screen.getByTestId('packages-search-toggle'));
    await search('  pkg-a ');
    expect(cards()).toEqual(['neo-pkg-a']);
    expect(screen.getByText('1/2')).toBeInTheDocument();
    await search('zzz');
    expect(screen.getByTestId('packages-search-empty')).toHaveTextContent('No package matches “zzz”.');
    await press(screen.getByRole('button', { name: 'Clear search' }));
    await act(async () => void (await new Promise((r) => setTimeout(r, 700))));
    expect(cards()).toEqual(['neo-pkg-a', 'neo-pkg-b']);
});

// #1610 — the panel is never blank: grey bars until the first read ends, then one line.
test.each([
    ['the hub lists nothing', [] as unknown[], 'No packages available'],
    ['the hub is out of reach', new Error('aborted'), 'Catalog unavailable'],
])('no package at all, %s: bars while it is read, then a line', async (_, answer, line) => {
    hub.hold = true;
    renderPanel();
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    await hubAsked(1);
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    await hubEnds(1, answer as Error);
    expect(screen.queryByRole('status', { name: 'Loading' })).not.toBeInTheDocument();
    expect(screen.getByText(line)).toBeInTheDocument();
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByText(answer instanceof Error ? '목록을 불러올 수 없음' : '사용 가능한 패키지가 없습니다')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
