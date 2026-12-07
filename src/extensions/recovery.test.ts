import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { runScript } from '@/components/side/AppStore/pkgLifecycle/script';
import { checkPkgHealth } from '@/components/side/AppStore/pkgLifecycle/steps/pkgHealth';
import { runUninstall } from '@/components/side/AppStore/pkgLifecycle';
import { invalidateRequestSession } from '@/api/core/requestSession';
import { discoverManagedPackages } from './discovery';
import { deleteRegistration, deleteAssets, publishAssets } from './assetWriter';
import { stepPkgCopy } from '@/components/side/AppStore/pkgLifecycle/steps/pkgCopy';
import { runPkgHook } from './pkgHook';
import { runShell } from '@/components/side/AppStore/pkgLifecycle/shell';
import type { LifecycleContext } from '@/components/side/AppStore/pkgLifecycle/types';
import { beginJob, jobRequest, managedJob, type JobIdentity, type JobRecord } from './jobs';
import { recoverJob } from './recovery';

// Use the same job boundary as the store for a Hub copy made outside a full install.
const copyRelease = (ctx: LifecycleContext, options?: { force: boolean }) =>
    managedJob(ctx, options?.force ? 'update' : 'install', owned => stepPkgCopy(owned, options));

jest.mock('@/components/side/AppStore/pkgLifecycle/shell', () => ({ runShell: jest.fn() }));
jest.mock('@/components/side/AppStore/pkgLifecycle/script', () => ({ runScript: jest.fn() }));
jest.mock('@/components/side/AppStore/pkgLifecycle/steps/pkgHealth', () => ({
    ...jest.requireActual('@/components/side/AppStore/pkgLifecycle/steps/pkgHealth'),
    checkPkgHealth: jest.fn(),
}));

let root: string;
const jobs = '/work/.neo-extensions-jobs';
const registry = '/work/public/.neo-extensions/demo.json';
const journal = jobs + '/demo.json';
const config = '/work/public/demo/user.cfg';
const disk = (p: string) => path.join(root, path.relative('/work', p));
const write = (p: string, value: string) => {
    fs.mkdirSync(path.dirname(disk(p)), { recursive: true });
    fs.writeFileSync(disk(p), value);
};
const read = (p: string) => fs.readFileSync(disk(p), 'utf8');
const discovered = async (name = 'demo') => (await discoverManagedPackages()).get(name)!;
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const completion = (id: JobIdentity) => jobs + '/.completed/' + id.installName.toLowerCase() + '/' + id.jobId + '.' + id.generation + '.json';

const httpDo = jest.fn();
const hubEnv = new Map<string, string>();
const jshFs = {
    writeFileSync: (p: string, data: Buffer) => fs.writeFileSync(disk(p), data),
    lstatSync: (p: string) => {
        const stat = fs.lstatSync(disk(p));
        return { isFile: () => stat.isFile(), isDirectory: () => stat.isDirectory(), isSymbolicLink: () => stat.isSymbolicLink(),
            size: stat.size, mtime: { toJSON: () => stat.mtime.toISOString() } };
    },
    readFileSync: (p: string, mode: string) => fs.readFileSync(disk(p), mode === 'buffer' ? undefined : 'utf8'),
    openSync: (p: string, flags: string, mode: number) => fs.openSync(disk(p), flags, mode),
    mkdirSync: (p: string, opts: fs.MakeDirectoryOptions) => fs.mkdirSync(disk(p), opts),
    existsSync: (p: string) => fs.existsSync(disk(p)),
    unlinkSync: (p: string) => fs.unlinkSync(disk(p)),
    rmSync: (p: string, opts: fs.RmOptions) => fs.rmSync(disk(p), opts),
    rmdirSync: (p: string) => fs.rmdirSync(disk(p)),
    renameSync: (from: string, to: string) => fs.renameSync(disk(from), disk(to)),
    closeSync: fs.closeSync, writeSync: fs.writeSync, fsyncSync: fs.fsyncSync,
};

beforeEach(() => {
    hubEnv.clear();
    jest.mocked(checkPkgHealth).mockResolvedValue({ reachable: false, running: false });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-job-test-'));
    write(config, 'custom');
    const modules: Record<string, unknown> = {
        fs: jshFs, buffer: { Buffer }, os: { hostInfo: () => ({ hostId: 'host', hostname: 'host', bootTime: 100 }) },
        git: { cloneRepository: () => { throw Error('repository not found'); } }, semver: {},
        '@jsh/http': { NewClient: () => ({ do: httpDo }), NewRequest: (_: string, url: string) => ({ url, header: { set: jest.fn() } }) },
        process: { pid: 1, env: hubEnv }, uuid: { UUID: class { newV4() { return randomUUID(); } } },
        '@jsh/fs': { readDir: (p: string) => fs.readdirSync(disk(p)).map(name => ({ name: () => name })), resolveHostPath: disk },
    };
    jest.mocked(runScript).mockImplementation(async (body, params) => {
        let log = '';
        new Function('require', '$', body)((id: string) => modules[id], { params, yield: (s: string) => { log = s; } });
        return { ok: true, log };
    });
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); jest.restoreAllMocks(); });

test('an interrupted fsync never exposes an empty or partial final journal', async () => {
    const sync = jest.spyOn(jshFs, 'fsyncSync').mockImplementation(fd => {
        const writingJournal = fs.existsSync(disk(journal)) || fs.readdirSync(disk(jobs)).some(name =>
            fs.existsSync(disk(jobs + '/' + name + '/.admit.tmp')));
        if (!writingJournal) return fs.fsyncSync(fd);
        expect(fs.existsSync(disk(journal))).toBe(false);
        throw Error('sync interrupted');
    });
    await expect(beginJob('demo', 'install')).rejects.toThrow('sync interrupted');
    sync.mockRestore();
    expect(fs.existsSync(disk(journal))).toBe(false);
    await beginJob('demo', 'update');
    expect(JSON.parse(read(journal)).action).toBe('update');
    expect(read(config)).toBe('custom');
});

test.each(['', '{"action":'])('corrupt records are inspectable, with reset bound to the observed bytes', async bad => {
    write(journal, bad);
    write(registry, 'preserved registry');
    const record = await discovered();
    expect(record).toMatchObject({ corrupt: true, installName: 'demo' });
    await expect(recoverJob(record, 'recheck')).resolves.toContain('demo.json');
    write(journal, bad + ' ');
    await expect(recoverJob(record, 'reset', true)).rejects.toThrow('changed');
    await recoverJob(await discovered(), 'reset', true);
    expect(fs.existsSync(disk(journal))).toBe(false);
    expect(read(registry)).toBe('preserved registry');
    expect(read(config)).toBe('custom');
});

test('committed cleanup validates both generations before pruning and preserves unrelated files', async () => {
    const id = await beginJob('demo', 'update');
    await jobRequest(id, 'stage', 'job.stage = "registry-committed"; saveJob(job);');
    const base = '/public/.neo-extensions-assets/demo/';
    const [live, previous, stale] = ['live', 'previous', 'stale'].map(bytes => {
        const url = base + 'note.' + hash(bytes) + '.mjs';
        write('/work' + url, bytes);
        return url;
    });
    const other = '/work' + base + 'mine.' + hash('different') + '.mjs';
    write(other, 'custom');
    const bytes = JSON.stringify({ apiVersion: 1, published: true, features: {}, assets: { './note.js': live }, previousAssets: [previous] });
    write(registry, bytes);
    write('/work' + previous, 'damaged');
    const record = await discovered();
    await expect(recoverJob(record, 'recheck')).rejects.toThrow('verified');
    expect(read('/work' + stale)).toBe('stale');
    write('/work' + previous, 'previous');
    await recoverJob(record, 'recheck');
    expect(read(registry)).toBe(bytes);
    expect([read('/work' + live), read('/work' + previous), read(other), read(config)]).toEqual(['live', 'previous', 'custom', 'custom']);
    expect(fs.existsSync(disk('/work' + stale))).toBe(false);
    expect(fs.existsSync(disk(journal))).toBe(false);
});

test('an occupied guard prevents recovery, account changes fence old job requests, and reset preserves registration', async () => {
    const id = await beginJob('demo', 'install');
    write(registry, 'registered');
    const key = jobs + '/.demo.guard/owner-' + randomUUID();
    write(key, JSON.stringify({ hostId: 'host', hostname: 'host', bootTime: 100, pid: 1 }));
    const before = read(journal);
    await expect(recoverJob(await discovered(), 'reset', true)).rejects.toThrow(/busy/);
    expect(read(journal)).toBe(before);
    fs.unlinkSync(disk(key));
    fs.rmdirSync(path.dirname(disk(key)));
    invalidateRequestSession();
    await expect(jobRequest(id, 'clear', 'clearJob();')).rejects.toThrow('session changed');
    await recoverJob(await discovered(), 'reset', true);
    expect(read(registry)).toBe('registered');
    expect(read(config)).toBe('custom');
});

test('service starting after the UI preflight releases the uninstall job and retains all package state', async () => {
    write(registry, 'registered');
    jest.mocked(checkPkgHealth).mockResolvedValueOnce({ reachable: true, running: true });
    const result = await runUninstall({ appName: 'demo', fullName: '', logs: [] }, { reachable: true, running: false });
    expect(result).toMatchObject({ ok: false, reason: 'services_running' });
    expect(fs.existsSync(disk(journal))).toBe(false);
    expect(read(registry)).toBe('registered');
    expect(read(config)).toBe('custom');
});

test('uninstall recovery checks the old owner receipt before taking ownership and keeps its failure', async () => {
    const id = await beginJob('demo', 'uninstall');
    await jobRequest(id, 'stage', 'job.stage = "running-uninstall"; saveJob(job);');
    const result = { hook: 'uninstall', jobId: id.jobId, generation: id.generation, owner: id.owner, exitCode: 7, completedAt: new Date().toISOString() };
    const receipt = jobs + '/' + id.jobId + '/uninstall.json';
    write(receipt, JSON.stringify({ ...result, owner: id.generation }));
    await expect(recoverJob(await discovered(), 'complete-uninstall', true)).rejects.toThrow('Unverified');
    expect(read(config)).toBe('custom');
    write(receipt, JSON.stringify(result));
    await expect(recoverJob(await discovered(), 'complete-uninstall', true)).rejects.toThrow('exited with 7');
    expect(fs.existsSync(disk(journal))).toBe(false);
    expect(fs.existsSync(disk(config))).toBe(false);
});

test('a missing receipt overrides a stale succeeded journal and preserves the job', async () => {
    const id = await beginJob('demo', 'start');
    await jobRequest(id, 'stage', 'job.stage = "completed-start"; job.outcome = "succeeded"; job.hookExitCode = 0; saveJob(job);');
    const record = await discovered();
    await expect(recoverJob(record, 'recheck')).resolves.toMatch(/pending verification/i);
    expect(JSON.parse(read(journal)).outcome).toBe('pending_verification');
    expect(read(config)).toBe('custom');
});

test.each([0, 7])('both tabs finish the same hook with exit %i after recheck clears the journal', async exitCode => {
    const ctx: LifecycleContext = { appName: 'demo', fullName: '', logs: [] };
    let message = '';
    jest.mocked(runShell).mockImplementationOnce(async () => {
        const id = ctx.job!;
        await jobRequest(id, 'stage', 'job.stage = "completed-start"; job.outcome = "active"; saveJob(job);');
        write(jobs + '/' + id.jobId + '/start.json', JSON.stringify({ ...id, hook: 'start', exitCode, completedAt: 'today' }));
        const record = await discovered();
        message = await recoverJob(record, 'recheck');
        expect(await recoverJob(record, 'recheck')).toBe(message);
        if ('corrupt' in record) throw Error('Expected a regular job');
        for (const change of [{ owner: randomUUID() }, { generation: randomUUID() }, { jobId: randomUUID() }]) {
            await expect(recoverJob({ ...record, ...change }, 'recheck')).rejects.toThrow();
        }
        await beginJob('demo', 'update');
        return { ok: true, log: '' };
    });
    const result = await managedJob(ctx, 'start', owned => runPkgHook(owned, 'start'));
    expect(result.ok).toBe(exitCode === 0);
    if (exitCode) expect(result).toMatchObject({ reason: 'start exited with 7' });
    expect(message).toContain(exitCode ? 'start exited with 7' : 'Job completed');
    expect(JSON.parse(read(journal)).action).toBe('update');
    expect(read(config)).toBe('custom');
});

test('recheck can finish a committed publication before the original tab finishes', async () => {
    const ctx = { appName: 'demo', fullName: '', logs: [] };
    const record = JSON.stringify({ apiVersion: 1, published: true, features: {}, assets: {}, previousAssets: [] });
    write(registry, record);
    const result = await managedJob(ctx, 'update', async owned => {
        await jobRequest(owned.job!, 'stage', 'job.stage = "registry-committed"; saveJob(job);');
        const old = await discovered();
        await expect(recoverJob(old, 'recheck')).resolves.toMatch(/completed/i);
        await beginJob('demo', 'update');
        const next = read(journal);
        await expect(recoverJob(old, 'recheck')).resolves.toMatch(/completed/i);
        expect(read(journal)).toBe(next);
        return { ok: true, log: '' };
    });
    expect(result).toMatchObject({ ok: true });
    expect(read(registry)).toBe(record);
    expect(read(config)).toBe('custom');
});

test('an update retains its cleanup job until the old assets can be removed', async () => {
    const asset = '/work/public/.neo-extensions-assets/demo/module.mjs';
    write(registry, '{}');
    write(asset, 'old');
    const remove = jest.spyOn(jshFs, 'rmSync').mockImplementationOnce(() => { throw Error('EACCES'); });
    const result = await managedJob({ appName: 'demo', fullName: '', logs: [] }, 'update', async ctx => {
        await deleteRegistration(ctx);
        await deleteAssets(ctx);
        return { ok: true, log: '' };
    });
    expect(result).toMatchObject({ ok: false, needsRecovery: true, reason: expect.stringContaining('EACCES') });
    expect(fs.existsSync(disk(registry))).toBe(false);
    expect(read(asset)).toBe('old');
    expect(JSON.parse(read(journal))).toMatchObject({ stage: 'pending-asset-cleanup', outcome: 'pending_verification' });
    remove.mockRestore();
    await expect(recoverJob(await discovered(), 'recheck')).resolves.toMatch(/completed/i);
    expect(fs.existsSync(disk(asset))).toBe(false);
    expect(fs.existsSync(disk(journal))).toBe(false);
    expect(read(config)).toBe('custom');
});

test('reset preserves ownership and the journal on workspace cleanup failure', async () => {
    const id = await beginJob('demo', 'update');
    const dir = jobs + '/' + id.jobId;
    write(dir + '/source/data', 'keep');
    fs.chmodSync(disk(dir + '/source'), 0o555);
    try {
        await expect(recoverJob(await discovered(), 'reset', true)).rejects.toThrow();
        const record = await discovered();
        expect(record).toMatchObject({ jobId: id.jobId });
        expect(fs.readdirSync(disk(dir))).toContain('owner-' + JSON.parse(read(journal)).owner);
        expect(read(dir + '/source/data')).toBe('keep');
    } finally { fs.chmodSync(disk(dir + '/source'), 0o755); }
    await recoverJob(await discovered(), 'reset', true);
    expect(fs.existsSync(disk(journal))).toBe(false);
    expect(fs.existsSync(disk(dir))).toBe(false);
    expect(read(config)).toBe('custom');
});

test.each(['new', 'old'])('normal publish rejects damaged retained bytes before writing %s bytes', async source => {
    const id = await beginJob('demo', 'update');
    const dir = jobs + '/' + id.jobId;
    await jobRequest(id, 'stage', 'job.sourceRoot = jobDir + "/source"; saveJob(job);');
    write(dir + '/source/note.js', source);
    write(dir + '/declaration.json', '{"features":{}}');
    const old = '/public/.neo-extensions-assets/demo/note.' + hash('old') + '.mjs';
    write('/work' + old, 'damaged');
    const record = JSON.stringify({ published: false, assets: { './note.js': old }, previousAssets: [] });
    write(registry, record);
    const ctx = { job: id, appName: 'demo', fullName: '', logs: [] };
    await expect(publishAssets(ctx, ['./note.js'])).rejects.toThrow(/verified/);
    expect(read(registry)).toBe(record);
    expect(read('/work' + old)).toBe('damaged');
    expect(fs.readdirSync(path.dirname(disk('/work' + old)))).toEqual([path.basename(old)]);
});

test('a directory in the job slot is visible, names its path, and survives all recovery actions', async () => {
    write(journal + '/file', 'keep');
    await expect(beginJob('demo', 'update')).rejects.toThrow(journal);
    const record = await discovered();
    expect(record).toMatchObject({ installName: 'demo', reason: expect.stringContaining(journal) });
    await expect(recoverJob(record, 'recheck')).resolves.toContain(journal);
    await expect(recoverJob(record, 'reset', true)).rejects.toThrow(journal);
    expect(read(journal + '/file')).toBe('keep');
});

const commitSha = 'a'.repeat(40), treeSha = 'b'.repeat(40), subSha = 'c'.repeat(40);
const treeNode = (path: string, type = 'blob', mode = '100644', sha = subSha) => ({ path, type, mode, sha });
const treeDir = (path: string) => treeNode(path, 'tree', '040000');
const gitBlobHash = (bytes: Buffer) => createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
const apiOrigin = 'https://api.github.com', rawOrigin = 'https://raw.githubusercontent.com';
const encodePath = (name: string) => name.split('/').map(encodeURIComponent).join('/');
const commitData = { sha: commitSha, commit: { tree: { sha: treeSha } } };

function serveHub(listings: Map<string, unknown>, files: Map<string, Buffer>, errors = new Map<string, number>()) {
    let rest = 0;
    httpDo.mockClear().mockImplementation(({ url }: { url: string }) => {
        let statusCode = files.has(url) ? 200 : 404;
        if (listings.has(url)) statusCode = ++rest > 60 ? 403 : 200;
        statusCode = errors.get(url) ?? statusCode;
        return { ok: statusCode === 200, statusCode, close() {}, json: () => listings.get(url), readAll: () => files.get(url) };
    });
}

test.each(['branch', 'truncated', 'mirror'])('Git 404 fallback downloads an exact path from a %s release', async kind => {
    const mirror = 'https://hub.example.test';
    if (kind === 'mirror') {
        hubEnv.set('PKG_GITHUB_BASE_URL', mirror + '/');
        hubEnv.set('PKG_GITHUB_API_URL', mirror + '/api/');
    }
    const api = (kind === 'mirror' ? mirror + '/api' : apiOrigin) + '/repos/owner/repo';
    const raw = (kind === 'mirror' ? mirror + '/raw' : rawOrigin) + '/owner/repo/' + commitSha + '/';
    const ref = kind === 'branch' ? 'refs/heads/moving' : 'refs/tags/v1';
    const nested = 'данные #1 %2F.bin', bytes = Buffer.from([255, 0, 128, 17]);
    const rootNodes = [treeNode('package.json'), treeDir('sub'), treeDir('empty')];
    const blob = treeNode('sub/' + nested, 'blob', '100755');
    const tree = api + '/git/trees/', recursive = tree + treeSha + '?recursive=1';
    const truncated = kind === 'truncated';
    // A recursive tree can return children before their parent. A shallow tree uses single names.
    const listings = new Map<string, unknown>([
        [api + '/commits/' + encodeURIComponent(ref), commitData],
        [recursive, { sha: treeSha, truncated, tree: truncated ? [rootNodes[0]] : [blob, ...rootNodes] }],
    ]);
    const emptySha = 'e'.repeat(40);
    rootNodes[2].sha = emptySha;
    if (truncated) {
        listings.set(tree + treeSha, { sha: treeSha, truncated: false, tree: rootNodes });
        listings.set(tree + subSha, { sha: subSha, truncated: false, tree: [{ ...blob, path: nested }] });
        listings.set(tree + emptySha, { sha: emptySha, truncated: false, tree: [] });
    }
    const files = new Map([[raw + 'package.json', Buffer.from('{}')], [raw + 'sub/' + encodeURIComponent(nested), bytes]]);
    serveHub(listings, files);
    const result = await copyRelease({ appName: 'demo-files', fullName: 'owner/repo', tag: kind === 'branch' ? '#branch=moving' : 'v1', logs: [] });
    expect(result).toMatchObject({ ok: true });
    expect(fs.readFileSync(disk('/work/public/demo-files/sub/' + nested))).toEqual(bytes);
    expect(fs.readdirSync(disk('/work/public/demo-files/empty'))).toEqual([]);
    expect(httpDo.mock.calls.map(([{ url }]) => url).sort()).toEqual([...listings.keys(), ...files.keys()].sort());
});

test.each([
    ['extension', /extension/i], ['invalid-sha', /commit/i], ['invalid-tree-sha', /tree/i],
    ['symlink', /unsupported/i], ['submodule', /submodule/i], ['truncated-link', /unsupported/i], ['truncated-subtree', /incomplete/i],
    ['shallow-path', /path/i], ['wrong-tree', /tree/i], ['unsafe-path', /path/i], ['empty-segment', /path/i],
    ['absolute', /path/i], ['git-dir', /path/i], ['device', /unsafe/i], ['backslash', /path/i], ['empty-name', /path/i],
    ['directory-limit', /1,?000/], ['duplicate', /duplicate/i], ['case', /case|duplicate/i], ['folder-case', /case|duplicate/i],
    ['missing-parent', /tree|directory/i], ['file-as-parent', /tree|directory/i], ['missing-raw', /404/],
] as const)('Git 404 fallback rejects %s and preserves the installation', async (kind, reason) => {
    const api = apiOrigin + '/repos/owner/repo', tree = api + '/git/trees/';
    const raw = rawOrigin + '/owner/repo/' + commitSha + '/';
    const sub = treeDir('sub'), manifest = treeNode('package.json');
    const rootNodes = [manifest, sub];
    const badPaths: Record<string, string> = {
        'unsafe-path': 'sub/../bad', 'empty-segment': 'sub//bad', absolute: '/bad', 'git-dir': 'sub/.GiT/config', device: 'sub/aux.bin',
        backslash: 'sub/bad\\name', 'empty-name': '', duplicate: manifest.path, case: 'PACKAGE.JSON', 'folder-case': 'Sub/file',
        'missing-parent': 'absent/file', 'file-as-parent': 'package.json/file',
    };
    const extras = kind === 'directory-limit' ? Array.from({ length: 1000 }, (_, i) => treeNode('sub/' + i)) :
        [kind === 'symlink' ? treeNode('sub/link', 'blob', '120000') : kind === 'submodule' ? treeNode('sub/repo', 'commit', '160000') :
            treeNode(badPaths[kind] ?? 'sub/file')];
    const truncated = kind.startsWith('truncated') || kind === 'shallow-path';
    const listings = new Map<string, unknown>([
        [api + '/commits/refs%2Ftags%2Fv1', { sha: kind === 'invalid-sha' ? 'moving' : commitSha, commit: { tree: { sha: kind === 'invalid-tree-sha' ? 'bad' : treeSha } } }],
        [tree + treeSha + '?recursive=1', { sha: kind === 'wrong-tree' ? subSha : treeSha, tree: [...rootNodes, ...extras], truncated }],
        [tree + treeSha, { sha: treeSha, tree: rootNodes, truncated: false }],
        [tree + subSha, { sha: subSha, tree: [kind === 'shallow-path' ? treeNode('nested/file') : treeNode('link', 'blob', '120000')], truncated: kind === 'truncated-subtree' }],
    ]);
    const files = new Map([[raw + 'package.json', Buffer.from('{"neoExtensions":{}}')], [raw + 'sub/file', Buffer.from('data')]]);
    if (kind === 'missing-raw') files.delete(raw + 'sub/file');
    serveHub(listings, files);
    const result = await copyRelease({ appName: 'demo', fullName: 'owner/repo', tag: 'v1', logs: [] }, { force: true });
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(reason) });
    expect(fs.readdirSync(disk('/work/public/demo'))).toEqual(['user.cfg']);
    expect(read(config)).toBe('custom');
});

test.each(['url', 'html_url', 'both'])('a transferred repository uses its canonical %s for every raw file', async field => {
    const oldApi = apiOrigin + '/repos/zeit/ms', canonical = 'vercel/ms';
    const urls = {
        ...(field !== 'html_url' && { url: apiOrigin + '/repos/' + canonical + '/commits/' + commitSha }),
        ...(field !== 'url' && { html_url: 'https://github.com/' + canonical + '/commit/' + commitSha }),
    };
    const raw = rawOrigin + '/' + canonical + '/' + commitSha + '/';
    const files = new Map([[raw + 'package.json', Buffer.from('{"name":"ms"}')], [raw + 'index.js', Buffer.from('module.exports = 1;')]]);
    const listings = new Map<string, unknown>([
        [oldApi + '/commits/refs%2Ftags%2F2.1.3', { ...commitData, ...urls }],
        [oldApi + '/git/trees/' + treeSha + '?recursive=1', { sha: treeSha, truncated: false, tree: [treeNode('index.js'), treeNode('package.json')] }],
    ]);
    serveHub(listings, files);
    expect(await copyRelease({ appName: 'ms', fullName: 'zeit/ms', tag: '2.1.3', logs: [] })).toMatchObject({ ok: true });
    expect(httpDo.mock.calls.map(([{ url }]) => url).sort()).toEqual([...listings.keys(), ...files.keys()].sort());
    expect(read('/work/public/ms/index.js')).toBe('module.exports = 1;');
});

function signedHub(status: number) {
    const hub = 'https://hub.example.test', api = hub + '/api/repos/zeit/ms';
    hubEnv.set('PKG_GITHUB_BASE_URL', hub);
    hubEnv.set('PKG_GITHUB_API_URL', hub + '/api');
    const raw = hub + '/raw/vercel/ms/' + commitSha + '/';
    const names = ['данные #1 %2F.bin', 'sample.txt'];
    const entries = names.map(name => ({
        name, path: 'sub/' + name, type: 'file', download_url: (raw + 'sub/' + encodeURIComponent(name))
            .replace('vercel/ms', 'Vercel/MS').replace(encodeURIComponent('данные'), 'данные') + '?token=fixture%2Btoken',
    }));
    const contents = api + '/contents/sub?ref=' + commitSha;
    const tree = [treeDir('sub'), ...entries.map(e => treeNode(e.path)), treeNode('package.json')];
    const listings = new Map<string, unknown>([
        [api + '/commits/refs%2Ftags%2Fv1', { ...commitData, url: hub + '/api/repos/vercel/ms/commits/' + commitSha }],
        [api + '/git/trees/' + treeSha + '?recursive=1', { sha: treeSha, tree, truncated: false }],
        [contents, entries],
    ]);
    const files = new Map([[raw + 'package.json', Buffer.from('{}')], ...entries.map(e => [e.download_url, Buffer.from(e.name)] as const)]);
    const errors = new Map(entries.map(e => [raw + encodePath(e.path), status]));
    serveHub(listings, files, errors);
    return { entries, contents, listings, run: () => copyRelease({ appName: 'demo', fullName: 'zeit/ms', tag: 'v1', logs: [] }, { force: true }) };
}

test.each([400, 401, 403, 404])('signed Hub files reuse one pinned directory listing after raw HTTP %i', async status => {
    const { entries, contents, run } = signedHub(status);
    expect(await run()).toMatchObject({ ok: true });
    const urls = httpDo.mock.calls.map(([{ url }]) => url);
    expect(urls.filter(url => url.includes('/contents'))).toEqual([contents]);
    for (const entry of entries) {
        expect(urls).toContain(entry.download_url);
        expect(read('/work/public/demo/' + entry.path)).toBe(entry.name);
    }
    expect(read(config)).toBe('custom');
});

test.each(['host', 'repo', 'http', 'sha-case', 'moving', 'path', 'extra-encoding', 'fragment', 'no-url', 'submodule', 'symlink',
    'directory', 'duplicate', 'missing', 'unexpected', 'wrong-name', 'limit', 'server-error'])('signed Hub fallback rejects %s', async kind => {
    const { entries, contents, listings, run } = signedHub(kind === 'server-error' ? 500 : 403);
    const entry = entries[0], link = entry.download_url;
    const invalid: Record<string, string> = { host: link.replace('hub.example.test', 'elsewhere.example'), repo: link.replace('Vercel/MS', 'zeit/ms'),
        http: link.replace('https:', 'http:'), 'sha-case': link.replace(commitSha, commitSha.toUpperCase()), moving: link.replace(commitSha, 'master'),
        path: link.replace('/sub/', '/other/'), 'extra-encoding': link.replace('%252F', '%25252F'), fragment: link + '#fragment', 'no-url': '' };
    if (kind in invalid) entry.download_url = invalid[kind];
    if (kind === 'submodule' || kind === 'symlink') Object.assign(entry, kind === 'submodule' ? { submodule_git_url: 'git://other' } : { target: 'other' });
    if (kind === 'directory') entry.type = 'dir';
    if (kind === 'duplicate') listings.set(contents, [entry, entry]);
    if (kind === 'missing') entries.pop();
    if (kind === 'unexpected') entry.path = 'sub/extra';
    if (kind === 'wrong-name') entry.name = 'sub/' + entry.name;
    if (kind === 'limit') listings.set(contents, Array(1000).fill(entry));
    const result = await run();
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(kind === 'server-error' ? /500/ : /Hub/i) });
    const urls = httpDo.mock.calls.map(([{ url }]) => url);
    expect(urls.filter(url => url.includes('/contents'))).toEqual(kind === 'server-error' ? [] : [contents]);
    expect(urls.some(url => url.includes('?token='))).toBe(false);
    expect(fs.readdirSync(disk('/work/public/demo'))).toEqual(['user.cfg']);
    expect(read(config)).toBe('custom');
});

test.each([
    'https://other.example/repos/owner/repo/commits/' + commitSha,
    apiOrigin + '/repos/owner/repo/commits/' + commitSha.toUpperCase(),
    apiOrigin + '/repos/owner/repo/commits/moving',
    apiOrigin + '/repos/owner%2Frepo/other/commits/' + commitSha,
    apiOrigin + '/repos/./repo/commits/' + commitSha,
])('rejects invalid canonical commit metadata %s', async url => {
    const commit = apiOrigin + '/repos/owner/repo/commits/refs%2Ftags%2Fv1';
    serveHub(new Map([[commit, { ...commitData, url }]]), new Map());
    expect(await copyRelease({ appName: 'demo', fullName: 'owner/repo', tag: 'v1', logs: [] }, { force: true }))
        .toMatchObject({ ok: false, reason: expect.stringMatching(/repository|commit URL/i) });
    expect(httpDo.mock.calls.map(([{ url }]) => url)).toEqual([commit]);
    expect(read(config)).toBe('custom');
});

test('a 78-folder release installs all 353 Git blobs in two REST requests', async () => {
    const api = apiOrigin + '/repos/owner/repo', raw = rawOrigin + '/owner/repo/' + commitSha + '/';
    const dirs = Array.from({ length: 78 }, (_, i) => 'dir-' + (2 * i));
    const bytes = new Map([['package.json', Buffer.from('{"name":"large"}')]]);
    for (let i = 0; i < 352; i++) bytes.set(dirs[i % dirs.length] + '/item ' + (2 * i) + '.bin', Buffer.from([i >> 8, i & 255, 0xff]));
    const blobs = [...bytes].map(([name, content]) => treeNode(name, 'blob', '100644', gitBlobHash(content)));
    const tree = [...dirs.map(treeDir), ...blobs];
    const files = new Map([...bytes].map(([name, content]) => [raw + encodePath(name), content]));
    const listings = new Map<string, unknown>([
        [api + '/commits/refs%2Ftags%2Fv1', commitData],
        [api + '/git/trees/' + treeSha + '?recursive=1', { sha: treeSha, truncated: false, tree }],
    ]);
    // GitHub still serves Contents up to the anonymous hourly limit.
    for (const dir of ['', ...dirs]) {
        const entries = tree.filter(n => path.posix.dirname(n.path) === (dir || '.')).map(n => ({
            name: path.posix.basename(n.path), path: n.path, type: n.type === 'tree' ? 'dir' : 'file',
            download_url: n.type === 'blob' ? raw + encodePath(n.path) : null,
        }));
        listings.set(api + '/contents' + (dir && '/' + dir) + '?ref=' + commitSha, entries);
    }
    serveHub(listings, files);
    expect(await copyRelease({ appName: 'large', fullName: 'owner/repo', tag: 'v1', logs: [] })).toMatchObject({ ok: true });
    const urls = httpDo.mock.calls.map(([{ url }]) => url);
    expect(urls.filter(url => url.startsWith(api))).toHaveLength(2);
    expect(urls.filter(url => url.startsWith(raw)).sort()).toEqual([...files.keys()].sort());
    expect(blobs.map(blob => gitBlobHash(fs.readFileSync(disk('/work/public/large/' + blob.path))))).toEqual(blobs.map(blob => blob.sha));
});

test.each([{ owner: randomUUID() }, { generation: randomUUID() }, { jobId: randomUUID() }, { hook: 'stop' }, { exitCode: 0.5 }, { exitCode: null }])(
    'a receipt with a mismatched identity or unknown exit cannot settle a start job %j', async mismatch => {
        const id = await beginJob('demo', 'start');
        await jobRequest(id, 'stage', 'job.stage = "completed-start"; job.outcome = "succeeded"; saveJob(job);');
        write(jobs + '/' + id.jobId + '/start.json', JSON.stringify({ ...id, hook: 'start', exitCode: 0, completedAt: 'today', ...mismatch }));
        const recheck = recoverJob(await discovered(), 'recheck');
        if ('exitCode' in mismatch && mismatch.exitCode === null) await expect(recheck).resolves.toMatch(/pending/i);
        else await expect(recheck).rejects.toThrow(/unverified/i);
        expect(JSON.parse(read(journal))).toMatchObject({ jobId: id.jobId, outcome: 'pending_verification' });
        expect(read(config)).toBe('custom');
    },
);

test('the original publish can read a concurrent completion after a lost cleanup acknowledgement', async () => {
    const base = '/work/public/.neo-extensions-assets/demo/';
    const stale = base + 'unused.' + hash('stale') + '.mjs';
    write(stale, 'stale');
    const unlink = jshFs.unlinkSync;
    const denied = jest.spyOn(jshFs, 'unlinkSync').mockImplementation(path => {
        if (path === stale) throw Error('EACCES');
        unlink(path);
    });
    const run = jest.mocked(runScript).getMockImplementation()!;
    jest.mocked(runScript).mockImplementation(async (body, params, session) => {
        const response = await run(body, params, session);
        if (params?.operation === 'publish') {
            expect(response.log).toContain('cleanupError');
            denied.mockRestore();
            expect(await recoverJob(await discovered(), 'recheck')).toBe('Job completed.');
        }
        return response;
    });
    const result = await managedJob({ appName: 'demo', fullName: '', logs: [] }, 'update', async ctx => {
        write(jobs + '/' + ctx.job!.jobId + '/declaration.json', '{"features":{}}');
        await publishAssets(ctx, []);
        return { ok: true, log: '' };
    });
    expect(result).toMatchObject({ ok: true });
    expect(fs.existsSync(disk(stale))).toBe(false);
    expect(JSON.parse(read(registry)).published).toBe(true);
    expect(read(config)).toBe('custom');
});

test('a durable completion can finish clearing its journal after the workspace is gone', async () => {
    const id = await beginJob('demo', 'update');
    await jobRequest(id, 'stage', 'job.stage = "assets-removed"; job.outcome = "succeeded"; saveJob(job);');
    const finished = read(journal);
    const record = await discovered();
    expect(await recoverJob(record, 'recheck')).toBe('Job completed.');
    // The state after removing the workspace, before removing the active journal.
    write(journal, finished);
    expect(await discovered()).toMatchObject({ jobId: id.jobId, owner: id.owner });
    expect(await recoverJob(record, 'recheck')).toBe('Job completed.');
    expect(fs.existsSync(disk(journal))).toBe(false);
    expect(read(config)).toBe('custom');
});

test('asset cleanup after an interrupted registry removal verifies the registration before retrying', async () => {
    const asset = '/work/public/.neo-extensions-assets/demo/module.mjs';
    write(asset, 'old');
    write(registry, '{"published":false}');
    const unlink = jshFs.unlinkSync;
    const denied = jest.spyOn(jshFs, 'unlinkSync').mockImplementation(path => {
        if (path === registry) throw Error('EACCES');
        unlink(path);
    });
    const failed = await managedJob({ appName: 'demo', fullName: '', logs: [] }, 'update', async ctx => {
        await deleteRegistration(ctx);
        return { ok: true, log: '' };
    });
    expect(failed).toMatchObject({ ok: false, reason: 'EACCES' });
    const record = await discovered();
    expect(record).toMatchObject({ stage: 'pending-asset-cleanup' });
    denied.mockRestore();
    write(registry, '{"published":true}');
    await expect(recoverJob(record, 'recheck')).rejects.toThrow('Registration changed');
    expect(read(asset)).toBe('old');
    write(registry, '{"published":false}');
    expect(await recoverJob(record, 'recheck')).toBe('Job completed.');
    expect(fs.existsSync(disk(registry))).toBe(false);
    expect(fs.existsSync(disk(asset))).toBe(false);
    expect(read(config)).toBe('custom');
});

describe.each(['start', 'stop'] as const)('durable %s completion', action => {
    test.each([
        { hook: undefined }, { exitCode: undefined }, { exitCode: '0' }, { exitCode: 7 },
        { hook: 'install' }, { kind: 'update' }, { stage: 'admitted' },
    ])('rejects %j before clearing the job', async change => {
        const id = await beginJob('demo', action);
        const stage = 'completed-' + action;
        const record = { ...JSON.parse(read(journal)), stage, outcome: 'succeeded' };
        write(journal, JSON.stringify(record));
        write(completion(id), JSON.stringify({ ...id, stage, outcome: 'succeeded', kind: action, hook: action, exitCode: 0, ...change }));
        await expect(recoverJob(record, 'recheck')).rejects.toThrow(/completion/i);
        expect(read(journal)).toBe(JSON.stringify(record));
        expect(fs.existsSync(disk(jobs + '/' + id.jobId + '/owner-' + id.owner))).toBe(true);
        expect(read(config)).toBe('custom');
    });

    test('stores kind, stage and verified hook exit for a later reader', async () => {
        const id = await beginJob('demo', action);
        await jobRequest(id, 'stage', 'job.stage = "completed-" + job.action; saveJob(job);');
        write(jobs + '/' + id.jobId + '/' + action + '.json', JSON.stringify({ ...id, hook: action, exitCode: 0, completedAt: 'today' }));
        expect(await recoverJob(await discovered(), 'recheck')).toBe('Job completed.');
        expect(JSON.parse(read(completion(id)))).toMatchObject({ kind: action, stage: 'completed-' + action, hook: action, exitCode: 0 });
    });
});

test.each(['json', 'directory', 'link'])('isolates a damaged completion (%s) and preserves its journal', async kind => {
    const id = await beginJob('demo', 'update');
    const other = await beginJob('healthy', 'install');
    const file = completion(id);
    fs.unlinkSync(disk(jobs + '/' + id.jobId + '/owner-' + id.owner));
    if (kind === 'directory') write(file + '/keep', 'keep');
    else {
        write(file, '{');
        if (kind === 'link') {
            fs.unlinkSync(disk(file));
            fs.symlinkSync(disk(config), disk(file));
        }
    }
    const before = read(journal);
    const all = await discoverManagedPackages();
    expect(all.get('healthy')).toMatchObject({ jobId: other.jobId });
    expect(all.get('demo')).toMatchObject({ blocked: true, reason: expect.stringContaining(file) });
    await expect(recoverJob(all.get('demo')!, 'reset', true)).rejects.toThrow(file);
    expect(read(journal)).toBe(before);
    expect(read(config)).toBe('custom');
});

describe.each([0, 7])('manual uninstall with hook exit %i', exitCode => {
    test.each(['recheck-first', 'uninstall-first'])('replays the same outcome %s', async order => {
        const id = await beginJob('demo', 'uninstall');
        await jobRequest(id, 'stage', 'job.stage = "completed-uninstall"; saveJob(job);');
        write(jobs + '/' + id.jobId + '/uninstall.json', JSON.stringify({ ...id, hook: 'uninstall', exitCode, completedAt: 'today' }));
        const run = jest.mocked(runScript).getMockImplementation()!;
        const original = await discovered();
        let observed!: JobRecord;
        let rechecked: string | undefined;
        jest.mocked(runScript).mockImplementation(async (body, params, session) => {
            if (params?.operation === 'finish-uninstall') {
                observed = JSON.parse(read(journal));
                if (order === 'recheck-first') rechecked = await recoverJob(original, 'recheck');
            }
            return run(body, params, session);
        });
        const uninstall = recoverJob(await discovered(), 'complete-uninstall', true);
        if (exitCode) await expect(uninstall).rejects.toThrow('exited with 7');
        else await expect(uninstall).resolves.toBe('Uninstall completed.');
        rechecked ??= await recoverJob(original, 'recheck');
        expect(await recoverJob(observed, 'recheck')).toBe(rechecked);
        const done = JSON.parse(read(completion(id)));
        expect(done).toMatchObject({ kind: 'uninstall', stage: 'uninstall-confirmed', outcome: exitCode ? 'failed' : 'succeeded' });
        expect(rechecked).toBe(exitCode ? 'Job failed: ' + done.reason : 'Job completed.');
        if (exitCode) expect(done.reason).toContain('exited with 7');
        expect(fs.existsSync(disk(journal))).toBe(false);
    });
});

test('a completed job reads without taking the next job’s guard', async () => {
    const id = await beginJob('demo', 'update');
    await jobRequest(id, 'stage', 'job.stage = "assets-removed"; job.outcome = "succeeded"; saveJob(job);');
    const old = await discovered();
    await recoverJob(old, 'recheck');
    await beginJob('demo', 'install');
    const before = read(journal);
    const key = jobs + '/.demo.guard/owner-' + randomUUID();
    write(key, '{"pid":1}');
    const count = jest.mocked(runScript).mock.calls.length;
    expect(await recoverJob(old, 'recheck')).toBe('Job completed.');
    expect(jest.mocked(runScript).mock.calls.length - count).toBe(1);
    expect(read(journal)).toBe(before);
    expect(read(key)).toBe('{"pid":1}');
});

test('bounds per-package completions and preserves unrelated entries', async () => {
    const other = await beginJob('other', 'install');
    const otherDone = JSON.stringify({ ...other, kind: 'install', stage: 'admitted', outcome: 'failed' });
    write(completion(other), otherDone);
    const history = jobs + '/.completed/demo';
    write(history + '/custom.JSON', 'keep');
    const directory = history + '/' + randomUUID() + '.' + randomUUID() + '.json';
    write(directory + '/keep', 'keep');
    const legacy = { ...other, installName: 'demo', jobId: randomUUID(), generation: randomUUID(), stage: 'admitted', outcome: 'failed' };
    write(completion(legacy), JSON.stringify(legacy));
    fs.utimesSync(disk(completion(legacy)), 1000, 1000);
    const unknownAge = { ...legacy, jobId: randomUUID(), completedAt: 'unknown' };
    write(completion(unknownAge), JSON.stringify(unknownAge));
    let last!: JobRecord;
    const all: string[] = [];
    for (let i = 0; i < 20; ++i) {
        await beginJob('demo', 'update');
        last = { ...JSON.parse(read(journal)), stage: 'assets-removed', outcome: 'succeeded' };
        write(journal, JSON.stringify(last));
        await recoverJob(last, 'recheck');
        all.push(completion(last));
    }
    expect(all.filter(file => fs.existsSync(disk(file)))).toEqual(all.slice(-16));
    expect(fs.existsSync(disk(completion(legacy)))).toBe(false);
    expect(read(completion(unknownAge))).toBe(JSON.stringify(unknownAge));
    expect(fs.readdirSync(disk(history)).length - 3).toBe(16);
    expect(await recoverJob(last, 'recheck')).toBe('Job completed.');
    expect(read(completion(other))).toBe(otherDone);
    expect(read(directory + '/keep')).toBe('keep');
    expect(read(history + '/custom.JSON')).toBe('keep');
    expect(read(config)).toBe('custom');
});

test('reset cleans its nested asset temp from an interrupted older publication', async () => {
    const id = await beginJob('demo', 'update');
    const base = '/work/public/.neo-extensions-assets/demo/';
    const tmp = base + 'one/two/.' + id.jobId + '.tmp';
    const other = base + 'one/two/.' + randomUUID() + '.tmp';
    const live = base + 'one/two/panel.' + hash('published') + '.mjs';
    write(tmp, 'partial');
    write(other, 'other temp');
    write(live, 'published');
    write(registry, 'registered');
    await recoverJob(await discovered(), 'reset', true);
    expect(fs.existsSync(disk(tmp))).toBe(false);
    expect(fs.existsSync(disk(journal))).toBe(false);
    expect([read(other), read(live), read(registry), read(config)]).toEqual(['other temp', 'published', 'registered', 'custom']);
});

test('an uninstall tab arriving after recheck completed its confirmed job replays that result', async () => {
    const id = await beginJob('demo', 'uninstall');
    fs.rmSync(disk('/work/public/demo'), { recursive: true });
    await jobRequest(id, 'stage', 'job.stage = "uninstall-confirmed"; job.outcome = "succeeded"; saveJob(job);');
    const original = await discovered();
    expect(await recoverJob(original, 'recheck')).toBe('Job completed.');
    const newer = await beginJob('demo', 'update');
    jest.mocked(checkPkgHealth).mockResolvedValueOnce({ reachable: true, running: true });
    expect(await recoverJob(original, 'complete-uninstall', true)).toBe('Uninstall completed.');
    expect(JSON.parse(read(journal)).jobId).toBe(newer.jobId);
});

test('publication journals nested temp locations before the first write and reset retains its job until cleanup succeeds', async () => {
    const id = await beginJob('demo', 'update');
    const source = jobs + '/' + id.jobId + '/source';
    const dir = '/work/public/.neo-extensions-assets/demo/sub';
    const temp = dir + '/.' + id.jobId + '.tmp';
    write(source + '/sub/note.js', 'export default 1');
    write(jobs + '/' + id.jobId + '/declaration.json', '{"features":{}}');
    write(temp + '/keep', 'keep');
    write(dir + '/other.mjs', 'published');
    await jobRequest(id, 'stage', 'job.sourceRoot = jobDir + "/source"; saveJob(job);');
    await expect(publishAssets({ job: id, appName: 'demo', fullName: '', logs: [] }, ['./sub/note.js'])).rejects.toThrow();
    expect(JSON.parse(read(journal)).assetModules).toEqual(['./sub/note.js']);
    await expect(recoverJob(await discovered(), 'reset', true)).rejects.toThrow(temp);
    expect(read(temp + '/keep')).toBe('keep');
    expect(JSON.parse(read(journal)).jobId).toBe(id.jobId);
    fs.rmSync(disk(temp), { recursive: true });
    write(temp, 'partial');
    await recoverJob(await discovered(), 'reset', true);
    expect(fs.existsSync(disk(temp))).toBe(false);
    expect([read(dir + '/other.mjs'), read(config)]).toEqual(['published', 'custom']);
});

test('a completion removed during a read is treated as absent while the active job survives', async () => {
    const id = await beginJob('demo', 'start');
    const record = JSON.parse(read(journal));
    const file = completion(id);
    write(file, JSON.stringify({ ...id, kind: 'start', stage: 'admitted', outcome: 'failed' }));
    const readFile = jshFs.readFileSync;
    jest.spyOn(jshFs, 'readFileSync').mockImplementation((path, mode) => {
        if (path === file && fs.existsSync(disk(file))) {
            fs.unlinkSync(disk(file));
            throw Error('Expected regular file: ' + file);
        }
        return readFile(path, mode);
    });
    expect(await recoverJob(record, 'recheck')).toContain('Pending verification');
    expect(read(journal)).toBe(JSON.stringify(record));
    expect(read(config)).toBe('custom');
});

test('reset retries a completed job after permissions are repaired without changing either record', async () => {
    const id = await beginJob('demo', 'update');
    await jobRequest(id, 'stage', 'job.stage = "assets-removed"; job.outcome = "succeeded"; saveJob(job);');
    write(registry, 'registered');
    const source = jobs + '/' + id.jobId + '/source';
    write(source + '/keep', 'temporary');
    fs.chmodSync(disk(source), 0o555);
    const before = read(journal);
    let done: string;
    try {
        await expect(recoverJob(await discovered(), 'recheck')).rejects.toThrow(/EACCES|ENOTEMPTY/);
        done = read(completion(id));
        await expect(recoverJob(await discovered(), 'reset', true)).rejects.toThrow(/EACCES|ENOTEMPTY/);
        expect(read(journal)).toBe(before);
        expect(read(completion(id))).toBe(done);
        expect(await discovered()).toMatchObject({ jobId: id.jobId, owner: id.owner });
        expect(read(source + '/keep')).toBe('temporary');
    } finally { fs.chmodSync(disk(source), 0o755); }
    await expect(recoverJob(await discovered(), 'reset', true)).resolves.toContain('Job cleared');
    expect([read(completion(id)), read(config), read(registry)]).toEqual([done, 'custom', 'registered']);
    expect(fs.existsSync(disk(journal))).toBe(false);
    expect(fs.existsSync(disk(jobs + '/' + id.jobId))).toBe(false);
});

test.each(['lstatSync', 'readFileSync'] as const)('recheck accepts a completed job unlinked before %s', async method => {
    const id = await beginJob('demo', 'update');
    await jobRequest(id, 'stage', 'job.stage = "assets-removed"; job.outcome = "succeeded"; saveJob(job);');
    const record = await discovered(), before = read(journal);
    await recoverJob(record, 'recheck');
    const done = read(completion(id));
    // Another tab is between removing the workspace and unlinking the journal.
    write(journal, before);
    const removeJournal = (file: string) => {
        if (file === journal && fs.existsSync(disk(file))) fs.unlinkSync(disk(file));
    };
    if (method === 'lstatSync') {
        const stat = jshFs.lstatSync;
        jest.spyOn(jshFs, 'lstatSync').mockImplementation(file => { removeJournal(file); return stat(file); });
    } else {
        const readFile = jshFs.readFileSync;
        jest.spyOn(jshFs, 'readFileSync').mockImplementation((file, mode) => { removeJournal(file); return readFile(file, mode); });
    }
    await expect(recoverJob(record, 'recheck')).resolves.toBe('Job completed.');
    expect(fs.existsSync(disk(journal))).toBe(false);
    expect([read(completion(id)), read(config)]).toEqual([done, 'custom']);
});

test.each(['jobId', 'generation'] as const)('recheck returns the old outcome when ENOENT is followed by a successor with a new %s', async field => {
    const id = await beginJob('demo', 'update');
    await jobRequest(id, 'stage', 'job.stage = "assets-removed"; job.outcome = "succeeded"; saveJob(job);');
    const old = await discovered(), before = read(journal);
    await recoverJob(old, 'recheck');
    const done = read(completion(id));
    const random = jest.spyOn(crypto, 'getRandomValues');
    for (const key of ['jobId', 'generation'] as const) {
        const uuid = key === field ? randomUUID() : id[key];
        random.mockReturnValueOnce(Uint8Array.from(Buffer.from(uuid.replace(/-/g, ''), 'hex')));
    }
    const next = await beginJob('demo', 'update');
    random.mockRestore();
    const successor = read(journal);
    write(journal, before);
    const readFile = jshFs.readFileSync;
    let raced = false;
    jest.spyOn(jshFs, 'readFileSync').mockImplementation((file, mode) => {
        if (file !== journal || raced) return readFile(file, mode);
        raced = true;
        fs.unlinkSync(disk(file));
        try {
            if (field === 'generation') throw Error('ENOENT');
            return readFile(file, mode);
        }
        finally { write(file, successor); }
    });
    await expect(recoverJob(old, 'recheck')).resolves.toBe('Job completed.');
    expect(raced).toBe(true);
    expect([read(journal), read(completion(id)), read(config)]).toEqual([successor, done, 'custom']);
    expect(fs.existsSync(disk(jobs + '/' + next.jobId + '/owner-' + next.owner))).toBe(true);
});

test('a missing-file error for a still-listed journal preserves the file and the completion', async () => {
    const id = await beginJob('demo', 'update');
    await jobRequest(id, 'stage', 'job.stage = "assets-removed"; job.outcome = "succeeded"; saveJob(job);');
    const record = await discovered(), before = read(journal);
    await recoverJob(record, 'recheck');
    const done = read(completion(id));
    write(journal, before);
    const readFile = jshFs.readFileSync;
    jest.spyOn(jshFs, 'readFileSync').mockImplementation((file, mode) => {
        if (file === journal) throw Error('ENOENT');
        return readFile(file, mode);
    });
    await expect(recoverJob(record, 'recheck')).rejects.toThrow('ENOENT');
    expect([read(journal), read(completion(id)), read(config)]).toEqual([before, done, 'custom']);
});

test.each([
    { outcome: 'failed', hookExitCode: 7, done: 'succeeded' },
    { outcome: 'active', hookExitCode: 7, done: 'succeeded' },
    { outcome: 'succeeded', hookExitCode: 0, done: 'failed' },
    { outcome: 'failed', hookExitCode: 7, done: 'failed', exitCode: 9 },
])('preserves contradictory completion and journal evidence %j', async change => {
    const id = await beginJob('demo', 'uninstall');
    const record = { ...JSON.parse(read(journal)), stage: 'uninstall-confirmed', outcome: change.outcome, hookExitCode: change.hookExitCode };
    const done = JSON.stringify({ ...id, kind: 'uninstall', stage: record.stage, outcome: change.done, exitCode: change.exitCode });
    const receipt = jobs + '/' + id.jobId + '/uninstall.json';
    write(receipt, JSON.stringify({ ...id, hook: 'uninstall', exitCode: change.hookExitCode, completedAt: 'today' }));
    const before = read(receipt);
    write(journal, JSON.stringify(record));
    write(completion(id), done);
    expect(await discovered()).toMatchObject({ blocked: true, reason: expect.stringMatching(/completion/i) });
    await expect(recoverJob(record, 'recheck')).rejects.toThrow(/completion/i);
    await expect(recoverJob(record, 'reset', true)).rejects.toThrow(/completion/i);
    expect([read(journal), read(completion(id)), read(receipt), read(config)]).toEqual([JSON.stringify(record), done, before, 'custom']);
});

test('two uninstall recovery handoffs preserve read-only verification for both prior owners', async () => {
    const id = await beginJob('demo', 'uninstall');
    await jobRequest(id, 'stage', 'job.stage = "package-removed"; saveJob(job);');
    const first = await discovered() as JobRecord;
    const run = jest.mocked(runScript).getMockImplementation()!;
    let interrupted = true;
    jest.mocked(runScript).mockImplementation(async (body, params, session) => {
        if (interrupted && params?.operation === 'delete-package') throw Error('disconnected');
        return run(body, params, session);
    });
    await expect(recoverJob(first, 'complete-uninstall', true)).rejects.toThrow('disconnected');
    const middle = await discovered() as JobRecord;
    // A job from an earlier release has only the most recent recoveryFrom field.
    const legacy = JSON.parse(read(journal));
    delete legacy.previousOwners;
    write(journal, JSON.stringify(legacy));
    await expect(recoverJob(middle, 'complete-uninstall', true)).rejects.toThrow('disconnected');
    interrupted = false;
    const last = await discovered() as JobRecord;
    expect(new Set([first.owner, middle.owner, last.owner]).size).toBe(3);
    const before = read(journal);
    for (const old of [first, middle]) {
        await expect(jobRequest(old, 'delete-package', 'removePath(destination, true);')).rejects.toThrow(/ownership/);
        await expect(recoverJob(old, 'reset', true)).rejects.toThrow(/ownership/);
    }
    expect([read(config), read(journal)]).toEqual(['custom', before]);
    await jobRequest(last, 'stage', 'job.stage = "uninstall-confirmed"; job.outcome = "succeeded"; removePath(destination, true); saveJob(job);');
    const terminal = read(journal);
    expect(await recoverJob(first, 'recheck')).toBe('Job completed.');
    expect(read(journal)).toBe(terminal);
    expect(fs.existsSync(disk(completion(id)))).toBe(false);
    expect(await recoverJob(last, 'recheck')).toBe('Job completed.');
    const done = read(completion(id));
    write(journal, terminal);
    for (const old of [first, middle]) {
        expect(await recoverJob(old, 'recheck')).toBe('Job completed.');
        expect(read(journal)).toBe(terminal);
        expect(read(completion(id))).toBe(done);
    }
    await expect(recoverJob({ ...first, owner: randomUUID() }, 'recheck')).rejects.toThrow(/identity/);
    expect(await recoverJob(last, 'recheck')).toBe('Job completed.');
    expect(fs.existsSync(disk(journal))).toBe(false);
    expect(await recoverJob(first, 'recheck')).toBe('Job completed.');
    const legacyCompletion = JSON.parse(done);
    delete legacyCompletion.previousOwners;
    delete legacyCompletion.kind;
    write(completion(id), JSON.stringify(legacyCompletion));
    expect(await recoverJob(middle, 'recheck')).toBe('Job completed.');
});

test('an interrupted uninstall reset also preserves the previous observer for a later handoff', async () => {
    const id = await beginJob('demo', 'uninstall');
    await jobRequest(id, 'stage', 'job.stage = "package-removed"; saveJob(job);');
    const first = await discovered(), source = jobs + '/' + id.jobId + '/source';
    write(source + '/keep', 'temporary');
    fs.chmodSync(disk(source), 0o555);
    try { await expect(recoverJob(first, 'reset', true)).rejects.toThrow(/EACCES|ENOTEMPTY/); }
    finally { fs.chmodSync(disk(source), 0o755); }
    const middle = await discovered();
    expect(read(config)).toBe('custom');
    expect(await recoverJob(middle, 'complete-uninstall', true)).toBe('Uninstall completed.');
    expect(await recoverJob(first, 'recheck')).toBe('Job completed.');
    expect(await recoverJob(middle, 'recheck')).toBe('Job completed.');
});

test('the managed uninstall reports removal and verification after the hook and leaves a sibling alone', async () => {
    const asset = '/work/public/.neo-extensions-assets/demo/module.mjs';
    write(registry, '{}');
    write(asset, 'module');
    write('/work/public/demo/package.json', JSON.stringify({ scripts: { uninstall: 'echo removed' } }));
    write('/work/public/sibling/conf/preferences', 'custom');
    const phases: string[] = [];
    jest.mocked(runShell).mockImplementationOnce(async () => {
        expect(fs.existsSync(disk(registry))).toBe(false);
        expect(read(config)).toBe('custom');
        expect(read(asset)).toBe('module');
        const job = JSON.parse(read(journal));
        write(jobs + '/' + job.jobId + '/uninstall.json', JSON.stringify({ ...job, hook: 'uninstall', exitCode: 0, completedAt: 'today' }));
        write(journal, JSON.stringify({ ...job, stage: 'completed-uninstall', hookExitCode: 0 }));
        return { ok: true, log: '' };
    });
    const result = await runUninstall({ appName: 'demo', fullName: '', logs: [], onProgress: label => phases.push(label) });
    expect(result).toMatchObject({ ok: true });
    expect(phases).toEqual(['run uninstall', 'rm pkg', 'verify rm']);
    for (const p of [registry, config, asset, journal]) expect(fs.existsSync(disk(p))).toBe(false);
    expect(read('/work/public/sibling/conf/preferences')).toBe('custom');
});
