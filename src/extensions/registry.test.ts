import { dashboardPanels, isSafeModulePath } from '@/components/dashboard/extensions/dashboardPanels';
import { getExtensions, getExtensionsForPoint, parseRegistryResponse, REGISTRY_COMPLETION } from './registry';
import { requestRegistry, REGISTRY_TQL } from './registryQuery';
import { getTqlChart } from '@/api/repository/machiot';
import { checkShareAvailable } from '@/utils/shareAvailability';
import { invalidateRequestSession } from '@/api/core/requestSession';
import { RegistryStore } from './registryStore';
import { isInstallName, MAX_INSTALL_NAME_LENGTH, type ExtensionPoint } from './types';

jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));
jest.mock('@/utils/shareAvailability', () => ({ checkShareAvailable: jest.fn() }));

const path = './panels/note.mjs';
const entry = { panelType: 'note', label: 'Note', module: path };
const asset = (name: string) => `/public/.neo-extensions-assets/${name}/panels/note.${'a'.repeat(64)}.mjs`;
const fixture = (installName: string) => ({ installName, record: {
    apiVersion: 1, published: true, features: { dashboard: { panels: [entry] }, other: { flags: [1] } },
    assets: { [path]: asset(installName) }, previousAssets: [],
} });
const response = (entries: unknown[], diagnostics: unknown[] = []) => ({
    success: true, data: { rows: [JSON.stringify({ ok: true, marker: REGISTRY_COMPLETION, entries, diagnostics })] },
});
const flags: ExtensionPoint<number> = { id: 'other.flags', featurePath: ['other', 'flags'], readEntries: (value) => {
    if (!Array.isArray(value) || !value.every(Number.isFinite)) throw new Error();
    return [...value];
} };

test('install names fit staged/temp filenames and inherited JS names remain usable', () => {
    expect(['a', 'constructor', 'a-1_2', 'a'.repeat(MAX_INSTALL_NAME_LENGTH)].every(isInstallName)).toBe(true);
    for (const value of ['cgi-bin', '.tmp', 'A', '_abc', '', 'a/b', 'a'.repeat(MAX_INSTALL_NAME_LENGTH + 1), 1]) expect(isInstallName(value)).toBe(false);
});

test.each(['./a.js', './a.B/note.mjs', './_p/-p/note.v2.mjs'])('accepts module path %s', (value) => expect(isSafeModulePath(value)).toBe(true));
test.each(['./cgi-bin/x.js', './nested/cgi-bin/mod.js', '../x.js', '/a.js', './a..js', './a.MJS', './.a/x.js', './a.js?x', './a%2fb.js', './a\\b.js'])('rejects module path %s', (value) => expect(isSafeModulePath(value)).toBe(false));

test('panel validation rejects a whole duplicate or malformed point, and returns new entries', () => {
    const input = [{ ...entry }];
    const copy = dashboardPanels.readEntries(input);
    input[0].label = 'changed';
    expect(copy).toEqual([entry]);
    expect(dashboardPanels.getModulePaths(copy)).toEqual([path]);
    expect(() => dashboardPanels.readEntries([entry, entry])).toThrow('Duplicate');
    for (const value of [null, [null], [{ ...entry, label: '  ' }], [{ ...entry, panelType: '../p' }]]) expect(() => dashboardPanels.readEntries(value)).toThrow();
});

test('one aggregation carries independent installs, unknown/config-only points and diagnostics', () => {
    const a = fixture('a'), b = fixture('constructor'), hidden = fixture('hidden');
    hidden.record.published = false;
    const config = { ...fixture('config'), record: { ...fixture('config').record, features: { other: { flags: [42] } }, assets: {} } };
    const registry = parseRegistryResponse(response([a, config, b, hidden, fixture('UPPER'), { installName: 'junk', record: [] }], [{ installName: 'broken', message: 'bad JSON' }]));
    expect(getExtensions('dashboard.panels', registry).map((item) => [item.installName, item.assets[item.entry.module]])).toEqual([['a', asset('a')], ['constructor', asset('constructor')]]);
    expect(getExtensionsForPoint(flags, registry).map((item) => item.entry)).toEqual([1, 42, 1]);
    expect(registry.diagnostics.map((d) => d.installName)).toEqual(['broken', 'UPPER', 'junk']);
});

test.each(['', '/public/wrong.mjs', asset('other'), asset('a') + '?version=2', asset('a').replace('panels/', 'other/'), asset('a').replace('a'.repeat(64), 'a'.repeat(63))])('incomplete or mismatched asset %p blocks only its own point', (url) => {
    const a = fixture('a');
    a.record.assets[path] = url;
    const registry = parseRegistryResponse(response([a]));
    expect(getExtensions('dashboard.panels', registry)).toEqual([]);
    expect(getExtensionsForPoint(flags, registry)).toHaveLength(1);
});

test('one missing asset disables every entry in that point', () => {
    const a = fixture('a');
    a.record.features.dashboard.panels.push({ ...entry, panelType: 'other', module: './other.js' });
    expect(getExtensionsForPoint(dashboardPanels, parseRegistryResponse(response([a])))).toHaveLength(0);
});

test.each([[], ['partial'], [JSON.stringify({ ok: true, entries: [], diagnostics: [] })], [JSON.stringify({ marker: REGISTRY_COMPLETION, ok: true, entries: [] })], ['partial', ...response([]).data.rows]])('HTTP success with incomplete rows %p fails', (...rows) => {
    expect(() => parseRegistryResponse({ success: true, data: { rows } })).toThrow();
});

test('retains previous valid snapshot after truncated TQL, replaces it on successful empty read', async () => {
    const read = jest.fn().mockResolvedValueOnce(response([fixture('a')])).mockResolvedValueOnce({ success: true, data: { rows: [] } }).mockResolvedValueOnce(response([]));
    const store = new RegistryStore('main', read);
    const success = await store.refresh();
    expect(await store.reload()).toMatchObject({ status: 'error', snapshot: success.snapshot });
    expect((await store.reload()).snapshot.installs.size).toBe(0);
});

test('two initial consumers share a request and a stale result cannot roll back a later publish', async () => {
    let finish!: (body: unknown) => void;
    const read = jest.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce(response([fixture('new')]));
    const store = new RegistryStore('main', read);
    const old = store.refresh();
    expect(store.refresh()).toBe(old);
    const newest = await store.reload();
    finish(response([fixture('old')]));
    expect(await old).toBe(newest);
    expect(store.getSnapshot()).toBe(newest);
    expect([...newest.snapshot.installs.keys()]).toEqual(['new']);
});

test('authenticated transport and the gated anonymous transport use the same TQL', async () => {
    const body = response([]);
    jest.mocked(getTqlChart).mockResolvedValue({ status: 200, data: body } as any);
    const fetch = jest.fn().mockResolvedValueOnce({ status: 200, json: async () => body }).mockResolvedValueOnce({ status: 401 });
    const original = global.fetch;
    global.fetch = fetch;
    try {
        expect(await requestRegistry('authenticated')).toBe(body);
        expect(getTqlChart).toHaveBeenCalledWith(REGISTRY_TQL, 'dsh');
        jest.mocked(checkShareAvailable).mockResolvedValueOnce(false).mockResolvedValue(true);
        await expect(requestRegistry('public')).rejects.toThrow('Shared links');
        expect(fetch).not.toHaveBeenCalled();
        expect(await requestRegistry('public')).toBe(body);
        expect(fetch).toHaveBeenCalledWith('/db/tql', { method: 'POST', body: REGISTRY_TQL, credentials: 'omit' });
        await expect(requestRegistry('public')).rejects.toThrow('401');
    } finally { global.fetch = original; }
});

test.each(['new login session', 'account changed in another tab'])('an old result cannot outlive its owner (%s)', async change => {
    const token = (sub: string) => `header.${btoa(JSON.stringify({ sub }))}.signature`;
    localStorage.setItem('accessToken', token('alice'));
    let finish!: (body: unknown) => void;
    const read = jest.fn().mockResolvedValueOnce(response([fixture('old')]))
        .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
        .mockResolvedValueOnce(response([fixture('new')]));
    const store = new RegistryStore('standalone', read);
    try {
        await store.refresh();
        const pending = store.reload();
        await Promise.resolve();
        if (change === 'new login session') invalidateRequestSession();
        else localStorage.setItem('accessToken', token('bob'));
        expect(store.getSnapshot().snapshot.installs.size).toBe(0);
        const current = await store.refresh();
        finish(response([fixture('stale')]));
        expect(await pending).toBe(current);
        expect([...store.getSnapshot().snapshot.installs.keys()]).toEqual(['new']);
    } finally { localStorage.removeItem('accessToken'); }
});

test('HTTP errors and resolved interceptor errors cannot activate a registry', async () => {
    jest.mocked(getTqlChart).mockResolvedValueOnce({ status: 403, data: response([]) } as any).mockResolvedValueOnce(Error('offline') as any);
    await expect(requestRegistry('authenticated')).rejects.toThrow('403');
    await expect(requestRegistry('authenticated')).rejects.toThrow('offline');
});

test('logout during the only in-flight read discards its response even before a new login reads', async () => {
    let finish!: (body: unknown) => void;
    const store = new RegistryStore('main', () => new Promise(resolve => { finish = resolve; }));
    const pending = store.refresh();
    await Promise.resolve();
    invalidateRequestSession();
    finish(response([fixture('previous')]));
    expect((await pending).status).toBe('idle');
    expect(store.getSnapshot().snapshot.installs.size).toBe(0);
});

test('refreshForImport bypasses a pre-failure in-flight read and shares one fresh recovery across panels', async () => {
    let finishOld!: (body: unknown) => void;
    const read = jest.fn()
        .mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }))
        .mockResolvedValueOnce(response([fixture('fresh')]));
    const store = new RegistryStore('main', read);
    const stale = store.refresh();
    const r1 = store.refreshForImport();
    const r2 = store.refreshForImport();
    expect(r1).toBe(r2);
    const recovered = await r1;
    finishOld(response([fixture('stale')]));
    expect(await stale).toBe(recovered);
    expect([...store.getSnapshot().snapshot.installs.keys()]).toEqual(['fresh']);
    expect(read).toHaveBeenCalledTimes(2);
});

test('a storage event refreshes an account already observed by React', async () => {
    const token = (sub: string) => `header.${btoa(JSON.stringify({ sub }))}.sig`;
    localStorage.setItem('accessToken', token('alice'));
    const read = jest.fn().mockResolvedValue(response([]));
    const store = new RegistryStore('main', read);
    const stop = store.subscribe(() => {});
    try {
        await store.refresh();
        localStorage.setItem('accessToken', token('bob'));
        expect(store.getSnapshot().status).toBe('idle');
        window.dispatchEvent(new StorageEvent('storage', { key: 'accessToken' }));
        await Promise.resolve();
        expect(read).toHaveBeenCalledTimes(2);
    } finally { stop(); localStorage.removeItem('accessToken'); }
});

test('portable install names and hashed components respect filesystem limits', () => {
    for (const name of ['con', 'prn', 'aux', 'nul', 'com1', 'lpt9']) expect(isInstallName(name)).toBe(false);
    for (const path of ['./NUL.txt/a.js', './com1.js', './lpt9.jS/x.js', './dir./a.js', './' + 'a'.repeat(187) + '.js']) {
        expect(isSafeModulePath(path)).toBe(false);
    }
    expect(isSafeModulePath('./' + 'a'.repeat(186) + '.mjs')).toBe(true);
});
