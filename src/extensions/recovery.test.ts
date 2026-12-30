import * as core from '@/api/core';
import { moveFile } from '@/api/repository/fileTree';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { runScript } from '@/components/side/AppStore/pkgLifecycle/script';
import { checkPkgHealth } from '@/components/side/AppStore/pkgLifecycle/steps/pkgHealth';
import { runInstall, runStart, runStop, runUninstall, runUpdate } from '@/components/side/AppStore/pkgLifecycle';
import { localizePkgCommandNotice } from '@/components/side/AppStore/pkgPlanNotice';
import { stepFailureText } from '@/components/side/AppStore/pkgPlanText';
import i18n from '@/i18n';
import type { TFunction } from 'i18next';
import { invalidateRequestSession } from '@/api/core/requestSession';
import { dashboardConflict, getFileObservationVersion, stampFileSnapshot } from '@/api/repository/fileWriteQueue';
import { discoverManagedPackages } from './discovery';
import { deleteRegistration, deleteAssets, publishAssets, unpublish } from './assetWriter';
import { stepPkgCopy } from '@/components/side/AppStore/pkgLifecycle/steps/pkgCopy';
import { runPkgHook } from './pkgHook';
import { runShell } from '@/components/side/AppStore/pkgLifecycle/shell';
import type { LifecycleContext, StepResult } from '@/components/side/AppStore/pkgLifecycle/types';
import { beginJob, jobRequest, managedJob, JobStepFailure, UnverifiedJob, type JobIdentity, type JobRecord } from './jobs';
import { recoverJob } from './recovery';
import { listenForRegistryChanges } from './registryChanges';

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
// Match the file shape committed by PUBLISH, including a withdrawn registration.
const registrationV1 = (published: boolean, assets: Record<string, string> = {}) =>
    JSON.stringify({ apiVersion: 1, published, features: {}, assets, previousAssets: [] });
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
let modules: Record<string, unknown>;
const jshDir = { readDir: (p: string) => fs.readdirSync(disk(p)).map(name => ({ name: () => name })), resolveHostPath: disk };
const jshFs = {
    readdirSync: (p: string) => ['.', '..', ...fs.readdirSync(disk(p))],
    statSync: (p: string) => fs.statSync(disk(p)),
    writeFileSync: (p: string, data: Buffer) => fs.writeFileSync(disk(p), data instanceof ArrayBuffer ? new Uint8Array(data) : data),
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
    const entries = (bytes: Buffer) => JSON.parse(bytes.toString()).map(({ name, data }: { name: string; data: string }) =>
        ({ name, data: Uint8Array.from(Buffer.from(data)).buffer }));
    modules = {
        'archive/zip': { unzipSync: entries },
        'archive/tar': { untarSync: entries },
        fs: jshFs, buffer: { Buffer }, os: { hostInfo: () => ({ hostId: 'host', hostname: 'host', bootTime: 100 }) },
        git: { cloneRepository: () => { throw Error('repository not found'); } }, semver: {},
        '@jsh/http': { NewClient: () => ({ do: httpDo }), NewRequest: (_: string, url: string) => ({ url, header: { set: jest.fn() } }) },
        process: { pid: 1, env: hubEnv }, uuid: { UUID: class { newV4() { return randomUUID(); } } },
        '@jsh/fs': jshDir,
    };
    jest.mocked(runScript).mockImplementation(async (body, params) => {
        let log = '';
        new Function('require', '$', body)((id: string) => modules[id], { params, yield: (s: string) => { log = s; } });
        return { ok: true, log };
    });
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); jest.restoreAllMocks(); });

// Change the target once, just after the synced journal becomes visible.
function afterJournalSync(stage: string, change: () => void) {
    const rename = jest.spyOn(jshFs, 'renameSync').mockImplementation((from, to) => {
        fs.renameSync(disk(from), disk(to));
        if (to !== journal) return;
        const saved = JSON.parse(read(journal));
        if (stage === 'removingHub' ? saved.removingHub : saved.stage === stage) {
            rename.mockRestore();
            change();
        }
    });
}

// Run the actual guarded JSH wrapper and receipt writer, faking only pkg itself.
function mockPkgRunner(name: string, exec: (...args: string[]) => number, beforeRun?: () => void) {
    const errors: string[] = [];
    jest.mocked(runShell).mockReset().mockImplementation(async () => {
        const { jobId } = JSON.parse(read(jobs + '/' + name + '.json'));
        const runner = jobs + '/' + jobId + '/runner.js';
        const process = { pid: 1, argv: ['jsh', runner, jobId], exec };
        beforeRun?.();
        new Function('require', 'console', read(runner))((id: string) => id === 'process' ? process : modules[id], { println: (s: string) => errors.push(s) });
        if (!beforeRun) expect(errors).toEqual([]);
        return { ok: true, log: errors.join('\n') };
    });
    return errors;
}

// Keep the real runner and its receipt. Only the SHELL response can be lost or contain diagnostics.
function mockHookResponse(output: string, exitCode = 7, delivered = true) {
    const exec = jest.fn(() => exitCode);
    mockPkgRunner('demo', exec);
    const run = jest.mocked(runShell).getMockImplementation()!;
    jest.mocked(runShell).mockImplementation(async (...args) => {
        await run(...args);
        if (typeof args[0] === 'string') throw Error('Expected a managed command');
        const log = output.replace('<runner>', args[0].command);
        return delivered ? { ok: true, log } : { ok: false, log, reason: 'reply lost' };
    });
    return exec;
}

describe('managed failure details', () => {
    const file = '/work/public/demo/package.json';
    const ctx = (): LifecycleContext => ({ appName: 'demo', fullName: '', logs: [] });
    const scripts = () => write(file, JSON.stringify({ scripts: { start: 'start.js', stop: 'stop.js' } }));
    const commands = { start: runStart, stop: runStop, update: runUpdate };
    function checkText(result: StepResult, command: keyof typeof commands, expected: (t: TFunction) => string) {
        if (result.ok) throw Error('Expected a failed command');
        const messages = new Set<string>();
        for (const language of ['ko', 'ja', 'zh', 'en']) {
            const t = i18n.getFixedT(language);
            const reason = expected(t);
            expect(stepFailureText(result, t)).toBe(reason);
            expect(localizePkgCommandNotice({ ...result, kind: 'failure', command, name: 'demo' }, t)).toEqual({
                variant: 'error', message: t('pkg-command.failure.' + command + '.error', { name: 'demo', reason }),
            });
            messages.add(reason);
        }
        expect(messages.size).toBe(4);
    }

    test.each(['start', 'stop'] as const)('localizes a missing %s script without changing the recorded reason', async script => {
        write(file, '{}');
        const request = ctx();
        const result = await commands[script](request);
        const reason = 'no ' + script + ' script in package.json';
        checkText(result, script, t => t('pkg-command.missing-script.error', { script }));
        expect(result).toMatchObject({ ok: false, reason, issue: { kind: 'missing-script', script } });
        expect(JSON.parse(read(completion(request.job!)))).toMatchObject({ outcome: 'failed', reason });
    });

    test.each(['start', 'stop', 'update'] as const)('localizes a failed manifest read for %s and keeps the detail', async command => {
        const result = await commands[command](ctx());
        const detail = 'Missing package.json';
        expect(result).toMatchObject({ ok: false, reason: 'its package.json could not be read — ' + detail, issue: { kind: 'manifest-read', detail } });
        checkText(result, command, t => t('pkg-command.manifest-read.error', { reason: detail }));
        expect(read(config)).toBe('custom');
    });

    test.each<{ kind: string; script: 'start' | 'stop'; output: string; diagnostic?: string; lost?: boolean }>([
        { kind: 'mixed output', script: 'start', diagnostic: 'E_PORT {{name}} $t(test)',
            output: 'first\n \x1b[31mE_PORT {{name}} $t(test)\x1b[0m \r\npkg wrapper: internal\n$ <runner>\n\x1b]title\x07\n\x9b12' },
        { kind: 'CR and CSI', script: 'stop', output: 'first\r\x9b31mE_STOP\x9b0m\r \r', diagnostic: 'E_STOP' },
        { kind: 'literal exit text', script: 'start', output: 'exit code 7', diagnostic: 'exit code 7' },
        { kind: 'silent', script: 'start', output: '' },
        { kind: 'color only', script: 'stop', output: ' \r\n\x1b[0m' },
        { kind: 'wrapper only', script: 'start', output: 'pkg wrapper: internal' },
        { kind: 'echo only', script: 'stop', output: '$ <runner>' },
        { kind: 'missing reply', script: 'stop', output: '', lost: true },
        { kind: 'transport error', script: 'start', output: 'Error: disconnected', lost: true },
    ])('localizes verified $script failure ($kind)', async ({ script, output, diagnostic, lost }) => {
        const request = ctx();
        scripts();
        mockHookResponse(output, 7, !lost);
        const result = await commands[script](request);
        const reason = script + ' exited with 7';
        const detail = diagnostic ? { reason: diagnostic } : { reason: 'exit code 7', issue: { kind: 'exit-code', exit: '7' } };
        const { jobId } = request.job!;
        const log = output.replace('<runner>', jobs + '/' + jobId + '/runner.js ' + jobId);
        expect(request.logs[request.logs.length - 1]).toBe(log);
        expect(result.log).toBe(request.logs.join('\n'));
        checkText(result, script, t => t('pkg-command.script.error', { script, reason: diagnostic ?? t('pkg-command.exit-code.error', { exit: '7' }) }));
        expect(result).toMatchObject({ ok: false, reason, issue: { kind: 'command-failed', script, detail } });
        const done = JSON.parse(read(completion(request.job!)));
        expect(done).toMatchObject({ outcome: 'failed', hook: script, exitCode: 7, reason });
        expect(done).not.toHaveProperty('diagnostic');
    });

    test.each(['dependencies', 'cgi-dependencies'] as const)('keeps %s as a package operation, without a script diagnostic', async hook => {
        mockHookResponse('not a script');
        const result = await managedJob(ctx(), 'install', async owned => {
            const step = await runPkgHook(owned, hook);
            if (step.ok) throw Error('Expected dependency failure');
            expect(step.issue).toEqual({ kind: 'exit-code', exit: '7' });
            return step;
        });
        expect(result).toEqual({ ok: false, reason: hook + ' exited with 7', log: 'not a script' });
    });

    test('a successful receipt overrides a failed SHELL reply', async () => {
        scripts();
        mockHookResponse('Error: disconnected', 0, false);
        const result = await runStart(ctx());
        expect(result).toMatchObject({ ok: true });
        expect(result).not.toHaveProperty('issue');
    });

    test.each(['finish', 'verify-start'])('a lost %s reply only allows details from verified completion', async operation => {
        scripts();
        const exec = mockHookResponse('E_PORT');
        loseReply(operation);
        const result = await runStart(ctx());
        expect(exec).toHaveBeenCalledTimes(1);
        if (operation === 'finish') {
            expect(result).toMatchObject({ ok: false, reason: 'start exited with 7',
                issue: { kind: 'command-failed', script: 'start', detail: { reason: 'E_PORT' } } });
        } else {
            expect(result).toMatchObject({ ok: false, needsRecovery: true });
            expect(result).not.toHaveProperty('issue');
        }
    });

    test.each([
        { override: { needsRecovery: true } }, { override: { reason: 'server failure' } }, { override: { reason: '' } },
        { override: { hook: 'stop' } }, { override: { exitCode: 1 } }, { override: { exitCode: '7' } },
    ])('ignores local details if finish returns $override', async ({ override }) => {
        scripts();
        mockHookResponse('E_PORT');
        const run = jest.mocked(runScript).getMockImplementation()!;
        jest.mocked(runScript).mockImplementation(async (body, params, session) => {
            const response = await run(body, params, session);
            if (params?.operation !== 'finish') return response;
            const marker = JSON.parse(response.log);
            Object.assign(marker.result.value, override);
            return { ...response, log: JSON.stringify(marker) };
        });
        const result = await runStart(ctx());
        expect(result).toMatchObject({ ok: false, reason: 'reason' in override ? override.reason || 'Job failed.' : 'start exited with 7' });
        expect(result).not.toHaveProperty('issue');
        if ('needsRecovery' in override) expect(result).toHaveProperty('needsRecovery', true);
    });

    test.each(['uninstall', 'start'] as const)('excludes local issues for %s even with matching reasons on removal or recovery', async action => {
        const reason = action === 'uninstall' ? 'services_running' : 'pending';
        const result = await managedJob(ctx(), action, async () => ({
            ok: false, log: '', reason, needsRecovery: action === 'start', issue: { kind: 'unexpected' },
        }));
        expect(result).toEqual({ ok: false, log: '', reason });
        expect(read(config)).toBe('custom');
    });

    test('the server owns the uninstall failure and removal notice', async () => {
        write(file, '{"scripts":{"uninstall":"remove.js"}}');
        mockHookResponse('local detail');
        const result = await runUninstall(ctx());
        expect(result).toMatchObject({ ok: false, gone: true, reason: 'Uninstall hook exited with 7. Package files were removed.' });
        expect(result).not.toHaveProperty('issue');
        expect(fs.existsSync(disk(config))).toBe(false);
    });
});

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
    const base = '/public/.neo-extensions-assets/demo/';
    const [live, previous, stale] = ['live', 'previous', 'stale'].map(bytes => {
        const url = base + 'note.' + hash(bytes) + '.mjs';
        write('/work' + url, bytes);
        return url;
    });
    const other = '/work' + base + 'mine.' + hash('different') + '.mjs';
    write(other, 'custom');
    const bytes = JSON.stringify({ apiVersion: 1, published: true, features: {}, assets: { './note.js': live }, previousAssets: [previous] });
    write(registry, JSON.stringify({ ...JSON.parse(registrationV1(false, { './note.js': previous })), previousAssets: [stale] }));
    const id = await beginJob('demo', 'update');
    await jobRequest(id, 'stage', 'job.stage = "registry-committed"; job.pruneAssets = [String($.params.stale)]; saveJob(job);', { stale });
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

test.each(['admitted', 'registration-removed', 'uninstall-confirmed'])('manual removal from %s refreshes the registry once', async stage => {
    write(registry, registrationV1(true));
    const id = await beginJob('demo', 'uninstall');
    write('/work/public/other/settings.json', 'keep');
    if (stage !== 'admitted') await deleteRegistration({ job: id, appName: 'demo', fullName: '', logs: [] });
    if (stage === 'uninstall-confirmed') {
        await jobRequest(id, 'stage', 'removePath(destination, true); job.stage = "uninstall-confirmed"; job.outcome = "succeeded"; saveJob(job);');
    }
    const refresh = jest.fn();
    const stop = listenForRegistryChanges(refresh);
    try {
        await expect(recoverJob(await discovered(), 'complete-uninstall', true)).resolves.toBe('Uninstall completed.');
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(fs.existsSync(disk(registry))).toBe(false);
        expect(fs.existsSync(disk(config))).toBe(false);
        expect(read('/work/public/other/settings.json')).toBe('keep');
    } finally {
        stop();
    }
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
    const removed = jest.fn();
    await expect(recoverJob(await discovered(), 'complete-uninstall', true, removed)).rejects.toThrow('exited with 7');
    expect(removed).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(disk(journal))).toBe(false);
    expect(fs.existsSync(disk(config))).toBe(false);
});

test.each(['admitted', 'unpublished', 'merging', 'release-ready'])('reading active %s status leaves the writer guard free', async stage => {
    const id = await beginJob('demo', 'update');
    await jobRequest(id, 'stage', 'job.stage = String($.params.stage); saveJob(job);', { stage });
    const before = read(journal);
    const claim = jest.spyOn(jshFs, 'renameSync');
    await expect(recoverJob(await discovered(), 'recheck')).resolves.toContain('Pending verification: ' + stage);
    expect(claim.mock.calls.some(([, target]) => target === jobs + '/.demo.guard')).toBe(false);
    expect(read(journal)).toBe(before);
    expect(read(config)).toBe('custom');
});

test('a transient guard collision before execution cannot cancel or duplicate an owned step', async () => {
    const id = await beginJob('demo', 'update');
    const marker = jobs + '/.demo.guard/owner-' + randomUUID();
    write(marker, JSON.stringify({ pid: 1 }));
    const run = jest.mocked(runScript);
    const execute = run.getMockImplementation()!;
    run.mockImplementationOnce(async (...args) => {
        const result = await execute(...args);
        fs.unlinkSync(disk(marker));
        fs.rmdirSync(path.dirname(disk(marker)));
        return result;
    });
    await expect(jobRequest(id, 'write', 'job.count = (job.count || 0) + 1; saveJob(job); return job.count;')).resolves.toBe(1);
    await expect(jobRequest(id, 'write', 'job.count++; saveJob(job); throw Error("Package is busy: demo");')).rejects.toThrow('busy');
    expect(JSON.parse(read(journal)).count).toBe(2);
});

test('rechecking a prepared hook leaves the guard free for its one dispatch', async () => {
    const job = await beginJob('demo', 'install');
    const ctx: LifecycleContext = { appName: 'demo', fullName: '', logs: [], job };
    const calls = jest.mocked(runShell).mockClear();
    calls.mockImplementationOnce(async () => {
        const before = read(journal);
        const claim = jest.spyOn(jshFs, 'renameSync');
        const message = await recoverJob(await discovered(), 'recheck');
        const occupied = claim.mock.calls.some(([, target]) => target === jobs + '/.demo.guard');
        claim.mockRestore();
        expect(message).toBe('Pending verification: ready-install (missing, exists, missing)');
        expect(read(journal)).toBe(before);
        expect(occupied).toBe(false);
        await jobRequest(job, 'stage', 'job.stage = "completed-install"; job.hookExitCode = 0; saveJob(job);');
        write(jobs + '/' + job.jobId + '/install.json', JSON.stringify({ ...job, hook: 'install', exitCode: 0, completedAt: 'today' }));
        return { ok: true, log: 'installed' };
    });
    expect((await runPkgHook(ctx, 'install')).ok).toBe(true);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(read(config)).toBe('custom');
});

test('a missing receipt overrides a stale succeeded journal and preserves the job', async () => {
    const id = await beginJob('demo', 'start');
    await jobRequest(id, 'stage', 'job.stage = "completed-start"; job.outcome = "succeeded"; job.hookExitCode = 0; saveJob(job);');
    const record = await discovered();
    await expect(recoverJob(record, 'recheck')).resolves.toMatch(/pending verification/i);
    expect(JSON.parse(read(journal)).outcome).toBe('pending_verification');
    expect(read(config)).toBe('custom');
});

test.each([false, true])('a failed install receipt survives an interruption after a successful stop (legacy journal: %s)', async legacy => {
    const id = await beginJob('demo', 'update');
    const ctx: LifecycleContext = { appName: 'demo', fullName: '', logs: [], job: id };
    const receipt = (hook: string, exitCode: number) => write(jobs + '/' + id.jobId + '/' + hook + '.json',
        JSON.stringify({ ...id, hook, exitCode, completedAt: 'today' }));
    jest.mocked(runShell).mockImplementationOnce(async () => {
        receipt('stop', 0);
        await jobRequest(id, 'stage', 'job.stage = "completed-stop"; job.hookExitCode = 0; saveJob(job);');
        return { ok: true, log: '' };
    }).mockImplementationOnce(async () => {
        if (!legacy) expect(JSON.parse(read(journal))).not.toHaveProperty('hookExitCode');
        await jobRequest(id, 'stage', 'job.stage = "running-install"; job.outcome = "active"; if ($.params.legacy === "yes") job.hookExitCode = 0; saveJob(job);',
            { legacy: legacy ? 'yes' : 'no' });
        receipt('install', 1); // The runner stopped before it could write completed-install.
        return { ok: false, reason: 'disconnected', log: '' };
    });
    expect((await runPkgHook(ctx, 'stop')).ok).toBe(true);
    expect((await runPkgHook(ctx, 'install')).ok).toBe(false);
    await expect(recoverJob(await discovered(), 'recheck')).resolves.toBe('Job failed: install exited with 1');
    expect(JSON.parse(read(completion(id)))).toMatchObject({ hook: 'install', exitCode: 1, outcome: 'failed' });
    expect(fs.existsSync(disk(journal))).toBe(false);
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

test.each([true, false])('interrupted update cleanup checks for restored assets (restored=%s)', async restored => {
    const assets = '/work/public/.neo-extensions-assets/demo';
    const sibling = '/work/public/.neo-extensions-assets/other/003.MJS';
    write(registry, registrationV1(false));
    write(assets + '/001.mjs', 'old');
    write(sibling, 'other');
    const job = await beginJob('demo', 'update');
    const ctx = { appName: 'demo', fullName: '', logs: [], job };
    await deleteRegistration(ctx);
    const rename = jshFs.renameSync;
    const interrupted = jest.spyOn(jshFs, 'renameSync').mockImplementation((from, to) => {
        if (to === journal && !fs.existsSync(disk(assets))) throw Error('journal interrupted');
        rename(from, to);
    });
    await expect(deleteAssets(ctx)).rejects.toThrow('journal interrupted');
    interrupted.mockRestore();
    expect(fs.existsSync(disk(assets))).toBe(false);
    const record = await discovered();
    if (restored) {
        write(assets + '/001.mjs', 'restored');
        write(assets + '/003.MJS/data', 'folder contents');
        await expect(recoverJob(record, 'recheck')).rejects.toThrow(/assets changed/i);
        expect(read(assets + '/001.mjs')).toBe('restored');
        expect(read(assets + '/003.MJS/data')).toBe('folder contents');
        expect(fs.existsSync(disk(journal))).toBe(true);
    } else {
        await expect(recoverJob(record, 'recheck')).resolves.toBe('Job completed.');
        expect(fs.existsSync(disk(journal))).toBe(false);
    }
    expect(read(sibling)).toBe('other');
    expect(read(config)).toBe('custom');
});

test('an older cleanup journal cannot claim an unmarked replacement directory', async () => {
    const job = await beginJob('demo', 'update');
    await jobRequest(job, 'stage', 'job.stage = "pending-asset-cleanup"; job.outcome = "pending_verification"; saveJob(job);');
    const asset = '/work/public/.neo-extensions-assets/demo/old.mjs';
    write(asset, 'restored');
    const record = await discovered();
    await expect(recoverJob(record, 'recheck')).rejects.toThrow(/assets changed/i);
    await recoverJob(record, 'reset', true);
    expect(read(asset)).toBe('restored');
    expect(read(config)).toBe('custom');
});

test('an update retains its cleanup job until the old assets can be removed', async () => {
    const asset = '/work/public/.neo-extensions-assets/demo/module.mjs';
    write(registry, registrationV1(false));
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

test.each(['missing', 'damaged', 'same stem', 'different source', 'directory', 'different case'])('republishing a v1 module with a %s asset', async kind => {
    const url = '/public/.neo-extensions-assets/demo/note.' + hash('old') + '.mjs';
    const path = '/work' + url;
    const other = kind === 'directory' ? path + '/keep' : kind === 'different case' ? path.replace(/mjs$/, 'MJS') : path;
    if (kind !== 'missing') write(other, 'damaged');
    const previousPath = kind === 'same stem' ? './note.mjs' : './note.js';
    const record = { apiVersion: 1, published: false, features: {}, assets: { [previousPath]: url }, previousAssets: [] };
    write(registry, JSON.stringify(record));
    const job = await beginJob('demo', 'update');
    const dir = jobs + '/' + job.jobId;
    await jobRequest(job, 'stage', 'job.sourceRoot = jobDir + "/source"; saveJob(job);');
    write(dir + '/source/note.js', kind === 'different source' ? 'new' : 'old');
    write(dir + '/declaration.json', '{"apiVersion":1,"features":{}}');
    const publish = publishAssets({ job, appName: 'demo', fullName: '', logs: [] }, ['./note.js']);
    if (kind === 'missing' || kind === 'damaged' || kind === 'same stem') {
        await publish;
        expect(read(path)).toBe('old');
        expect(JSON.parse(read(registry))).toEqual({ ...record, published: true, assets: { './note.js': url }, previousAssets: [url] });
    } else {
        await expect(publish).rejects.toThrow();
        expect(read(other)).toBe('damaged');
        expect(read(registry)).toBe(JSON.stringify(record));
    }
    expect(read(config)).toBe('custom');
});

test.each(['new', 'old'])('normal publish rejects damaged retained bytes before writing %s bytes', async source => {
    const old = '/public/.neo-extensions-assets/demo/note.' + hash('old') + '.mjs';
    write('/work' + old, 'damaged');
    const record = registrationV1(true, { './note.js': old });
    write(registry, record);
    const id = await beginJob('demo', 'update');
    const dir = jobs + '/' + id.jobId;
    await jobRequest(id, 'stage', 'job.sourceRoot = jobDir + "/source"; saveJob(job);');
    write(dir + '/source/note.js', source);
    write(dir + '/declaration.json', '{"features":{}}');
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

describe('package writes and open dashboards', () => {
    const file = '/public/demo/003.dsh';
    const manifest = '/work/public/demo/package.json';
    const before = '{"dashboard":{"panels":[],"title":"before"}}';
    const next = '{"dashboard":{"panels":[],"title":"next"}}';
    const open = () => stampFileSnapshot({ type: 'dsh', savedCode: read('/work' + file) }, file);
    const context = (source: 'hub' | 'local', tag: string): LifecycleContext =>
        ({ appName: 'demo', source, fullName: 'owner/demo', tag, logs: [] });
    const serve = (pkg: object, source: 'hub' | 'local') => {
        if (source === 'local') {
            write('/work/public/003.ZIP', JSON.stringify([
                { name: 'demo/package.json', data: JSON.stringify(pkg) }, { name: 'demo/003.dsh', data: next },
            ]));
        } else {
            modules.git = { cloneRepository: (_url: string, dir: string) => {
                write(dir + '/package.json', JSON.stringify(pkg));
                write(dir + '/003.dsh', next);
                write(dir + '/.git/index', 'DIRC' + '\0\0\0\x02' + '\0'.repeat(24));
                return { headHash: commitSha };
            } };
        }
    };
    async function watch() {
        const tree = await import('@/api/repository/fileTree');
        jest.spyOn(tree, 'getFiles').mockResolvedValue({ data: { isDir: true, children: [{ name: 'demo', isDir: true }] } } as any);
        return jest.spyOn(await import('@/api/repository/fileWriteQueue'), 'notifyExternalFolderChange');
    }
    async function checkSave(opened: ReturnType<typeof open>, blocked: boolean) {
        const { saveBoardFile } = await import('@/utils/boardFileSave');
        const { rememberFileIdentity } = await import('@/utils/fileIdentity');
        rememberFileIdentity(file, file);
        const board = { ...opened, id: 'test', code: '', path: '/public/demo/', name: '003.dsh', dashboard: { panels: [], title: 'edited' } };
        const api = jest.spyOn(core, 'default').mockResolvedValue({ success: true } as any);
        const conflict = dashboardConflict(opened, file);
        const saved = await saveBoardFile({ board, getSaveBoards: () => [board], onSuccess: jest.fn(), onUncertain: jest.fn() });
        expect({ conflict, saved, requests: api.mock.calls.length }).toEqual({ conflict: blocked, saved: !blocked, requests: blocked ? 0 : 1 });
    }
    async function markRetry() {
        const id = await beginJob('demo', 'install');
        await jobRequest(id, 'stage', 'job.stage = "merging"; job.copiedReleaseVersion = "1.0.0"; saveJob(job);');
        await recoverJob(await discovered(), 'reset', true);
    }

    test.each(['dependencies', 'cgi-dependencies', 'install', 'start', 'stop', 'uninstall', 'lost reply', 'exception', 'exit 2'] as const)(
        'the shell dispatch invalidates exactly once before receipt verification (%s)', async mode => {
            const job = await beginJob('demo', mode === 'uninstall' ? 'uninstall' : 'update');
            const hook = mode === 'exception' || mode === 'lost reply' || mode === 'exit 2' ? 'install' : mode;
            const notify = await watch();
            const run = jest.mocked(runScript).getMockImplementation()!;
            const order: string[] = [];
            jest.mocked(runScript).mockImplementation(async (body, params, session) => {
                if (params?.operation === 'verify-' + hook) order.push('verify:' + notify.mock.calls.length);
                return run(body, params, session);
            });
            const exitCode = mode === 'exit 2' ? 2 : 0;
            jest.mocked(runShell).mockReset().mockImplementationOnce(async () => {
                order.push('dispatch:' + notify.mock.calls.length);
                if (mode === 'exception') throw Error('shell disconnected');
                await jobRequest(job, 'stage', 'job.stage = "completed-" + $.params.hook; job.hookExitCode = Number($.params.exit); saveJob(job);',
                    { hook, exit: String(exitCode) });
                write(jobs + '/' + job.jobId + '/' + hook + '.json', JSON.stringify({ ...job, hook, exitCode, completedAt: 'today' }));
                return mode === 'lost reply' ? { ok: false, reason: 'disconnected', log: '' } : { ok: true, log: '' };
            });
            const result = runPkgHook({ ...context('hub', '1.0.0'), job }, hook);
            if (mode === 'exception') await expect(result).rejects.toThrow('shell disconnected');
            else await expect(result).resolves.toMatchObject({ ok: exitCode === 0 });
            expect(order).toEqual(mode === 'exception' ? ['dispatch:0'] : ['dispatch:0', 'verify:1']);
            expect(notify.mock.calls).toEqual([['/public/demo']]);
        }
    );

    test.each(['install', 'start', 'dependencies', 'failed install'])('continue-update protects writes during %s', async hook => {
        fs.rmSync(disk('/work/public/demo'), { recursive: true });
        serve({ name: 'demo-core', version: '1.0.0' }, 'hub');
        expect(await runInstall(context('hub', '1.0.0'))).toMatchObject({ ok: true });
        write(config, 'custom');
        const notify = await watch();
        serve({ name: 'demo-core', version: '2.0.0', scripts: { install: 'install.js', start: 'start.js' }, dependencies: { lib: '1' } }, 'hub');
        const denied = jest.spyOn(jshFs, 'renameSync').mockImplementation((from, to) => {
            if (to === jobs + '/.hub/demo.json') throw Error('EACCES');
            fs.renameSync(disk(from), disk(to));
        });
        const calls: string[] = [];
        mockPkgRunner('demo', (...args) => {
            const kind = args[4] || 'dependencies';
            calls.push(kind);
            if (hook.endsWith(kind)) write('/work' + file, before);
            return hook === 'failed install' && kind === 'install' ? 2 : 0;
        });
        const result = await runUpdate(context('hub', '2.0.0'));
        denied.mockRestore();
        expect(result).toMatchObject({ ok: false, needsRecovery: true });
        const record = await discovered();
        expect(record).toMatchObject({ stage: 'merge-copied' });
        const opened = open();
        expect(opened.savedCode).toBe(next);
        notify.mockClear();
        const resume = recoverJob(record, 'continue-update', true);
        if (hook === 'failed install') await expect(resume).rejects.toThrow('install exited with 2');
        else await expect(resume).resolves.toBe('Update completed.');
        expect(calls).toEqual(hook === 'failed install' ? ['dependencies', 'install'] : ['dependencies', 'install', 'start']);
        expect([read('/work' + file), read(config)]).toEqual([before, 'custom']);
        await checkSave(opened, true);
        expect(notify.mock.calls).toEqual(calls.map(() => ['/public/demo']));
    });

    test.each(['hub', 'local'] as const)('rejecting an occupied %s destination keeps the original board writable', async source => {
        const notify = await watch();
        write('/work' + file, before);
        const opened = open();
        serve({ name: 'demo', version: '2.0.0' }, source);
        const result = await runInstall(context(source, '2.0.0'));
        expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/already exists|not empty/i) });
        expect([read('/work' + file), read(config)]).toEqual([before, 'custom']);
        await checkSave(opened, false);
        expect(notify).not.toHaveBeenCalled();
    });

    for (const source of ['hub', 'local'] as const) {
        test.each([false, true])('ENOSPC before stop does not invalidate ' + source + ' boards (retry %s)', async retry => {
            const installed = { name: 'demo', version: '1.0.0', scripts: { stop: 'stop.js', install: 'setup.js' } };
            write(manifest, JSON.stringify(installed));
            write('/work' + file, before);
            if (retry) await markRetry();
            const notify = await watch();
            const opened = open();
            const version = retry ? '1.0.0' : '2.0.0';
            serve({ ...installed, version }, source);
            mockPkgRunner('demo', () => 0);
            const realOpen = jshFs.openSync;
            jest.spyOn(jshFs, 'openSync').mockImplementation((path, ...args) => {
                if (path.endsWith('/.runner.tmp')) throw Error('ENOSPC');
                return realOpen(path, ...args);
            });
            const result = await runUpdate({ ...context(source, version), retryPublication: retry });
            expect(result).toMatchObject({ ok: false, reason: expect.stringContaining('ENOSPC') });
            expect(runShell).not.toHaveBeenCalled();
            expect([read('/work' + file), read(config), read(manifest)]).toEqual([before, 'custom', JSON.stringify(installed)]);
            await checkSave(opened, false);
            expect(notify).not.toHaveBeenCalled();
        });

        test('a failed transport cannot replay a completed ' + source + ' merge-retry', async () => {
            const installed = { name: 'demo', version: '1.0.0', scripts: { install: 'setup.js' } };
            write(manifest, JSON.stringify(installed));
            write('/work' + file, before);
            await markRetry();
            const notify = await watch();
            const opened = open();
            serve(installed, source);
            mockPkgRunner('demo', () => 0);
            const run = jest.mocked(runScript).getMockImplementation()!;
            let calls = 0;
            jest.mocked(runScript).mockImplementation(async (body, params, session) => {
                const response = await run(body, params, session);
                if (params?.operation !== 'merge-retry' || ++calls !== 1) return response;
                const marker = JSON.parse(response.log);
                expect(marker.result.ok).toBe(true);
                expect(read('/work' + file)).toBe(next);
                write('/work' + file, 'new-user-edit');
                marker.result = { ok: false, entered: false, reason: 'Package is busy: demo' };
                return { ok: false, reason: 'transport rejected', log: JSON.stringify(marker) };
            });
            const result = await runUpdate({ ...context(source, '1.0.0'), retryPublication: true });
            expect([calls, read('/work' + file), read(config), result.ok]).toEqual([1, 'new-user-edit', 'custom', false]);
            expect(result).toMatchObject({ needsRecovery: true, reason: expect.stringContaining('transport rejected') });
            expect(notify.mock.calls).toEqual([['/public/demo']]);
            await checkSave(opened, true);
        });
    }

    test.each(['failed transport', 'missing ok', 'numeric ok', 'missing entered', 'entered', 'numeric reason'])(
        'a busy marker with %s cannot replay the write', async mode => {
            const id = await beginJob('demo', 'update');
            const run = jest.mocked(runScript).getMockImplementation()!;
            let calls = 0;
            jest.mocked(runScript).mockImplementation(async (body, params, session) => {
                const response = await run(body, params, session);
                if (params?.operation !== 'stage' || ++calls !== 1) return response;
                const marker = JSON.parse(response.log);
                marker.result = {
                    ok: mode === 'missing ok' ? undefined : mode === 'numeric ok' ? 0 : false,
                    entered: mode === 'missing entered' ? undefined : mode === 'entered',
                    reason: mode === 'numeric reason' ? 1 : 'Package is busy: demo', stage: 'merging',
                };
                const log = JSON.stringify(marker);
                return mode === 'failed transport' ? { ok: false, reason: 'transport rejected', log } : { ok: true, log };
            });
            const result = jobRequest(id, 'stage', 'job.n = (job.n || 0) + 1; saveJob(job); return job.n;');
            if (mode === 'missing entered' || mode === 'entered') {
                await expect(result).rejects.toBeInstanceOf(JobStepFailure);
                await expect(result).rejects.toMatchObject({ stage: mode === 'entered' ? 'merging' : undefined });
            } else await expect(result).rejects.toBeInstanceOf(UnverifiedJob);
            expect([calls, JSON.parse(read(journal)).n]).toEqual([1, 1]);
        }
    );

    test.each(['download failure', 'lost', 'truncated', 'unknown stage', 'partial marker', 'copy failure'])(
        'immediate Hub copy checks the verified stage on %s', async mode => {
            const notify = await watch();
            const copied = mode === 'lost' || mode === 'truncated' || mode === 'copy failure';
            if (copied) fs.rmSync(disk('/work/public/demo'), { recursive: true });
            else write('/work' + file, before);
            const opened = stampFileSnapshot({ type: 'dsh', savedCode: before }, file);
            serve({ name: 'demo', version: '2.0.0' }, 'hub');
            if (mode === 'download failure') modules.git = { cloneRepository: () => { throw Error('download failed'); } };
            if (mode === 'copy failure') {
                const realWrite = jshFs.writeFileSync;
                jest.spyOn(jshFs, 'writeFileSync').mockImplementation((target, data) => {
                    if (target === manifest) throw Error('copy failed');
                    realWrite(target, data);
                });
            }
            const run = jest.mocked(runScript).getMockImplementation()!;
            let stage: string | undefined;
            jest.mocked(runScript).mockImplementation(async (body, params, session) => {
                const response = await run(body, params, session);
                if (params?.operation !== 'hub-release') return response;
                const marker = JSON.parse(response.log);
                stage = marker.result.stage;
                if (mode === 'lost') return { ok: false, reason: 'reply lost', log: '' };
                if (mode === 'truncated') return { ok: true, log: response.log.slice(0, -1) };
                if (mode === 'unknown stage') marker.result.stage = 'release-ready';
                if (mode === 'partial marker') marker.result = { stage };
                return { ...response, log: JSON.stringify(marker) };
            });
            expect(await runInstall(context('hub', '2.0.0'))).toMatchObject({ ok: false });
            expect(stage).toBe(mode === 'copy failure' ? 'merging' : copied ? undefined : 'fetching-release');
            if (mode === 'copy failure') expect(fs.existsSync(disk('/work/public/demo'))).toBe(false);
            else expect(read('/work' + file)).toBe(copied ? next : before);
            if (!copied) expect(read(config)).toBe('custom');
            const blocked = mode !== 'download failure';
            await checkSave(opened, blocked);
            expect(notify.mock.calls).toEqual(blocked ? [['/public/demo']] : []);
        }
    );
});

describe('Hub install name and declared name', () => {
    const file = '/work/public/demo/package.json';
    const ctx = (version: string): LifecycleContext => ({ appName: 'demo', fullName: 'owner/repo', tag: 'v' + version, source: 'hub', logs: [] });
    const uninstall = () => runUninstall({ appName: 'demo', fullName: '', logs: [] });
    const release = (version: string, name = 'demo-core', scripts?: Record<string, string>) => {
        const api = apiOrigin + '/repos/owner/repo';
        const data = JSON.stringify({ name, version, scripts });
        serveHub(new Map<string, unknown>([
            [api + '/commits/refs%2Ftags%2Fv' + version, commitData],
            [api + '/git/trees/' + treeSha + '?recursive=1', { sha: treeSha, truncated: false, tree: [treeNode('package.json')] }],
        ]), new Map([[rawOrigin + '/owner/repo/' + commitSha + '/package.json', Buffer.from(data)]]));
        return data;
    };
    beforeEach(async () => {
        fs.rmSync(disk('/work/public/demo'), { recursive: true });
        write('/work/public/demo-core/keep', 'neighbour');
        const first = release('1.0.0');
        expect(await runInstall(ctx('1.0.0'))).toMatchObject({ ok: true });
        expect(read(file)).toBe(first);
        write(config, 'custom');
    });

    test.each(['no update', 'rejected before merge'])('an unchanged dashboard remains writable after %s', async mode => {
        const path = '/public/demo/003.dsh';
        const bytes = '{"dashboard":{"panels":[]}}';
        write('/work' + path, bytes);
        const opened = stampFileSnapshot({ type: 'dsh', savedCode: bytes }, path);
        const oldManifest = read(file);
        expect(dashboardConflict(opened, path)).toBe(false);
        if (mode === 'rejected before merge') {
            release('2.0.0');
            afterJournalSync('release-ready', () => write(jobs + '/' + JSON.parse(read(journal)).jobId + '/source/package.json', '{}'));
            expect(await runUpdate(ctx('2.0.0'))).toMatchObject({ ok: false, reason: 'Hub package declaration changed.' });
        }
        expect([read(file), read('/work' + path)]).toEqual([oldManifest, bytes]);
        const { saveBoardFile } = await import('@/utils/boardFileSave');
        const { rememberFileIdentity } = await import('@/utils/fileIdentity');
        rememberFileIdentity(path, path);
        const board = { ...opened, id: 'test', code: '', path: '/public/demo/', name: '003.dsh', dashboard: { panels: [], title: 'new' } };
        const api = jest.spyOn(core, 'default').mockResolvedValue({ success: true } as any);
        const conflict = dashboardConflict(opened, path);
        const saved = await saveBoardFile({ board, getSaveBoards: () => [board], onSuccess: jest.fn(), onUncertain: jest.fn() });
        expect({ conflict, saved, requests: api.mock.calls.length }).toEqual({ conflict: false, saved: true, requests: 1 });
    });

    test.each(['lost', 'truncated', 'unknown stage', 'incomplete marker', 'transport failure', 'copy failure'])(
        'an unverified or started merge invalidates the open dashboard (%s)', async mode => {
            const path = '/public/demo/003.dsh';
            write('/work' + path, 'old');
            const opened = stampFileSnapshot({ type: 'dsh', savedCode: 'old' }, path);
            const oldManifest = read(file);
            const next = release('2.0.0');
            const run = jest.mocked(runScript).getMockImplementation()!;
            if (mode === 'copy failure') {
                const writeFile = jshFs.writeFileSync;
                jest.spyOn(jshFs, 'writeFileSync').mockImplementation((target, data) => {
                    if (target === file) throw Error('copy failed');
                    writeFile(target, data);
                });
            } else if (mode !== 'lost' && mode !== 'truncated') {
                afterJournalSync('release-ready', () => write(jobs + '/' + JSON.parse(read(journal)).jobId + '/source/package.json', '{}'));
            }
            let stage: string | undefined;
            jest.mocked(runScript).mockImplementation(async (body, params, session) => {
                const response = await run(body, params, session);
                if (params?.operation !== 'merge-release') return response;
                const marker = JSON.parse(response.log);
                stage = marker.result.stage;
                if (mode === 'lost') return { ok: false, reason: 'reply lost', log: '' };
                if (mode === 'truncated') return { ok: true, log: response.log.slice(0, -1) };
                if (mode === 'transport failure') return { ok: false, reason: 'transport failed', log: response.log };
                if (mode === 'unknown stage') marker.result.stage = 'unknown';
                if (mode === 'incomplete marker') marker.result = { stage };
                return { ...response, log: JSON.stringify(marker) };
            });
            expect(await runUpdate(ctx('2.0.0'))).toMatchObject({ ok: false });
            const copied = mode === 'lost' || mode === 'truncated';
            expect(stage).toBe(copied ? undefined : mode === 'copy failure' ? 'merging' : 'release-ready');
            expect([read(file), read('/work' + path)]).toEqual([copied ? next : oldManifest, 'old']);
            expect(dashboardConflict(opened, path)).toBe(true);
        }
    );

    test.each(['no stop', 'stop', 'stop failed'])('a pre-copy failure accounts for possible stop writes (%s)', async mode => {
        if (mode !== 'no stop') {
            release('1.1.0', 'demo-core', { stop: 'stop.js' });
            expect(await runUpdate(ctx('1.1.0'))).toMatchObject({ ok: true });
        }
        write(registry, registrationV1(true));
        const path = '/public/demo/003.dsh';
        write('/work' + path, 'old');
        const opened = stampFileSnapshot({ type: 'dsh', savedCode: 'old' }, path);
        const oldManifest = read(file);
        release('2.0.0');
        mockPkgRunner('demo', (...args) => {
            expect(args[4]).toBe('stop');
            write('/work' + path, 'stopped');
            return mode === 'stop failed' ? 2 : 0;
        });
        afterJournalSync('unpublished', () => write(jobs + '/' + JSON.parse(read(journal)).jobId + '/source/package.json', '{}'));
        const result = await runUpdate(ctx('2.0.0'));
        expect(result.ok).toBe(false);
        if (mode !== 'stop failed') expect(result).toMatchObject({ reason: 'Hub package declaration changed.' });
        expect(JSON.parse(read(registry)).published).toBe(mode === 'stop failed');
        expect([read(file), read('/work' + path)]).toEqual([oldManifest, mode === 'no stop' ? 'old' : 'stopped']);
        expect(dashboardConflict(opened, path)).toBe(mode !== 'no stop');
    });

    test.each(['hub denied', 'manifest unreadable', 'reply lost'])('Continue Update after a copied alias (%s) resumes without stop or another copy', async kind => {
        release('1.1.0', 'demo-core', { stop: 'stop.js' });
        expect(await runUpdate(ctx('1.1.0'))).toMatchObject({ ok: true });
        const prior = registrationV1(true);
        write(registry, prior);
        const next = JSON.stringify({ name: 'demo-core', version: '2.0.0', dependencies: kind === 'manifest unreadable' ? {} : { test: '1' },
            scripts: { start: 'start.js' }, neoExtensions: { apiVersion: 1, features: {} } });
        const clone = jest.fn((_url: string, root: string) => {
            write(root + '/package.json', next);
            write(root + '/.git/index', 'DIRC' + '\0\0\0\x02' + '\0'.repeat(24));
            return { headHash: commitSha };
        });
        modules.git = { cloneRepository: clone };
        const calls: string[] = [];
        mockPkgRunner('demo', (...args) => { calls.push(args[4] || args[1]); return 0; });
        const files = await import('@/api/repository/fileWriteQueue');
        const notify = jest.spyOn(files, 'notifyExternalFolderChange');
        const proof = jobs + '/.hub/demo.json';
        const denied = jest.spyOn(jshFs, 'renameSync').mockImplementation((from, to) => {
            if (kind === 'hub denied' && to === proof) throw Error('EACCES');
            fs.renameSync(disk(from), disk(to));
        });
        const run = jest.mocked(runScript).getMockImplementation()!;
        jest.mocked(runScript).mockImplementation(async (body, params, session) => {
            if (kind === 'manifest unreadable' && params?.path === file && read(file) === next) return { ok: false, reason: 'EACCES', log: '' };
            const response = await run(body, params, session);
            if (kind === 'reply lost' && params?.operation === 'merge-release') return { ok: false, reason: 'reply lost', log: '' };
            return response;
        });
        const result = await runUpdate(ctx('2.0.0'));
        expect(result).toMatchObject({ ok: false, needsRecovery: true });
        if (kind === 'hub denied' || kind === 'manifest unreadable') expect(result).toMatchObject({ reason: expect.stringContaining('EACCES') });
        expect(notify).toHaveBeenCalledWith('/public/demo');
        expect(calls).toEqual(['stop']);
        expect([read(file), read(config)]).toEqual([next, 'custom']);
        const saved = await discovered() as JobRecord;
        expect(saved).toMatchObject({ stage: 'merge-copied', outcome: 'active', merge: { previous: { hadStop: true, extension: true } } });
        expect(fs.existsSync(disk(completion(saved)))).toBe(false);
        expect(JSON.parse(read(registry)).published).toBe(false);
        denied.mockClear();
        await expect(recoverJob(saved, 'recheck')).resolves.toContain('Pending verification: merge-copied');
        expect(denied).not.toHaveBeenCalled();
        denied.mockRestore();
        jest.restoreAllMocks();
        jest.mocked(runScript).mockImplementation(run);
        await expect(recoverJob(saved, 'continue-update', true)).resolves.toBe('Update completed.');
        expect(calls).toEqual(kind === 'manifest unreadable' ? ['stop', 'start'] : ['stop', 'install', 'start']);
        expect(clone).toHaveBeenCalledTimes(1);
        expect(JSON.parse(read(proof)).digest).toBe(hash(next));
        expect(JSON.parse(read(registry)).published).toBe(true);
        expect(fs.existsSync(disk(journal))).toBe(false);
    });

    test.each(['root', 'failed root', 'cgi', 'double failure', 'new owner'])('a dependency receipt survives a lost journal (%s)', async kind => {
        release('1.1.0', 'demo-core', { stop: 'stop.js' });
        expect(await runUpdate(ctx('1.1.0'))).toMatchObject({ ok: true });
        write(registry, registrationV1(true));
        const next = JSON.stringify({ name: 'demo-core', version: '2.0.0', dependencies: { test: '1' },
            scripts: { start: 'start.js' }, neoExtensions: { apiVersion: 1, features: {} } });
        modules.git = { cloneRepository: (_url: string, root: string) => {
            write(root + '/package.json', next);
            write(root + '/cgi-bin/package.json', '{"dependencies":{"cgi":"1"}}');
            write(root + '/.git/index', 'DIRC' + '\0\0\0\x02' + '\0'.repeat(24));
            return { headHash: commitSha };
        } };
        const calls: string[] = [];
        mockPkgRunner('demo', (...args) => {
            const step = args[4] || args[1] + args[3].slice('/work/public/demo'.length);
            calls.push(step);
            return step === 'install' && kind === 'failed root' ? 7 : 0;
        }, () => {});
        const stage = kind === 'cgi' ? 'completed-cgi-dependencies' : 'completed-dependencies';
        let failures = kind === 'double failure' ? 2 : 1;
        jest.spyOn(jshFs, 'renameSync').mockImplementation((from, to) => {
            if (to === journal && failures && JSON.parse(read(from)).stage === stage) {
                failures--;
                throw Error('lost journal');
            }
            fs.renameSync(disk(from), disk(to));
        });
        const readFile = jshFs.readFileSync;
        const denied = jest.spyOn(jshFs, 'readFileSync').mockImplementation((path, mode) => {
            if (path === file && /^(running|completed)-cgi-dependencies$/.test(JSON.parse(read(journal)).stage)) throw Error('EACCES');
            return readFile(path, mode);
        });
        const run = jest.mocked(runScript).getMockImplementation()!;
        if (kind === 'new owner') loseReply('verify-dependencies');
        const result = await runUpdate(ctx('2.0.0'));
        jest.mocked(runScript).mockImplementation(run);
        expect(result).toMatchObject({ ok: false, needsRecovery: true });
        if (kind === 'root' || kind === 'cgi') expect(result).toMatchObject({ reason: expect.stringContaining('EACCES') });
        expect(failures).toBe(0);
        const initial = await discovered();
        if (kind === 'double failure') expect(initial).toMatchObject({ stage: 'running-dependencies' });
        await expect(recoverJob(initial, 'recheck')).resolves.toContain('Pending verification');
        if (kind === 'failed root') {
            expect(result).toMatchObject({ reason: expect.stringContaining('exited with 7') });
            expect(await discovered()).toMatchObject({ stage, hookExitCode: 7, completedDependencyTargets: [] });
            expect(calls).toEqual(['stop', 'install']);
            expect(read(config)).toBe('custom');
            return;
        }
        if (kind === 'new owner') {
            const first = JSON.parse(read(journal));
            await expect(recoverJob(await discovered(), 'continue-update', true)).rejects.toThrow('EACCES');
            expect(JSON.parse(read(journal)).owner).not.toBe(first.owner);
        }
        denied.mockRestore();
        const saved = await discovered();
        const targets = kind === 'double failure' ? [''] : ['', '/cgi-bin'];
        expect(saved).toMatchObject({ completedDependencyTargets: targets, hookExitCode: 0 });
        const bytes = read(journal);
        await expect(recoverJob(saved, 'recheck')).resolves.toContain('Pending verification');
        expect(read(journal)).toBe(bytes);
        await expect(recoverJob(saved, 'continue-update', true)).resolves.toBe('Update completed.');
        expect(calls).toEqual(['stop', 'install', 'install/cgi-bin', 'start']);
        expect([read(file), read(config)]).toEqual([next, 'custom']);
        expect(fs.existsSync(disk(journal))).toBe(false);
    });

    test.each(['root', 'root and CGI', 'lost root reply', 'legacy journal'])('Continue Update skips completed dependencies (%s)', async kind => {
        const cgi = kind !== 'root';
        const lostReply = kind === 'lost root reply';
        release('1.1.0', 'demo-core', { stop: 'stop.js' });
        expect(await runUpdate(ctx('1.1.0'))).toMatchObject({ ok: true });
        write(registry, registrationV1(true));
        const next = JSON.stringify({ name: 'demo-core', version: '2.0.0', dependencies: { test: '1' },
            scripts: { start: 'start.js' }, neoExtensions: { apiVersion: 1, features: {} } });
        const clone = jest.fn((_url: string, root: string) => {
            write(root + '/package.json', next);
            if (cgi) write(root + '/cgi-bin/package.json', '{"dependencies":{"cgi":"1"}}');
            write(root + '/.git/index', 'DIRC' + '\0\0\0\x02' + '\0'.repeat(24));
            return { headHash: commitSha };
        });
        modules.git = { cloneRepository: clone };
        const calls: string[] = [];
        mockPkgRunner('demo', (...args) => { calls.push(args[4] || args[1] + args[3].slice('/work/public/demo'.length)); return 0; });
        const stage = cgi && !lostReply ? 'completed-cgi-dependencies' : 'completed-dependencies';
        const run = jest.mocked(runScript).getMockImplementation()!;
        if (lostReply) loseReply('verify-dependencies');
        const readFile = jshFs.readFileSync;
        const denied = jest.spyOn(jshFs, 'readFileSync').mockImplementation((path, mode) => {
            if (path === file && JSON.parse(read(journal)).stage === stage) throw Error('EACCES');
            return readFile(path, mode);
        });
        const result = await runUpdate(ctx('2.0.0'));
        denied.mockRestore();
        jest.mocked(runScript).mockImplementation(run);
        const targets = cgi && !lostReply ? ['', '/cgi-bin'] : [''];
        const before = ['stop', ...targets.map(suffix => 'install' + suffix)];
        expect(calls).toEqual(before);
        expect(result).toMatchObject({ ok: false, reason: expect.stringContaining(lostReply ? 'reply lost' : 'EACCES'), needsRecovery: true });
        if (kind === 'legacy journal') {
            const prior = JSON.parse(read(journal));
            delete prior.completedDependencyTargets;
            write(journal, JSON.stringify(prior));
        }
        const saved = await discovered();
        expect(saved).toMatchObject({ stage, merge: { previous: { hadStop: true, extension: true } } });
        if (kind !== 'legacy journal') expect(saved).toMatchObject({ completedDependencyTargets: targets });
        expect(JSON.parse(read(registry)).published).toBe(false);
        await expect(recoverJob(saved, 'recheck')).resolves.toContain('Pending verification: ' + stage);
        await expect(recoverJob(saved, 'continue-update', true)).resolves.toBe('Update completed.');
        expect(calls).toEqual(cgi ? ['stop', 'install', 'install/cgi-bin', 'start'] : ['stop', 'install', 'start']);
        expect(clone).toHaveBeenCalledTimes(1);
        expect(JSON.parse(read(registry)).published).toBe(true);
        expect([read(file), read(config)]).toEqual([next, 'custom']);
        expect(fs.existsSync(disk(journal))).toBe(false);
    });

    test.each([false, true])('a replacement during the removing-package journal sync survives (hook %s)', async hook => {
        if (hook) {
            release('2.0.0', 'demo-core', { uninstall: 'remove.js' });
            expect(await runUpdate(ctx('2.0.0'))).toMatchObject({ ok: true });
        }
        const exec = jest.fn(() => 0);
        mockPkgRunner('demo', exec);
        const proof = jobs + '/.hub/demo.json';
        const original = read(proof);
        const dir = '/work/public/demo';
        afterJournalSync('removing-package', () => {
            fs.renameSync(disk(dir), disk(dir + '-old'));
            write(dir + '/003.dsh', 'replacement');
        });
        expect(await uninstall()).toMatchObject({ ok: false, needsRecovery: true });
        await expect(recoverJob(await discovered(), 'complete-uninstall', true)).rejects.toThrow(/remaining files/);
        expect(exec).toHaveBeenCalledTimes(hook ? 1 : 0);
        expect([read(dir + '/003.dsh'), read(dir + '-old/user.cfg'), read(proof)]).toEqual(['replacement', 'custom', original]);
    });

    test('a replacement during the removingHub journal sync survives', async () => {
        const proof = jobs + '/.hub/demo.json';
        const replacement = JSON.stringify({ ...JSON.parse(read(proof)), repo: 'other/repo' });
        afterJournalSync('removingHub', () => write(proof, replacement));
        expect(await uninstall()).toMatchObject({ ok: false, needsRecovery: true });
        await expect(recoverJob(await discovered(), 'complete-uninstall', true)).rejects.toThrow(/changed/);
        expect(read(proof)).toBe(replacement);
        expect(read('/work/public/demo-core/keep')).toBe('neighbour');
    });

    test('a no-hook alias uses its own folder marker and has no hook exit', async () => {
        const files = await import('@/api/repository/fileWriteQueue');
        const notify = jest.spyOn(files, 'notifyExternalFolderChange');
        const run = jest.mocked(runScript).getMockImplementation()!;
        const seen: JobRecord[] = [];
        jest.mocked(runScript).mockImplementation(async (body, params, session) => {
            if (params?.operation === 'delete-package' || params?.operation === 'finish') seen.push(JSON.parse(read(journal)));
            return run(body, params, session);
        });
        expect(await uninstall()).toMatchObject({ ok: true });
        expect(seen).toHaveLength(2);
        for (const record of seen) {
            expect(record).toMatchObject({ removalPlan: 'no-hook', markerConfirmed: true });
            expect(record).not.toHaveProperty('hookExitCode');
        }
        expect(notify).toHaveBeenCalledWith('/public/demo');
    });

    test('updates the install path, keeps user data and can then uninstall offline', async () => {
        const next = release('2.0.0');
        expect(await runUpdate(ctx('2.0.0'))).toMatchObject({ ok: true });
        expect([read(file), read(config)]).toEqual([next, 'custom']);
        httpDo.mockClear();
        expect(await uninstall()).toMatchObject({ ok: true });
        expect(httpDo).not.toHaveBeenCalled();
        expect(fs.existsSync(disk('/work/public/demo'))).toBe(false);
        expect(read('/work/public/demo-core/keep')).toBe('neighbour');
    });

    test('after install fails only an explicit Retry of the copied alias build runs install again', async () => {
        const next = release('2.0.0', 'demo-core', { install: 'setup.js' });
        const exec = jest.fn().mockReturnValueOnce(7).mockReturnValue(0);
        mockPkgRunner('demo', exec);
        const update = (expectedVersion: string) => runUpdate({ ...ctx('2.0.0'), expectedVersion });
        expect(await update('1.0.0')).toMatchObject({ ok: false, reason: 'install exited with 7' });
        expect(read(file)).toBe(next);
        expect(await update('1.0.0')).toMatchObject({ ok: false });
        expect(await update('2.0.0+other')).toMatchObject({ ok: false });
        release('2.0.0', 'demo-core', { install: 'different.js' });
        expect(await update('2.0.0')).toMatchObject({ ok: false });
        expect(read(file)).toBe(next);
        expect(exec).toHaveBeenCalledTimes(1);
        release('2.0.0', 'demo-core', { install: 'setup.js' });
        expect(await update('2.0.0')).toMatchObject({ ok: true });
        expect(exec.mock.calls.map(args => args[4])).toEqual(['install', 'install']);
        expect([read(file), read(config)]).toEqual([next, 'custom']);
    });

    describe('alias uninstall hook', () => {
        const proof = jobs + '/.hub/demo.json';
        const dir = '/work/public/demo';
        const remove = () => runUninstall({ appName: 'demo', fullName: '', removalVersion: '2.0.0', logs: [] });
        beforeEach(async () => {
            release('2.0.0', 'demo-core', { uninstall: 'remove.js' });
            expect(await runUpdate(ctx('2.0.0'))).toMatchObject({ ok: true });
            httpDo.mockClear();
        });

        test.each([
            { manual: false, byteArray: false }, { manual: true, byteArray: false },
            { manual: false, byteArray: true }, { manual: true, byteArray: true },
        ])('cleans up after a verified hook removed only its manifest (manual recovery $manual, UUID bytes $byteArray)', async ({ manual, byteArray }) => {
            // Neo's uuid.newV4() is serialized as 16 bytes when journaled.
            if (byteArray) modules.uuid = { UUID: class {
                newV4() {
                    const bytes = Uint8Array.from(Buffer.from(randomUUID().replace(/-/g, ''), 'hex'));
                    return Object.assign(bytes, { toJSON: () => Array.from(bytes) });
                }
            } };
            const exec = jest.fn(() => { fs.unlinkSync(disk(file)); return 0; });
            mockPkgRunner('demo', exec);
            if (manual) {
                const run = jest.mocked(runScript).getMockImplementation()!;
                loseReply('verify-uninstall', false);
                expect(await remove()).toMatchObject({ ok: false, needsRecovery: true });
                jest.mocked(runScript).mockImplementation(run);
                expect(read(config)).toBe('custom');
                await expect(recoverJob(await discovered(), 'complete-uninstall', true)).resolves.toBe('Uninstall completed.');
            } else expect(await remove()).toMatchObject({ ok: true });
            expect(exec).toHaveBeenCalledTimes(1);
            expect(httpDo).not.toHaveBeenCalled();
            for (const path of [dir, proof, journal]) expect(fs.existsSync(disk(path))).toBe(false);
            expect(read('/work/public/demo-core/keep')).toBe('neighbour');
        });

        test.each(['changed', 'removed'])('lost verify-uninstall reply invalidates an open dashboard (%s)', async change => {
            const path = '/public/demo/003.dsh';
            write('/work' + path, '{"title":"original"}');
            const opened = stampFileSnapshot({ type: 'dsh', savedCode: read('/work' + path) }, path);
            const version = getFileObservationVersion(path);
            expect(dashboardConflict(opened, path)).toBe(false);
            mockPkgRunner('demo', () => {
                if (change === 'removed') fs.rmSync(disk(dir), { recursive: true });
                else write('/work' + path, '{"title":"changed"}');
                return 0;
            });
            loseReply('verify-uninstall');
            expect(await remove()).toMatchObject({ ok: false, needsRecovery: true, reason: expect.stringContaining('reply lost') });
            if (change === 'removed') expect(fs.existsSync(disk(dir))).toBe(false);
            else expect(read('/work' + path)).toBe('{"title":"changed"}');
            expect(getFileObservationVersion(path)).toBeGreaterThan(version);
            expect(dashboardConflict(opened, path)).toBe(true);
        });

        const claims = ['running-uninstall', 'completed-uninstall'].flatMap(stage =>
            [undefined, null, 0, 7].flatMap(code => [null, 0, 7].map(exit => ({ stage, code, exit }))));
        test.each(claims)('claim-recovery preserves $stage journal $code against receipt $exit', async ({ stage, code, exit }) => {
            const id = await beginJob('demo', 'uninstall');
            await deleteRegistration({ job: id, appName: 'demo', fullName: '', logs: [] });
            write(journal, JSON.stringify({ ...JSON.parse(read(journal)), stage, hookExitCode: code }));
            write(jobs + '/' + id.jobId + '/uninstall.json', JSON.stringify({ ...id, hook: 'uninstall', exitCode: exit, completedAt: 'today' }));
            const run = jest.mocked(runScript).getMockImplementation()!;
            let snapshot: JobRecord | undefined;
            jest.mocked(runScript).mockImplementation(async (body, params, session) => {
                const result = await run(body, params, session);
                if (params?.operation === 'claim-recovery') snapshot = JSON.parse(read(journal));
                return result;
            });
            const valid = exit !== null && (code === exit || (stage === 'running-uninstall' && code === undefined));
            const action = recoverJob(await discovered(), 'complete-uninstall', true);
            if (!valid) await expect(action).rejects.toThrow('Unverified');
            else if (exit === 7) await expect(action).rejects.toThrow('Uninstall hook exited with 7. Package files were removed.');
            else await expect(action).resolves.toBe('Uninstall completed.');
            expect(snapshot).toBeDefined();
            expect(Object.prototype.hasOwnProperty.call(snapshot, 'hookExitCode')).toBe(code !== undefined);
            expect(snapshot?.hookExitCode).toBe(code);
            expect(fs.existsSync(disk(config))).toBe(!valid);
            if (!valid) expect(read(config)).toBe('custom');
        });

        test.each([0, 7])('full directory removal by the hook with exit %i records absence once', async exit => {
            const exec = jest.fn(() => { fs.rmSync(disk(dir), { recursive: true }); return exit; });
            mockPkgRunner('demo', exec);
            const rm = jest.spyOn(jshFs, 'rmSync');
            const run = jest.mocked(runScript).getMockImplementation()!;
            let reads = 0;
            jest.mocked(runScript).mockImplementation(async (body, params, session) => {
                if (params?.operation !== 'delete-package') return run(body, params, session);
                const spy = jest.spyOn(jshFs, 'readFileSync');
                const result = await run(body, params, session);
                reads = spy.mock.calls.filter(([name]) => name.endsWith('/uninstall.json')).length;
                spy.mockRestore();
                expect(JSON.parse(read(journal))).toMatchObject({ hookExitCode: exit, markerConfirmed: true });
                return result;
            });
            const result = await remove();
            expect(result).toMatchObject(exit ? { ok: false, gone: true, reason: 'Uninstall hook exited with 7. Package files were removed.' } : { ok: true });
            expect(reads).toBe(1);
            expect(exec).toHaveBeenCalledTimes(1);
            expect(rm.mock.calls.filter(([p]) => p === dir)).toHaveLength(0);
            for (const p of [proof, journal, dir]) expect(fs.existsSync(disk(p))).toBe(false);
            expect(read('/work/public/demo-core/keep')).toBe('neighbour');
        });

        test.each(['failed', 'replaced', 'missing proof', 'changed proof', 'lost marker', 'changed marker', 'missing receipt', 'wrong owner'])(
            'preserves the remaining directory when its manifest disappears (%s)', async kind => {
                const original = read(proof);
                const exec = jest.fn(() => {
                    fs.unlinkSync(disk(file));
                    if (kind === 'replaced') {
                        fs.rmSync(disk(dir), { recursive: true });
                        write(config, 'replacement');
                    }
                    if (kind === 'missing proof') fs.unlinkSync(disk(proof));
                    if (kind === 'changed proof') write(proof, JSON.stringify({ ...JSON.parse(original), repo: 'other/repo' }));
                    if (kind === 'lost marker' || kind === 'changed marker') {
                        const marker = dir + '/.' + JSON.parse(read(journal)).jobId + '.tmp';
                        if (kind === 'lost marker') fs.rmSync(disk(marker), { force: true });
                        else write(marker, 'replacement');
                    }
                    return kind === 'failed' ? 7 : 0;
                });
                mockPkgRunner('demo', exec);
                const run = jest.mocked(runScript).getMockImplementation()!;
                jest.mocked(runScript).mockImplementation(async (body, params, session) => {
                    if (params?.operation === 'delete-package') {
                        const path = jobs + '/' + params.jobId + '/uninstall.json';
                        if (kind === 'missing receipt') fs.rmSync(disk(path), { force: true });
                        if (kind === 'wrong owner') write(path, JSON.stringify({ ...JSON.parse(read(path)), owner: randomUUID() }));
                    }
                    return run(body, params, session);
                });
                expect(await remove()).toMatchObject({ ok: false, needsRecovery: true });
                await expect(recoverJob(await discovered(), 'complete-uninstall', true)).rejects.toThrow();
                expect(exec).toHaveBeenCalledTimes(1);
                expect(read(config)).toBe(kind === 'replaced' ? 'replacement' : 'custom');
                if (kind !== 'missing proof') expect(read(proof)).toBe(kind === 'changed proof'
                    ? JSON.stringify({ ...JSON.parse(original), repo: 'other/repo' }) : original);
                expect(read('/work/public/demo-core/keep')).toBe('neighbour');
            },
        );

        test.each(['file', 'case', 'folder'])('a marker collision cannot authorize cleanup or overwrite a user %s', async kind => {
            const exec = jest.fn(() => 0);
            mockPkgRunner('demo', exec);
            let marker = '';
            const run = jest.mocked(runScript).getMockImplementation()!;
            jest.mocked(runScript).mockImplementation(async (body, params, session) => {
                if (params?.operation === 'delete-registration') {
                    marker = dir + '/.' + params.jobId + (kind === 'case' ? '.TMP' : '.tmp');
                    if (kind === 'folder') marker += '/keep';
                    write(marker, 'user data');
                }
                return run(body, params, session);
            });
            expect(await remove()).toMatchObject({ ok: false, needsRecovery: true });
            expect(exec).not.toHaveBeenCalled();
            expect([read(marker), read(config)]).toEqual(['user data', 'custom']);
        });

        test.each([false, true])('reset cleans up only its own marker (replaced %s)', async replaced => {
            loseReply('delete-registration');
            expect(await remove()).toMatchObject({ ok: false, needsRecovery: true });
            const marker = dir + '/.' + JSON.parse(read(journal)).jobId + '.tmp';
            expect(fs.existsSync(disk(marker))).toBe(true);
            if (replaced) write(marker, 'user data');
            const original = [read(file), read(config), read(proof)];
            await recoverJob(await discovered(), 'reset', true);
            expect([read(file), read(config), read(proof)]).toEqual(original);
            if (replaced) expect(read(marker)).toBe('user data');
            else expect(fs.existsSync(disk(marker))).toBe(false);
        });
    });

    test('uninstall retires the evidence before a manually restored copy appears', async () => {
        const first = read(file);
        expect(await uninstall()).toMatchObject({ ok: true });
        write(file, first);
        write(config, 'restored');
        expect(await uninstall()).toMatchObject({ ok: false });
        expect([read(file), read(config)]).toEqual([first, 'restored']);
    });

    test.each(['hub-release', 'delete-registration', 'delete-package'])('protects a replacement at %s', async operation => {
        release('2.0.0');
        const changed = JSON.stringify({ name: 'demo-core', version: '1.0.0', description: 'replacement' });
        const run = jest.mocked(runScript).getMockImplementation()!;
        jest.mocked(runScript).mockImplementation(async (body, params, session) => {
            if (params?.operation === operation) write(file, changed);
            return run(body, params, session);
        });
        const result = await (operation === 'hub-release' ? runUpdate(ctx('2.0.0')) : uninstall());
        expect(result.ok).toBe(false);
        expect([read(file), read(config)]).toEqual([changed, 'custom']);
    });

    test('another declaration or repository cannot take over the installation', async () => {
        const before = read(file);
        release('2.0.0', 'other');
        expect((await runUpdate(ctx('2.0.0'))).ok).toBe(false);
        httpDo.mockClear();
        expect((await runUpdate({ ...ctx('2.0.0'), fullName: 'other/repo' })).ok).toBe(false);
        expect(httpDo).not.toHaveBeenCalled();
        expect([read(file), read(config)]).toEqual([before, 'custom']);
    });

    test('offline discovery uses the original path and ignores a changed declaration', async () => {
        const before = JSON.parse(read(file));
        expect((await discoverManagedPackages()).hubInstalls?.get('demo')).toEqual(before);
        write(file, JSON.stringify({ ...before, version: '1.0.0+other' }));
        expect((await discoverManagedPackages()).has('demo')).toBe(false);
        expect((await uninstall()).ok).toBe(false);
        await expect(recoverJob(await discovered(), 'complete-uninstall', true)).rejects.toThrow(/another package/);
        expect(JSON.parse(read(file)).version).toBe('1.0.0+other');
        expect(read(config)).toBe('custom');
    });

    test('the Hub mapping cannot authorize a local ZIP or publication retry', async () => {
        const before = read(file);
        write(registry, registrationV1(false));
        write('/work/public/003.ZIP', JSON.stringify([{ name: 'demo/package.json', data: '{"name":"demo","version":"2.0.0"}' }]));
        expect((await runUpdate({ ...ctx('2.0.0'), source: 'local' })).ok).toBe(false);
        expect((await runUpdate({ ...ctx('1.0.0'), retryPublication: true })).ok).toBe(false);
        expect([read(file), read(config), read(registry)]).toEqual([before, 'custom', registrationV1(false)]);
    });

    test('after a lost response the same Hub install can finish removal with no Hub request', async () => {
        httpDo.mockClear();
        loseReply('delete-registration');
        expect(await uninstall()).toMatchObject({ ok: false, needsRecovery: true });
        expect(read(config)).toBe('custom');
        await expect(recoverJob(await discovered(), 'complete-uninstall', true)).resolves.toBe('Uninstall completed.');
        expect(httpDo).not.toHaveBeenCalled();
        expect(fs.existsSync(disk('/work/public/demo'))).toBe(false);
        expect(read('/work/public/demo-core/keep')).toBe('neighbour');
    });
});

// Shape left by an actual eb338642d install. In particular, the receipt
// contains neither the repository nor the declared name, version or digest.
describe('legacy Hub installation', () => {
    const repo = 'owner/repo';
    const before = '{"name":"demo-core","version":"1.0.0"}';
    const after = '{"name":"demo-core","version":"2.0.0"}';
    const file = (name: string) => '/work/public/' + name + '/package.json';
    const receipt = (name: string) => ({
        installName: name, jobId: randomUUID(), generation: randomUUID(), owner: randomUUID(), kind: 'install',
        stage: 'merging', outcome: 'succeeded', reason: '', hook: null, exitCode: null, completedAt: '2026-12-22T12:04:12.228Z',
    });
    const ctx = (appName: string): LifecycleContext => ({ appName, fullName: repo, tag: 'v2.0.0', source: 'hub', logs: [] });
    const uninstall = () => runUninstall({ appName: 'demo-delete', fullName: '', removalVersion: '1.0.0', logs: [] });
    const old = receipt('demo-update');
    const oldPath = completion(old);
    const update = () => runUpdate(ctx('demo-update'));
    const original = file('demo-update');
    const configPath = '/work/public/demo-update/003.cfg';
    const neighbour = '/work/public/demo-core/keep';
    const api = apiOrigin + '/repos/' + repo;
    const oldRef = api + '/commits/refs%2Ftags%2Fv1.0.0';
    const newSha = 'd'.repeat(40), newTree = 'e'.repeat(40);
    const listing = (name: string) => ({
        name, github: { full_name: repo }, versions: ['v2.0.0', 'v1.1.0', 'v1.0.0'].map(ref => ({
            version: ref.slice(1), minServer: '', origin: { from: 'hub', ref },
        })),
    });
    function releases(installed: string) {
        const manifest = JSON.parse(installed);
        const scripts = Object.keys(manifest.scripts ?? {}).map(key => treeNode(key + '.js'));
        serveHub(new Map<string, unknown>([
            [api + '/commits/refs%2Ftags%2Fv' + manifest.version, commitData],
            [api + '/commits/refs%2Ftags%2Fv2.0.0', { sha: newSha, commit: { tree: { sha: newTree } } }],
            ...[[treeSha, installed], [newTree, after]].map(([sha, data]): [string, unknown] => [
                api + '/git/trees/' + sha + '?recursive=1',
                { sha, truncated: false, tree: [treeNode('package.json', 'blob', '100644', gitBlobHash(Buffer.from(data))), ...(sha === treeSha ? scripts : [])] },
            ]),
        ]), new Map([
            [rawOrigin + '/' + repo + '/' + commitSha + '/package.json', Buffer.from(installed)],
            [rawOrigin + '/' + repo + '/' + newSha + '/package.json', Buffer.from(after)],
        ]));
    }
    beforeEach(async () => {
        const hub = await import('@/api/repository/appStore');
        jest.spyOn(hub, 'fetchPkgHubList').mockResolvedValue(['demo-update', 'demo-delete'].map(listing) as any);
        for (const record of [old, receipt('demo-delete')]) {
            write(completion(record), JSON.stringify(record));
            write(file(record.installName), before);
        }
        write(configPath, 'preserve');
        write('/work/public/demo-delete/003.cfg', 'preserve');
        write(neighbour, 'unrelated');
        releases(before);
    });

    // eb338642d also finished ordinary updates with asset cleanup, even
    // when a package had no extensions. Its last receipt had no hook.
    const upgraded = (name: string) => ({
        ...receipt(name), kind: 'update', stage: 'assets-removed', completedAt: '2026-12-22T12:26:37.724Z',
    });
    test.each(['update', 'uninstall'])('allows %s after a legacy update and checks the installed tag', async action => {
        const name = action === 'update' ? 'demo-update' : 'demo-delete';
        const record = upgraded(name);
        const installed = '{"name":"demo-core","version":"1.1.0"}';
        write(completion(record), JSON.stringify(record));
        write(file(name), installed);
        releases(installed);
        const extras = ['001.CFG', '003.txt', '004.cfg/keep'].map(leaf => '/work/public/demo-update/' + leaf);
        for (const path of extras) write(path, path);
        const shell = jest.mocked(runShell).mockClear();
        const result = action === 'update'
            ? await runUpdate({ ...ctx(name), expectedVersion: '1.1.0' })
            : await runUninstall({ appName: name, fullName: '', removalVersion: '1.1.0', logs: [] });
        expect(result).toMatchObject({ ok: true });
        expect(httpDo.mock.calls[0][0].url).toBe(api + '/commits/refs%2Ftags%2Fv1.1.0');
        expect(shell).not.toHaveBeenCalled();
        if (action === 'update') expect([read(original), read(configPath)]).toEqual([after, 'preserve']);
        else expect(fs.existsSync(disk('/work/public/' + name))).toBe(false);
        expect(extras.map(read)).toEqual(extras);
        expect([read(neighbour), read(config)]).toEqual(['unrelated', 'custom']);
    });

    const legacyExtension = (name: string, withModule: boolean, shape: number, scripts?: Record<string, string>) => {
        const features = withModule ? { dashboard: { panels: [{ panelType: 'demo', module: './note.js', label: 'Note' }] } } : {};
        const manifest = JSON.stringify({ ...JSON.parse(before), scripts, neoExtensions: { apiVersion: 1, features } });
        const done = { ...upgraded(name), stage: 'published', reason: shape === 0 ? '' : undefined,
            hook: shape < 2 ? null : undefined, exitCode: shape < 2 ? null : undefined };
        write(completion(done), JSON.stringify(done));
        write(file(name), manifest);
        const slot = '/work/public/.neo-extensions/' + name + '.json';
        const base = '/public/.neo-extensions-assets/' + name + '/note.';
        const current = base + hash('current') + '.mjs', previous = base + hash('previous') + '.mjs';
        const record = { apiVersion: 1, published: true, features: withModule
            ? { dashboard: { panels: [{ label: 'Note', module: './note.js', panelType: 'demo' }] } } : {},
            assets: withModule ? { './note.js': current } : {}, previousAssets: [previous] };
        write(slot, JSON.stringify(record));
        write('/work' + previous, 'previous');
        if (withModule) {
            write('/work' + current, 'current');
            write('/work/public/' + name + '/note.js', 'current');
        }
        releases(manifest);
        const clone = jest.fn((_repo: string, root: string, opts: { ref: string }) => {
            write(root + '/package.json', opts.ref === 'v1.0.0' ? manifest : after);
            write(root + '/note.js', 'current');
            write(root + '/.git/index', 'DIRC' + '\0\0\0\x02' + '\0'.repeat(24));
            return { headHash: commitSha };
        });
        if (withModule) modules.git = { cloneRepository: clone };
        return { slot, record, current, previous, done, manifest, clone };
    };

    test.each(['ordinary', 'registered', 'with modules'])('Git transport failure cannot verify a legacy %s release', async kind => {
        const name = 'demo-update';
        const extension = kind === 'ordinary' ? undefined : legacyExtension(name, kind === 'with modules', 0);
        const clone = jest.fn(() => { throw Error('connection reset by peer'); });
        modules.git = { cloneRepository: clone };
        expect(await update()).toMatchObject({ ok: false, reason: expect.stringContaining('connection reset by peer') });
        expect(clone).toHaveBeenCalledTimes(1);
        expect(httpDo).not.toHaveBeenCalled();
        expect([read(original), read(configPath), read(neighbour)]).toEqual([extension?.manifest ?? before, 'preserve', 'unrelated']);
        if (extension) {
            expect(read(extension.slot)).toBe(JSON.stringify(extension.record));
            expect(read('/work' + extension.previous)).toBe('previous');
            if (kind === 'with modules') expect(read('/work' + extension.current)).toBe('current');
        }
        for (const prefix of ['/.hub/', '/.hub/.migrated/']) expect(fs.existsSync(disk(jobs + prefix + name + '.json'))).toBe(false);
    });

    describe.each([true, false])('published alias with modules = %s', withModule => {
        test.each([0, 1, 2])('migrates verified HEAD published shape %i for update and uninstall', async shape => {
            const source = legacyExtension('demo-update', withModule, shape);
            expect(await update()).toMatchObject({ ok: true });
            expect([read(original), read(configPath)]).toEqual([after, 'preserve']);
            expect(fs.existsSync(disk(source.slot))).toBe(false);
            const target = legacyExtension('demo-delete', withModule, shape);
            expect(await uninstall()).toMatchObject({ ok: true });
            expect(fs.existsSync(disk(target.slot))).toBe(false);
            expect(fs.existsSync(disk('/work' + target.previous))).toBe(false);
            expect(read(neighbour)).toBe('unrelated');
        });
    });

    test.each(['404', 'offline', 'different Git module', 'damaged previous', 'damaged asset', 'symlink', 'unknown', 'features',
        'extra module', 'missing module', 'withdrawn', 'empty reason without hook', 'partial receipt', 'null reason', 'wrong stage'])(
        'legacy extensions require exact published proof and a real checkout (%s)', async kind => {
            const name = 'demo-update';
            const { clone, slot, record, current, previous, done, manifest } = legacyExtension(name, true, 0, { stop: 'stop.js' });
            if (kind === '404' || kind === 'offline') clone.mockImplementation(() => { throw Error(kind); });
            if (kind === 'different Git module') {
                const originalClone = clone.getMockImplementation()!;
                clone.mockImplementation((repo, root, opts) => {
                    const value = originalClone(repo, root, opts);
                    write(root + '/note.js', 'different');
                    return value;
                });
            }
            if (kind === 'damaged previous') write('/work' + previous, 'changed');
            if (kind === 'damaged asset') write('/work' + current, 'changed');
            if (kind === 'symlink') fs.symlinkSync(disk(configPath), disk('/work' + current + '.link'));
            if (kind === 'unknown') write('/work' + current + '.txt', 'custom');
            if (kind === 'features') write(slot, JSON.stringify({ ...record, features: {} }));
            if (kind === 'extra module') write(slot, JSON.stringify({ ...record, assets: { ...record.assets, './note.mjs': current } }));
            if (kind === 'missing module') write(slot, JSON.stringify({ ...record, assets: {} }));
            if (kind === 'withdrawn') write(slot, JSON.stringify({ ...record, published: false }));
            if (kind === 'empty reason without hook') write(completion(done), JSON.stringify({ ...done, hook: undefined, exitCode: undefined }));
            if (kind === 'partial receipt') write(completion(done), JSON.stringify({ ...done, exitCode: undefined }));
            if (kind === 'null reason') write(completion(done), JSON.stringify({ ...done, reason: null }));
            if (kind === 'wrong stage') write(completion(done), JSON.stringify({ ...done, stage: 'merging' }));
            const originalFiles = [slot, '/work' + current, '/work' + previous, configPath];
            const bytes = originalFiles.map(read);
            const shell = jest.mocked(runShell).mockClear();
            httpDo.mockClear();
            expect(await update()).toMatchObject({ ok: false });
            expect(originalFiles.map(read)).toEqual(bytes);
            expect(read(original)).toBe(manifest);
            expect(shell).not.toHaveBeenCalled();
            expect(httpDo).not.toHaveBeenCalled();
            expect(fs.existsSync(disk(jobs + '/.hub/' + name + '.json'))).toBe(false);
            if (kind === '404' || kind === 'offline') expect(clone).toHaveBeenCalledTimes(1);
        },
    );

    test.each(['start', 'stop', 'dependency', 'retry', 'local'])('extension migration rejects %s commands', async kind => {
        const name = 'demo-update';
        const { clone, manifest } = legacyExtension(name, true, 0, { stop: 'stop.js', start: 'start.js' });
        const request = ctx(name);
        const result = kind === 'start' ? await runStart(request) : kind === 'stop' ? await runStop(request) :
            await runUpdate({ ...request, dependency: kind === 'dependency', retryPublication: kind === 'retry', source: kind === 'local' ? 'local' : 'hub' });
        expect(result.ok).toBe(false);
        expect(clone).not.toHaveBeenCalled();
        expect(read(original)).toBe(manifest);
    });

    test.each(['reset', 'complete-uninstall'] as const)('immutable migration resumes the second write before %s', async action => {
        const name = 'demo-delete';
        const { clone, done } = legacyExtension(name, true, 2);
        const hub = jobs + '/.hub/' + name + '.json';
        const migrated = jobs + '/.hub/.migrated/' + name + '.json';
        const writes: string[] = [];
        let fail = true;
        jest.spyOn(jshFs, 'renameSync').mockImplementation((from, to) => {
            if (to === hub && fail) throw Error('EACCES');
            if (to === hub || to === migrated) writes.push(to);
            fs.renameSync(disk(from), disk(to));
        });
        expect(await uninstall()).toMatchObject({ ok: false, needsRecovery: true });
        const record = await discovered(name) as JobRecord;
        const bytes = read(migrated);
        expect(JSON.parse(bytes)).toEqual({ jobId: record.jobId, generation: record.generation, historyDigest: hash(JSON.stringify(done)),
            expectedHub: expect.objectContaining({ installName: name, repo }) });
        expect(writes).toEqual([migrated]);
        await expect(recoverJob(record, action, true)).rejects.toThrow('EACCES');
        expect(read(migrated)).toBe(bytes);
        expect(read(file(name))).toContain('neoExtensions');
        fail = false;
        await recoverJob(record, action, true);
        expect(clone).toHaveBeenCalledTimes(1);
        expect(writes).toEqual([migrated, hub]);
        expect(read(migrated)).toBe(bytes);
        expect(fs.existsSync(disk(hub))).toBe(action === 'reset');
        expect(fs.existsSync(disk(file(name)))).toBe(action === 'reset');
        expect(read(neighbour)).toBe('unrelated');
    });

    const service = JSON.stringify({ ...JSON.parse(before), scripts: { start: './start.js', stop: './stop.js' } });
    const control = (): LifecycleContext => ({ appName: 'demo-update', fullName: repo, expectedVersion: '1.0.0', logs: [] });
    test.each(['start', 'stop'] as const)('runs only the requested %s after verifying a legacy install', async action => {
        write(original, service);
        write('/work/public/demo-update/start.js', 'start');
        write('/work/public/demo-update/stop.js', 'stop');
        releases(service);
        const exec = jest.fn(() => 0);
        const errors = mockPkgRunner('demo-update', exec);
        const { fetchPkgHubList } = await import('@/api/repository/appStore');
        await discoverManagedPackages();
        expect(fetchPkgHubList).not.toHaveBeenCalled();
        expect(exec).not.toHaveBeenCalled();
        const command = action === 'start' ? runStart : runStop;
        expect(await command(control())).toMatchObject({ ok: true });
        expect(errors).toEqual([]);
        expect(httpDo.mock.calls[0][0].url).toBe(oldRef);
        expect(exec).toHaveBeenCalledTimes(1);
        expect(exec).toHaveBeenCalledWith('/sbin/pkg.js', 'run', '-C', '/work/public/demo-update', action);
        expect([read(original), read(configPath), read(neighbour)]).toEqual([service, 'preserve', 'unrelated']);
        expect([read('/work/public/demo-update/start.js'), read('/work/public/demo-update/stop.js')]).toEqual(['start', 'stop']);
        httpDo.mockClear();
        expect(await (action === 'start' ? runStop : runStart)(control())).toMatchObject({ ok: true });
        expect(httpDo).not.toHaveBeenCalled();
        expect(fetchPkgHubList).toHaveBeenCalledTimes(1);
        expect(exec).toHaveBeenCalledTimes(2);
        expect(exec).toHaveBeenLastCalledWith('/sbin/pkg.js', 'run', '-C', '/work/public/demo-update', action === 'start' ? 'stop' : 'start');
    });

    test.each([
        ['installation', { kind: 'install' }], ['failed update', { outcome: 'failed' }],
        ['unverified hook', { hook: 'start', exitCode: 0 }], ['nonzero exit', { exitCode: 1 }],
        ['modern release', { identityVersion: 1 }], ['tied completion', { completedAt: old.completedAt }],
        ['reused job id', { jobId: old.jobId }],
    ] as const)('does not look past an ambiguous assets-removed record (%s)', async (_label, change) => {
        const record = { ...upgraded('demo-update'), ...change };
        write(completion(record), JSON.stringify(record));
        expect(await update()).toMatchObject({ ok: false });
        expect(httpDo).not.toHaveBeenCalled();
        expect([read(original), read(configPath), read(neighbour)]).toEqual([before, 'preserve', 'unrelated']);
    });

    test.each(['missing receipt', 'missing script', 'other repo', 'ZIP', 'changed script', 'wrong version', 'duplicate tag', 'replacement', 'new receipt'])(
        'refuses control on %s without running a hook or saving proof', async kind => {
            const request = control();
            const installed = kind === 'missing script' ? before : service;
            write(original, installed);
            releases(installed);
            const shell = jest.mocked(runShell).mockClear();
            if (kind === 'missing receipt') fs.unlinkSync(disk(oldPath));
            if (kind === 'other repo') request.fullName = 'other/repo';
            if (kind === 'ZIP') request.source = 'local';
            if (kind === 'wrong version') request.expectedVersion = '1.0.0+different';
            if (kind === 'changed script') releases(before);
            if (kind === 'duplicate tag') {
                const { fetchPkgHubList } = await import('@/api/repository/appStore');
                const row = listing(request.appName);
                row.versions.push({ ...row.versions[2], origin: { from: 'hub', ref: '1.0.0' } });
                jest.mocked(fetchPkgHubList).mockResolvedValue([row] as any);
            }
            const changed = JSON.stringify({ ...JSON.parse(service), description: 'replacement' });
            const run = jest.mocked(runScript).getMockImplementation()!;
            jest.mocked(runScript).mockImplementation(async (body, params, session) => {
                if (params?.operation === 'verify-legacy-hub') {
                    if (kind === 'replacement') write(original, changed);
                    if (kind === 'new receipt') {
                        const later = upgraded(request.appName);
                        write(completion(later), JSON.stringify(later));
                    }
                }
                return run(body, params, session);
            });
            expect(await runStart(request)).toMatchObject({ ok: false });
            expect(shell).not.toHaveBeenCalled();
            if (kind !== 'changed script') expect(httpDo).not.toHaveBeenCalled();
            expect(fs.existsSync(disk(jobs + '/.hub/demo-update.json'))).toBe(false);
            expect([read(original), read(configPath), read(neighbour)]).toEqual([kind === 'replacement' ? changed : installed, 'preserve', 'unrelated']);
        },
    );

    test('rechecks the migrated manifest inside the hook runner before executing the command', async () => {
        write(original, service);
        releases(service);
        const replacement = JSON.stringify({ ...JSON.parse(service), scripts: { stop: './other.js' } });
        const exec = jest.fn(() => 0);
        const errors = mockPkgRunner('demo-update', exec, () => write(original, replacement));
        expect(await runStop(control())).toMatchObject({ ok: false });
        expect(errors).toEqual([expect.stringContaining('another package')]);
        expect(exec).not.toHaveBeenCalled();
        expect([read(original), read(configPath), read(neighbour)]).toEqual([replacement, 'preserve', 'unrelated']);
    });

    test('a dependency step cannot take over an old Hub directory', async () => {
        expect(await runUpdate({ ...ctx('demo-update'), dependency: true })).toMatchObject({ ok: false });
        expect(httpDo).not.toHaveBeenCalled();
        expect([read(original), read(configPath), read(neighbour)]).toEqual([before, 'preserve', 'unrelated']);
    });

    test('a malformed completion beside a valid receipt is not permission to replace a package', async () => {
        const extra = path.dirname(oldPath) + '/003.json';
        write(extra, '{');
        expect(await update()).toMatchObject({ ok: false });
        expect(httpDo).not.toHaveBeenCalled();
        expect([read(extra), read(original), read(configPath)]).toEqual(['{', before, 'preserve']);
    });

    test('the saved proof still requires the requested build and source', async () => {
        write(original, service);
        releases(service);
        const exec = jest.fn(() => 0);
        mockPkgRunner('demo-update', exec);
        expect(await runStart(control())).toMatchObject({ ok: true });
        httpDo.mockClear();
        expect(await runStop({ ...control(), fullName: 'elsewhere/repo' })).toMatchObject({ ok: false });
        expect(await runStop({ ...control(), source: 'local' })).toMatchObject({ ok: false });
        expect(await runStop({ ...control(), expectedVersion: '1.0.0+other' })).toMatchObject({ ok: false });
        expect(exec).toHaveBeenCalledTimes(1);
        expect(httpDo).not.toHaveBeenCalled();
        expect([read(original), read(configPath)]).toEqual([service, 'preserve']);
    });

    test('updates by install name after checking the installed tag, then uses the durable proof offline', async () => {
        expect(await update()).toMatchObject({ ok: true });
        expect(httpDo.mock.calls[0][0].url).toBe(oldRef);
        expect([read(original), read(configPath), read(neighbour)]).toEqual([after, 'preserve', 'unrelated']);
        expect((await discoverManagedPackages()).hubInstalls?.get('demo-update')).toEqual(JSON.parse(after));
        httpDo.mockClear();
        expect(await runUninstall({ appName: 'demo-update', fullName: '', logs: [] })).toMatchObject({ ok: true });
        expect(httpDo).not.toHaveBeenCalled();
        expect([read(file('demo-delete')), read(neighbour)]).toEqual([before, 'unrelated']);
    });

    test('uninstalls without an update and cannot reclaim the manually restored folder', async () => {
        expect(await uninstall()).toMatchObject({ ok: true });
        expect(fs.existsSync(disk('/work/public/demo-delete'))).toBe(false);
        write(file('demo-delete'), before);
        write('/work/public/demo-delete/003.cfg', 'restored');
        httpDo.mockClear();
        expect(await uninstall()).toMatchObject({ ok: false });
        expect(httpDo).not.toHaveBeenCalled();
        expect([read(file('demo-delete')), read('/work/public/demo-delete/003.cfg'), read(original), read(neighbour)])
            .toEqual([before, 'restored', before, 'unrelated']);
    });

    test.each(['missing', 'wrong owner', 'invalid UUID', 'failed', 'directory', 'case', 'removed', 'changed manifest', 'wrong repo', 'ZIP', 'retry', 'wrong build'])(
        'refuses %s until both the history and the installed Hub release match', async kind => {
            const request = ctx('demo-update');
            if (kind === 'missing') fs.unlinkSync(disk(oldPath));
            if (kind === 'wrong owner') write(oldPath, JSON.stringify({ ...old, owner: 'invalid' }));
            if (kind === 'invalid UUID') write(oldPath, JSON.stringify({ ...old, owner: '-'.repeat(36) }));
            if (kind === 'failed') write(oldPath, JSON.stringify({ ...old, outcome: 'failed' }));
            if (kind === 'directory') { fs.unlinkSync(disk(oldPath)); write(oldPath + '/003.txt', 'keep'); }
            if (kind === 'case') fs.renameSync(disk(oldPath), disk(oldPath.replace('.json', '.JSON')));
            const removal = { ...receipt('demo-update'), kind: 'uninstall', stage: 'uninstall-confirmed', completedAt: '2026-12-22T12:04:13.228Z' };
            if (kind === 'removed') write(completion(removal), JSON.stringify(removal));
            if (kind === 'changed manifest') write(original, JSON.stringify({ ...JSON.parse(before), scripts: { stop: 'other.js' } }));
            if (kind === 'wrong build') write(original, '{"name":"demo-core","version":"1.0.0+other"}');
            if (kind === 'wrong repo') request.fullName = 'other/repo';
            if (kind === 'ZIP') {
                request.source = 'local';
                write('/work/public/003.ZIP', JSON.stringify([{ name: 'demo-update/package.json', data: '{"name":"demo-update","version":"2.0.0"}' }]));
            }
            if (kind === 'retry') { request.retryPublication = true; request.tag = 'v1.0.0'; }
            const untouched = read(original);
            const shell = jest.mocked(runShell).mockClear();
            expect(await runUpdate(request)).toMatchObject({ ok: false });
            expect(shell).not.toHaveBeenCalled();
            if (kind !== 'changed manifest') expect(httpDo).not.toHaveBeenCalled();
            expect([read(original), read(configPath), read(neighbour)]).toEqual([untouched, 'preserve', 'unrelated']);
            expect(fs.existsSync(disk(jobs + '/.hub/demo-update.json'))).toBe(false);
            if (kind === 'directory') { expect(read(oldPath + '/003.txt')).toBe('keep'); fs.rmSync(disk(oldPath), { recursive: true }); }
            if (kind === 'case') fs.renameSync(disk(oldPath.replace('.json', '.JSON')), disk(oldPath));
            if (kind === 'removed') fs.unlinkSync(disk(completion(removal)));
            write(oldPath, JSON.stringify(old));
            write(original, before);
            expect(await update()).toMatchObject({ ok: true });
            expect([read(original), read(configPath)]).toEqual([after, 'preserve']);
        },
    );
});

test('offline registered notes retains its scanned version when the individual file request fails', async () => {
    const { buildCatalog } = await import('@/components/side/AppStore/catalog');
    const { planPackageChange, planStateFromCatalog } = await import('@/components/side/AppStore/pkgPlan');
    const archives = await import('@/api/repository/onpremCatalog');
    const hub = await import('@/api/repository/appStore');
    const files = await import('@/api/repository/fileTree');
    const api = await import('@/api/repository/api');
    write('/work/public/.neo-extensions/notes.json', registrationV1(true));
    const manifest = { name: 'notes', version: '1.0.0', neoExtensions: { apiVersion: 1, features: {} } };
    write('/work/public/notes/package.json', JSON.stringify(manifest));
    jest.spyOn(hub, 'fetchPkgHubList').mockRejectedValue(Error('offline'));
    jest.spyOn(files, 'getFiles').mockResolvedValue({ data: { isDir: true, children: [{ name: 'notes', isDir: true }] } } as any);
    const readOne = jest.spyOn(api, 'getFileList').mockRejectedValue(Error('temporary failure'));
    archives.invalidateLocalArchiveCache();
    const onLocal = jest.fn();
    const result = await buildCatalog({ onLocal });
    expect(archives.getInstalledDirs().notes).toMatchObject({ name: 'notes', version: '1.0.0' });
    expect(result.mode).toBe('offline');
    for (const pass of [onLocal.mock.calls[0][0], result]) {
        expect(pass.all).toMatchObject([{ name: 'notes', installed_frontend: true, installed_version: '1.0.0', versions: [],
            installed_invalid: { field: 'manifest', reason: 'temporary failure' }, installed_needsUnread: true }]);
        expect(pass.all[0].installed_unpublished).toBeFalsy();
        const state = planStateFromCatalog(pass.all, '8.9.0', 'offline');
        expect(planPackageChange(state, { kind: 'uninstall', name: 'notes' }).steps).toHaveLength(1);
        expect(planPackageChange(state, { kind: 'update', name: 'notes', version: '2.0.0' }).blocked?.code).toBe('unread');
    }
    expect(readOne).toHaveBeenCalledTimes(1);
    readOne.mockResolvedValue({ data: manifest } as any);
    const recovered = (await buildCatalog()).all[0];
    expect(recovered.installed_frontend).toBe(true);
    expect(recovered.installed_invalid).toBeUndefined();
    expect(read(config)).toBe('custom');
});

test.each(['missing', 'unreadable', 'different version'])('a scanned installation cannot be removed after a %s manifest read', async kind => {
    const path = '/work/public/notes/package.json';
    const slot = '/work/public/.neo-extensions/notes.json';
    const ownFile = '/work/public/notes/003.CFG';
    write(slot, registrationV1(true));
    write(ownFile, 'personal');
    if (kind !== 'missing') write(path, kind === 'unreadable' ? '{' : JSON.stringify({ name: 'notes', version: '2.0.0' }));
    const result = await runUninstall({ appName: 'notes', fullName: '', logs: [], removalVersion: '1.0.0' });
    expect(result.ok).toBe(false);
    await expect(recoverJob(await discovered('notes'), 'complete-uninstall', true)).rejects.toThrow();
    expect([read(slot), read(ownFile), read(config)]).toEqual([registrationV1(true), 'personal', 'custom']);
});

describe('Git transport failures for new Hub releases', () => {
    const api = apiOrigin + '/repos/owner/repo';
    const commit = api + '/commits/refs%2Ftags%2Fv2.0.0';
    const tree = api + '/git/trees/' + treeSha + '?recursive=1';
    const raw = rawOrigin + '/owner/repo/' + commitSha + '/';
    const dir = '/work/public/demo/';
    const before = '{"name":"demo","version":"1.0.0"}';
    const next = { name: 'demo', version: '2.0.0' };
    const extras = ['001.CFG', '003.txt', '004.cfg/keep'];
    const update = () => runUpdate({ appName: 'demo', fullName: 'owner/repo', tag: 'v2.0.0', source: 'hub', logs: [] });
    function release(manifest: object, leaf = '002.cfg') {
        serveHub(new Map<string, unknown>([
            [commit, commitData],
            [tree, { sha: treeSha, truncated: false, tree: [treeNode('package.json'), treeNode(leaf)] }],
        ]), new Map([[raw + 'package.json', Buffer.from(JSON.stringify(manifest))], [raw + leaf, Buffer.from('new')]]));
    }
    function failClone(message: string) {
        modules.git = { cloneRepository: (_url: string, root: string) => {
            write(root + '/partial.txt', 'incomplete clone');
            throw Error(message);
        } };
    }
    function checkFiles(manifest = before) {
        expect(fs.readdirSync(disk(dir)).sort()).toEqual([
            '001.CFG', ...(manifest === before ? [] : ['002.cfg']), '003.txt', '004.cfg', 'package.json', 'user.cfg',
        ]);
        expect(extras.map(leaf => read(dir + leaf))).toEqual(extras);
        expect([read(dir + 'package.json'), read(config)]).toEqual([manifest, 'custom']);
        expect(fs.existsSync(disk(registry))).toBe(false);
    }
    beforeEach(() => {
        write(dir + 'package.json', before);
        for (const leaf of extras) write(dir + leaf, leaf);
        release(next);
    });

    test.each(['dependencies', 'cgi-dependencies'])('a failed %s install keeps the server reason after fallback', async hook => {
        fs.rmSync(disk(dir), { recursive: true });
        failClone('EOF');
        const cgi = hook === 'cgi-dependencies';
        const dependencies = { library: '1' };
        const manifest = JSON.stringify({ ...next, ...(!cgi && { dependencies }), scripts: { install: 'install.js' } });
        const nodes = cgi ? [treeDir('cgi-bin'), treeNode('cgi-bin/package.json')] : [];
        const files = new Map([[raw + 'package.json', Buffer.from(manifest)]]);
        if (cgi) files.set(raw + 'cgi-bin/package.json', Buffer.from(JSON.stringify({ dependencies })));
        serveHub(new Map<string, unknown>([
            [commit, commitData],
            [tree, { sha: treeSha, truncated: false, tree: [treeNode('package.json'), ...nodes] }],
        ]), files);
        const exec = mockHookResponse('dependency failed');
        const result = await runInstall({ appName: 'demo', fullName: 'owner/repo', tag: 'v2.0.0', source: 'hub', logs: [] });
        expect(result).toMatchObject({ ok: false, reason: hook + ' exited with 7' });
        expect(result).not.toHaveProperty('issue');
        expect(exec).toHaveBeenCalledTimes(1);
        expect(exec).toHaveBeenCalledWith('/sbin/pkg.js', 'install', '-C', cgi ? dir + 'cgi-bin' : '/work/public/demo');
        expect(read(dir + 'package.json')).toBe(manifest);
    });

    test.each(['connection reset by peer', 'EOF', 'i/o timeout', 'TLS handshake timeout', 'download failed', 'EIO'])(
        'discards the partial clone and downloads only the pinned release after %s', async message => {
            failClone(message);
            expect(await update()).toMatchObject({ ok: true });
            expect(httpDo.mock.calls.map(([request]) => request.url)).toEqual([commit, tree, raw + 'package.json', raw + '002.cfg']);
            checkFiles(JSON.stringify(next));
            expect(read(dir + '002.cfg')).toBe('new');
        },
    );

    test.each([null, {}, false])('requires a verified checkout for a neoExtensions value of %p', async neoExtensions => {
        failClone('EOF');
        release({ ...next, neoExtensions });
        expect(await update()).toMatchObject({ ok: false, reason: 'Extension releases require a verified Git checkout' });
        expect(httpDo).toHaveBeenCalledTimes(4);
        checkFiles();
    });

    test.each([undefined, null, {}, { headHash: 'bad' }, { headHash: commitSha.toUpperCase() }])(
        'never tries HTTP when Git returned %p without a valid hash', async checkout => {
            modules.git = { cloneRepository: () => checkout };
            expect(await update()).toMatchObject({ ok: false, reason: 'Missing checkout hash' });
            expect(httpDo).not.toHaveBeenCalled();
            checkFiles();
        },
    );

    test.each([
        ['HTTP exception', /connection refused/], ['HTTP 404', /Hub request failed: 404/], ['no response', /.+/],
        ['invalid commit', /Invalid Hub commit or tree SHA/], ['cleanup', /cannot clean source/],
    ] as const)('keeps the installation intact if fallback also fails (%s)', async (kind, reason) => {
        failClone('download failed');
        if (kind === 'HTTP exception') httpDo.mockImplementation(() => { throw Error('connection refused'); });
        if (kind === 'HTTP 404') serveHub(new Map(), new Map());
        if (kind === 'no response') httpDo.mockImplementation(() => undefined);
        if (kind === 'invalid commit') serveHub(new Map([[commit, { ...commitData, sha: 'moving' }]]), new Map());
        if (kind === 'cleanup') {
            const remove = jshFs.rmSync;
            jest.spyOn(jshFs, 'rmSync').mockImplementation((target, options) => {
                if (target.endsWith('/source')) throw Error('cannot clean source');
                remove(target, options);
            });
        }
        expect(await update()).toMatchObject({ ok: false, reason: expect.stringMatching(reason) });
        expect(httpDo.mock.calls.map(([request]) => request.url)).toEqual(kind === 'cleanup' ? [] : [commit]);
        checkFiles();
    });

    test('a downloaded file cannot replace a directory with the same name', async () => {
        failClone('EOF');
        release(next, '004.cfg');
        expect(await update()).toMatchObject({ ok: false, reason: 'Expected file: ' + dir + '004.cfg' });
        checkFiles();
    });
});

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
    write(registry, JSON.stringify({ ...JSON.parse(registrationV1(false)), previousAssets: [stale.slice('/work'.length)] }));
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

test('installing an ordinary package after only its directory disappeared retires its old extension', async () => {
    const name = 'fresh';
    const slot = '/work/public/.neo-extensions/fresh.json';
    const asset = '/work/public/.neo-extensions-assets/fresh/old.' + hash('old') + '.mjs';
    write(slot, registrationV1(true, { './old.js': asset.slice(5) }));
    write(asset, 'old');
    write(registry, 'neighbor');
    const manifest = '{"name":"fresh","version":"2.0.0"}';
    const api = apiOrigin + '/repos/owner/repo';
    serveHub(new Map<string, unknown>([
        [api + '/commits/refs%2Ftags%2Fv2', commitData],
        [api + '/git/trees/' + treeSha + '?recursive=1', { sha: treeSha, truncated: false, tree: [treeNode('package.json')] }],
    ]), new Map([[rawOrigin + '/owner/repo/' + commitSha + '/package.json', Buffer.from(manifest)]]));
    const refresh = jest.fn();
    const stop = listenForRegistryChanges(refresh);
    try {
        const result = await runInstall({ appName: name, fullName: 'owner/repo', tag: 'v2', logs: [] });
        expect(result).toMatchObject({ ok: true });
        expect(read('/work/public/fresh/package.json')).toBe(manifest);
        expect(fs.existsSync(disk(slot))).toBe(false);
        expect(fs.existsSync(disk(asset))).toBe(false);
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(read(registry)).toBe('neighbor');
        expect(read(config)).toBe('custom');
    } finally { stop(); }
});

test.each(['install', 'update'] as const)('asset cleanup after an interrupted %s registry removal verifies the registration before retrying', async action => {
    const asset = '/work/public/.neo-extensions-assets/demo/module.mjs';
    write(asset, 'old');
    write(registry, registrationV1(false));
    const unlink = jshFs.unlinkSync;
    const denied = jest.spyOn(jshFs, 'unlinkSync').mockImplementation(path => {
        if (path === registry) throw Error('EACCES');
        unlink(path);
    });
    const failed = await managedJob({ appName: 'demo', fullName: '', logs: [] }, action, async ctx => {
        await deleteRegistration(ctx);
        return { ok: true, log: '' };
    });
    expect(failed).toMatchObject({ ok: false, reason: 'EACCES' });
    const record = await discovered();
    expect(record).toMatchObject({ stage: 'pending-asset-cleanup' });
    denied.mockRestore();
    write(registry, registrationV1(true));
    await expect(recoverJob(record, 'recheck')).rejects.toThrow('Registration changed');
    expect(read(asset)).toBe('old');
    write(registry, registrationV1(false));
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
    await expect(recoverJob(middle, 'complete-uninstall', true)).rejects.toThrow('remaining files');
    expect(read(config)).toBe('custom');
    fs.renameSync(disk('/work/public/demo'), disk('/work/public/replacement'));
    expect(await recoverJob(await discovered(), 'complete-uninstall', true)).toBe('Uninstall completed.');
    expect(read('/work/public/replacement/user.cfg')).toBe('custom');
    expect(await recoverJob(first, 'recheck')).toBe('Job completed.');
    expect(await recoverJob(middle, 'recheck')).toBe('Job completed.');
});

test('the managed uninstall reports removal and verification after the hook and leaves a sibling alone', async () => {
    const asset = '/work/public/.neo-extensions-assets/demo/module.' + hash('module') + '.mjs';
    write(registry, registrationV1(true, { './module.js': asset.slice('/work'.length) }));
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

test('an unreadable job blocks only its package and is never eligible for reset', async () => {
    const id = await beginJob('healthy', 'install');
    write(journal, 'preserve');
    const readFile = jshFs.readFileSync;
    jest.spyOn(jshFs, 'readFileSync').mockImplementation((file, mode) => {
        if (file === journal) throw Object.assign(Error('read failed'), { code: 'EIO' });
        return readFile(file, mode);
    });
    const all = await discoverManagedPackages();
    expect(all.get('healthy')).toMatchObject({ jobId: id.jobId });
    expect(all.get('demo')).toMatchObject({ corrupt: true, blocked: true, reason: expect.stringContaining('read failed') });
    await expect(recoverJob(all.get('demo')!, 'reset', true)).rejects.toThrow();
    expect(read(journal)).toBe('preserve');
});

test.each(['neo-pkg-센서', 'neo-pkg-demo 2', 'neo-pkg-센서  3', 'neo-pkg-a+b'])('ordinary package %s supports jobs and reads, but not publication', async name => {
    const { readManifestResult } = await import('@/components/side/AppStore/pkgLifecycle/manifest');
    const { isInstallName } = await import('./types');
    write('/work/public/' + name + '/package.json', JSON.stringify({ name, version: '1.0.0' }));
    expect(await readManifestResult(name)).toMatchObject({ status: 'ok', manifest: { name, version: '1.0.0' } });
    const id = await beginJob(name, 'uninstall');
    expect(await discovered(name)).toMatchObject({ jobId: id.jobId });
    expect(isInstallName(name)).toBe(false);
});

test('ordinary package names still reject unsafe or ambiguous paths and respect the byte limit', async () => {
    const { isPackageName } = await import('./types');
    for (const name of [' name', 'name ', 'name.', 'name\t2', 'name\n2', 'a /b', 'AUX', 'a\\b']) {
        expect(isPackageName(name)).toBe(false);
    }
    expect(isPackageName('가'.repeat(69))).toBe(false);
    expect(isPackageName('가'.repeat(68))).toBe(true);
    expect(isPackageName('가/나')).toBe(false);
    expect(isPackageName('cgi-bin')).toBe(false);
});

test.each(['Base.css', 'base.css/inside', 'base.CSS'])('a destination conflict at themes/%s leaves the whole installed version untouched', async conflict => {
    const { MERGE_RELEASE } = await import('@/components/side/AppStore/pkgLifecycle/releaseSource');
    const id = await beginJob('demo', 'update');
    const source = jobs + '/' + id.jobId + '/source/';
    const dest = '/work/public/demo/';
    const installed = ['app.js', 'package.json', 'themes/' + conflict, 'conf/001.json', 'conf/003.JSON', 'logs/003.log/data'];
    for (const file of installed) write(dest + file, 'old ' + file);
    for (const file of ['app.js', 'package.json', 'new/file.txt', 'themes/base.css']) write(source + file, 'new ' + file);
    await expect(jobRequest(id, 'merge', MERGE_RELEASE + 'mergeRelease(jobDir + "/source", destination, true, false);'))
        .rejects.toThrow(/Ambiguous path spelling|Expected file/);
    for (const file of installed) expect(read(dest + file)).toBe('old ' + file);
    expect(fs.existsSync(disk(dest + 'new'))).toBe(false);
    expect(read(config)).toBe('custom');
});

test.each(['conf/003.JSON', 'logs/003.log'])('a directory at %s cannot stand in for a preserved file', async file => {
    const { MERGE_RELEASE } = await import('@/components/side/AppStore/pkgLifecycle/releaseSource');
    const id = await beginJob('demo', 'update');
    const source = jobs + '/' + id.jobId + '/source/';
    const dest = '/work/public/demo/';
    const installed = ['app.js', 'package.json', 'conf/001.json', file + '/inside'];
    for (const name of installed) write(dest + name, 'old ' + name);
    for (const name of ['app.js', 'package.json', 'conf/001.json', file]) write(source + name, 'new ' + name);
    await expect(jobRequest(id, 'merge', MERGE_RELEASE + 'mergeRelease(jobDir + "/source", destination, true, false);'))
        .rejects.toThrow('Expected file: ' + dest + file);
    for (const name of installed) expect(read(dest + name)).toBe('old ' + name);
    expect(read(config)).toBe('custom');
});

test('a late write failure does not move the installed version ahead of the release files', async () => {
    const { MERGE_RELEASE } = await import('@/components/side/AppStore/pkgLifecycle/releaseSource');
    const id = await beginJob('demo', 'update');
    const source = jobs + '/' + id.jobId + '/source/';
    const dest = '/work/public/demo/';
    write(source + 'package.json', '{"version":"2.0.0"}');
    write(source + 'theme.css', 'new');
    write(dest + 'package.json', '{"version":"1.0.0"}');
    write(dest + 'theme.css', 'old');
    const savedWrite = jshFs.writeFileSync;
    jest.spyOn(jshFs, 'writeFileSync').mockImplementation((file, data) => {
        if (file === dest + 'theme.css') throw Error('write failed');
        savedWrite(file, data);
    });
    await expect(jobRequest(id, 'merge', MERGE_RELEASE + 'mergeRelease(jobDir + "/source", destination, true, false);')).rejects.toThrow('write failed');
    expect(read(dest + 'package.json')).toBe('{"version":"1.0.0"}');
    expect(read(dest + 'theme.css')).toBe('old');
    expect(read(config)).toBe('custom');
});

test('reset after merging the target version leaves a retryable registration and keeps user files', async () => {
    const { MERGE_RELEASE } = await import('@/components/side/AppStore/pkgLifecycle/releaseSource');
    const id = await beginJob('demo', 'update');
    const dest = '/work/public/demo', source = jobs + '/' + id.jobId + '/source';
    const record = registrationV1(false);
    write(registry, record);
    write(dest + '/package.json', '{"version":"1.0.0"}');
    write(source + '/package.json', '{"version":"2.0.0"}');
    for (const file of ['conf/custom.json', 'logs/001.LOG', 'logs/003.log']) {
        write(dest + '/' + file, 'keep ' + file);
        write(source + '/' + file, 'replacement');
    }
    await jobRequest(id, 'merge', MERGE_RELEASE + 'job.stage = "merging"; saveJob(job); mergeRelease(jobDir + "/source", destination, true, false);');
    const pending = await discovered();
    await expect(recoverJob(pending, 'recheck')).resolves.toMatch(/Pending verification/);
    await recoverJob(pending, 'reset', true);
    const managed = await discoverManagedPackages();
    expect(managed.get('demo')).toBeNull();
    expect(managed.unpublished?.has('demo')).toBe(true);
    expect(read(registry)).toBe(record);
    expect(read(dest + '/package.json')).toBe('{"version":"2.0.0"}');
    for (const file of ['conf/custom.json', 'logs/001.LOG', 'logs/003.log']) expect(read(dest + '/' + file)).toBe('keep ' + file);
    write(registry, '{"published":true}');
    expect((await discoverManagedPackages()).unpublished?.has('demo')).toBeFalsy();
});

test('ambiguous case variants block both names without hiding another pending job', async () => {
    const healthy = await beginJob('other', 'update');
    write(journal, 'keep');
    // Simulate a case-sensitive volume even on a case-insensitive development machine.
    const readDir = jshDir.readDir;
    jest.spyOn(jshDir, 'readDir').mockImplementation(dir => {
        const entries = readDir(dir);
        if (dir === jobs) entries.push({ name: () => 'DEMO.json' });
        return entries;
    });
    const all = await discoverManagedPackages();
    for (const name of ['demo', 'DEMO']) expect(all.get(name)).toMatchObject({ blocked: true, reason: expect.stringContaining('Ambiguous') });
    expect(all.get('other')).toMatchObject({ jobId: healthy.jobId });
    expect(read(journal)).toBe('keep');
});

test.each(['removing-package', 'package-removed', 'assets-removed', 'uninstall-confirmed'])('recovery after %s cannot delete a replacement package', async stage => {
    const id = await beginJob('demo', 'uninstall');
    await jobRequest(id, 'stage', 'removePath(destination, true); job.stage = String($.params.stage); saveJob(job);', { stage });
    write(config, 'new package');
    const asset = '/work/public/.neo-extensions-assets/demo/new.mjs';
    write(asset, 'replacement asset');
    const removed = jest.fn();
    await expect(recoverJob(await discovered(), 'complete-uninstall', true, removed)).rejects.toThrow(/remaining files|changed/i);
    expect(removed).not.toHaveBeenCalled();
    expect(read(config)).toBe('new package');
    expect(read(asset)).toBe('replacement asset');
    expect(JSON.parse(read(journal)).stage).toBe(stage);
});

test.each(['removing-assets', 'assets-removed', 'uninstall-confirmed'])('recovery after %s cannot delete replacement assets', async stage => {
    const id = await beginJob('demo', 'uninstall');
    await jobRequest(id, 'stage', 'removePath(destination, true); job.stage = String($.params.stage); saveJob(job);', { stage });
    const file = '/work/public/.neo-extensions-assets/demo/new.mjs';
    write(file, 'new asset');
    await expect(recoverJob(await discovered(), 'complete-uninstall', true)).rejects.toThrow(/remaining files|changed/i);
    expect(read(file)).toBe('new asset');
});

test.each(['removing-package', 'removing-assets'])('recovery at %s can finish when removal succeeded before the journal write', async stage => {
    const id = await beginJob('demo', 'uninstall');
    await jobRequest(id, 'stage', 'removePath(destination, true); job.stage = String($.params.stage); saveJob(job);', { stage });
    if (stage === 'removing-package') write('/work/public/.neo-extensions-assets/demo/old.mjs', 'old asset');
    const sibling = '/work/public/other/logs/003.LOG';
    write(sibling, 'preserved');
    await expect(recoverJob(await discovered(), 'complete-uninstall', true)).resolves.toBe('Uninstall completed.');
    expect(fs.existsSync(disk('/work/public/.neo-extensions-assets/demo'))).toBe(false);
    expect(fs.existsSync(disk(journal))).toBe(false);
    expect(read(sibling)).toBe('preserved');
});

function loseReply(operation: string, delivered = true) {
    const run = jest.mocked(runScript).getMockImplementation()!;
    jest.mocked(runScript).mockClear().mockImplementation(async (body, params, session) => {
        if (params?.operation !== operation) return run(body, params, session);
        if (delivered) await run(body, params, session);
        return { ok: false, log: '', reason: 'reply lost' };
    });
}

test.each([true, false])('a lost uninstall finish needs proof of completion (delivered: %s)', async delivered => {
    write('/work/public/demo/package.json', '{}');
    loseReply('finish', delivered);
    const result = await runUninstall({ appName: 'demo', fullName: '', logs: [] });
    const operations = jest.mocked(runScript).mock.calls.map(([, params]) => params?.operation);
    expect(operations.filter(op => op === 'delete-package')).toHaveLength(1);
    expect(operations.filter(op => op === 'finish')).toHaveLength(1);
    expect(fs.existsSync(disk(config))).toBe(false);
    expect(fs.existsSync(disk(journal))).toBe(!delivered);
    expect(result).toMatchObject(delivered ? { ok: true } : { ok: false, needsRecovery: true });
});

test('a mismatched completion cannot confirm a lost uninstall reply or change a new installation', async () => {
    const run = jest.mocked(runScript).getMockImplementation()!;
    jest.mocked(runScript).mockImplementation(async (body, params, session) => {
        const response = await run(body, params, session);
        if (params?.operation !== 'finish') return response;
        const file = completion({ installName: 'demo', jobId: params.jobId, generation: params.generation, owner: params.owner });
        write(file, JSON.stringify({ ...JSON.parse(read(file)), owner: randomUUID() }));
        write(config, 'new installation');
        return { ok: false, log: '', reason: 'reply lost' };
    });
    const result = await runUninstall({ appName: 'demo', fullName: '', logs: [] });
    expect(result).toMatchObject({ ok: false, needsRecovery: true });
    expect(result).not.toHaveProperty('removed');
    expect(read(config)).toBe('new installation');
});

test.each(['reset', 'recheck'] as const)('%s refreshes the registry after a lost publish reply without rewriting it', async action => {
    const job = await beginJob('demo', 'update');
    write(jobs + '/' + job.jobId + '/declaration.json', '{"features":{}}');
    loseReply('publish');
    const refresh = jest.fn();
    const stop = listenForRegistryChanges(refresh);
    try {
        await expect(publishAssets({ job, appName: 'demo', logs: [], fullName: '' }, [])).rejects.toThrow('reply lost');
        const published = read(registry);
        expect(JSON.parse(published).published).toBe(true);
        expect(refresh).not.toHaveBeenCalled();
        await recoverJob(await discovered(), action, true);
        expect(read(registry)).toBe(published);
        expect(read(config)).toBe('custom');
        expect(refresh).toHaveBeenCalledTimes(1);
    } finally { stop(); }
});

test.each([false, true])('a managed uninstall distinguishes a failed hook from a failed file removal (lost reply: %s)', async lost => {
    if (lost) loseReply('finish');
    write('/work/public/demo/package.json', JSON.stringify({ scripts: { uninstall: 'exit 7' } }));
    jest.mocked(runShell).mockImplementationOnce(async () => {
        const job = JSON.parse(read(journal));
        write(jobs + '/' + job.jobId + '/uninstall.json', JSON.stringify({ ...job, hook: 'uninstall', exitCode: 7, completedAt: 'today' }));
        write(journal, JSON.stringify({ ...job, stage: 'completed-uninstall', hookExitCode: 7 }));
        return { ok: false, log: '', reason: 'exit 7' };
    });
    const result = await runUninstall({ appName: 'demo', fullName: '', logs: [] });
    expect(result).toMatchObject({ ok: false, gone: true, reason: expect.stringContaining('exited with 7') });
    expect(fs.existsSync(disk(config))).toBe(false);
    expect(fs.existsSync(disk(journal))).toBe(false);
});

test.each(['demo.json', 'Demo.JSON', 'directory'])('an occupied registration slot %s cannot be mistaken for a missing registration', async kind => {
    const { canRetryPublication } = await import('@/components/side/AppStore/pkgLifecycle/manifest');
    const manifest = { version: '1.0.0', neoExtensions: { apiVersion: 1, features: {} }, scripts: { stop: 'stop' } };
    const before = JSON.stringify(manifest);
    write('/work/public/demo/package.json', before);
    expect(canRetryPublication('demo', manifest, await discoverManagedPackages())).toBe(true);
    if (kind === 'directory') fs.mkdirSync(disk(registry), { recursive: true });
    else write(registry.replace('demo.json', kind), kind === 'demo.json' ? '{"published":true}' : 'bad');
    expect(canRetryPublication('demo', manifest, await discoverManagedPackages())).toBe(false);
    const onProgress = jest.fn();
    const result = await runUpdate({ appName: 'demo', fullName: '', logs: [], retryPublication: true, tag: manifest.version, onProgress });
    expect(result.ok).toBe(false);
    // Ambiguous names and directory entries block admission before any package step.
    expect(onProgress.mock.calls).toEqual(kind === 'demo.json' ? [['read package.json']] : []);
    expect(fs.existsSync(disk(journal))).toBe(false);
    if (kind === 'directory') expect(fs.statSync(disk(registry)).isDirectory()).toBe(true);
    else expect(read(registry.replace('demo.json', kind))).toBe(kind === 'demo.json' ? '{"published":true}' : 'bad');
    expect(read('/work/public/demo/package.json')).toBe(before);
    expect(read(config)).toBe('custom');
});

test.each(['install', 'update'] as const)('a reset after an interrupted regular %s allows one explicit retry of the installed build', async action => {
    const { canRetryPublication } = await import('@/components/side/AppStore/pkgLifecycle/manifest');
    const file = '/work/public/demo/package.json';
    const manifest = { version: '2.0.0+linux', scripts: { install: 'echo install' } };
    write(file, JSON.stringify(manifest));
    const log = '/work/public/demo/logs/003.LOG';
    write(log, 'preserve');
    const job = await beginJob('demo', action);
    const shell = jest.mocked(runShell).mockReset().mockResolvedValue({ ok: false, log: '', reason: 'No reply' });
    await expect(runPkgHook({ job, appName: 'demo', fullName: '', logs: [], manifest }, 'install')).rejects.toThrow('Missing verified');
    const pending = await discovered();
    expect(canRetryPublication('demo', manifest, await discoverManagedPackages())).toBe(false);
    await recoverJob(pending, 'reset', true);
    const after = await discoverManagedPackages();
    expect(after.get('demo')).toBeFalsy();
    expect(canRetryPublication('demo', manifest, after)).toBe(true);
    expect(canRetryPublication('demo', { ...manifest, version: '2.0.0+windows' }, after)).toBe(false);
    expect(shell).toHaveBeenCalledTimes(1);
    expect(read(file)).toBe(JSON.stringify(manifest));
    const onProgress = jest.fn();
    const retry = await runUpdate({ appName: 'demo', fullName: '', logs: [], tag: manifest.version, retryPublication: true, onProgress });
    expect(retry.ok).toBe(false);
    expect(onProgress).toHaveBeenCalledWith('fetch release');
    expect(shell).toHaveBeenCalledTimes(1);
    expect(canRetryPublication('demo', manifest, await discoverManagedPackages())).toBe(true);
    const ctx: LifecycleContext = { appName: 'demo', fullName: '', logs: [] };
    const complete = await managedJob(ctx, 'update', async () => ({ ok: true, log: '' }));
    expect(complete.ok).toBe(true);
    expect(canRetryPublication('demo', manifest, await discoverManagedPackages())).toBe(false);
    expect([read(config), read(log)]).toEqual(['custom', 'preserve']);
});

test('standalone and managed archive scripts each declare fs once', async () => {
    const { EXTRACT_SCRIPT } = await import('@/components/side/AppStore/pkgLifecycle/steps/archiveExtract');
    const { SCAN_SCRIPT } = await import('@/api/repository/onpremCatalog');
    const manifest = '{"name":"fresh","version":"2.0.0"}';
    write('/work/public/003.ZIP', JSON.stringify([{ name: 'fresh/package.json', data: manifest }]));
    loseReply('archive-release');
    await runInstall({ appName: 'fresh', fullName: '', source: 'local', tag: '2.0.0', logs: [] });
    expect(read('/work/public/fresh/package.json')).toBe(manifest);
    expect(read(config)).toBe('custom');
    const managed = jest.mocked(runScript).mock.calls.find(([, params]) => params?.operation === 'archive-release')![0];
    for (const script of [SCAN_SCRIPT, EXTRACT_SCRIPT, managed]) {
        expect(() => new Function('require', '$', script)).not.toThrow();
        expect(script.match(/(?:const|let|var) fs = require\("fs"\);/g)).toHaveLength(1);
    }
});

test.each(['copied', 'different build', 'different name', 'not copied'])('reset after a lost archive reply requires a matching completed copy (%s)', async state => {
    const { canRetryPublication } = await import('@/components/side/AppStore/pkgLifecycle/manifest');
    const manifest = { name: 'demo', version: '1.0.0+linux', scripts: { install: 'setup.js' } };
    const file = '/work/public/demo/package.json';
    const shell = jest.mocked(runShell).mockClear();
    if (state === 'not copied') {
        write(file, JSON.stringify(manifest));
        const job = await beginJob('demo', 'install');
        await jobRequest(job, 'stage', 'job.stage = "merging"; saveJob(job);');
    } else {
        fs.rmSync(disk('/work/public/demo'), { recursive: true });
        write('/work/public/003.ZIP', JSON.stringify([
            { name: 'release/package.json', data: JSON.stringify(manifest) },
            { name: 'release/setup.js', data: 'echo install' },
        ]));
        loseReply('archive-release');
        const result = await runInstall({ appName: 'demo', fullName: '', logs: [], source: 'local', tag: manifest.version });
        expect(result).toMatchObject({ ok: false, needsRecovery: true });
        expect(read(file)).toBe(JSON.stringify(manifest));
        expect(read('/work/public/demo/setup.js')).toBe('echo install');
        if (state === 'different name') write(file, JSON.stringify({ ...manifest, name: 'other' }));
        if (state === 'different build') write(file, JSON.stringify({ ...manifest, version: '1.0.0+other' }));
    }
    const before = read(file);
    const pending = await discovered();
    await expect(recoverJob(pending, 'reset')).rejects.toThrow('Confirm');
    expect(canRetryPublication('demo', manifest, await discoverManagedPackages())).toBe(false);
    await recoverJob(pending, 'reset', true);
    const managed = await discoverManagedPackages();
    expect(read(file)).toBe(before);
    expect(shell).not.toHaveBeenCalled();
    expect(canRetryPublication('demo', manifest, managed)).toBe(state === 'copied');
    expect(canRetryPublication('demo', { ...manifest, version: '1.0.0+other' }, managed)).toBe(false);
});

test.each(['success', 'failed start', 'lost verification', 'lost request'])('an explicit install retry runs the declared script once and respects the start declaration (%s)', async kind => {
    const manifest = { version: '1.0.0', scripts: { install: 'install.js', ...(kind === 'failed start' && { start: 'start.js' }) } };
    const file = '/work/public/demo/package.json';
    write(file, JSON.stringify(manifest));
    const id = await beginJob('demo', 'install');
    await jobRequest(id, 'stage', 'job.stage = "running-install"; saveJob(job);');
    await recoverJob(await discovered(), 'reset', true);
    const api = apiOrigin + '/repos/owner/repo';
    serveHub(new Map<string, unknown>([
        [api + '/commits/refs%2Ftags%2Fv1.0.0', commitData],
        [api + '/git/trees/' + treeSha + '?recursive=1', { sha: treeSha, truncated: false, tree: [treeNode('package.json')] }],
    ]), new Map([[rawOrigin + '/owner/repo/' + commitSha + '/package.json', Buffer.from(JSON.stringify(manifest))]]));
    const shell = jest.mocked(runShell).mockReset().mockImplementation(async () => {
        const job = JSON.parse(read(journal));
        const hook = job.stage.slice(6);
        const exitCode = hook === 'install' ? 0 : 1;
        write(jobs + '/' + job.jobId + '/' + hook + '.json', JSON.stringify({ ...job, hook, exitCode, completedAt: 'today' }));
        write(journal, JSON.stringify({ ...job, stage: 'completed-' + hook, hookExitCode: exitCode }));
        return { ok: true, log: '' };
    });
    if (kind.startsWith('lost')) loseReply('verify-install', kind === 'lost verification');
    const result = await runUpdate({ appName: 'demo', fullName: 'owner/repo', tag: 'v1.0.0', logs: [], retryPublication: true });
    if (kind === 'success') expect(result).toMatchObject({ ok: true });
    else if (kind === 'failed start') expect(result).toMatchObject({ ok: false, reason: 'start exited with 1' });
    else {
        expect(result).toMatchObject({ ok: false, needsRecovery: true });
        await recoverJob(await discovered(), 'reset', true);
    }
    expect((await discoverManagedPackages()).retryVersions?.has('demo')).toBeFalsy();
    expect(shell).toHaveBeenCalledTimes(kind === 'failed start' ? 2 : 1);
    expect(read(file)).toBe(JSON.stringify(manifest));
    expect(read(config)).toBe('custom');
});

test.each(['wrong case', 'directory', 'different build', 'verified hook'])('a %s cannot authorize retrying a regular installation', async kind => {
    const { canRetryPublication } = await import('@/components/side/AppStore/pkgLifecycle/manifest');
    const manifest = { version: '1.0.0', scripts: { install: 'install.js' } };
    const file = '/work/public/demo/package.json';
    write(file, JSON.stringify(manifest));
    const id = await beginJob('demo', 'install');
    const extra = kind === 'wrong case' ? jobs + '/.retry/Demo.JSON' : jobs + '/.retry/demo.json/001.json';
    if (kind === 'wrong case' || kind === 'directory') write(extra, JSON.stringify({ ...id, version: manifest.version }));
    if (kind === 'verified hook' || kind === 'different build') {
        await jobRequest(id, 'stage', 'job.stage = "running-install"; job.installVersion = "1.0.0"; saveJob(job);');
        if (kind === 'verified hook') write(jobs + '/' + id.jobId + '/install.json', JSON.stringify({ ...id, hook: 'install', exitCode: 0, completedAt: 'today' }));
        else write(file, JSON.stringify({ ...manifest, version: '1.0.0+other' }));
    }
    await recoverJob(await discovered(), 'reset', true);
    const after = await discoverManagedPackages();
    expect(canRetryPublication('demo', JSON.parse(read(file)), after)).toBe(false);
    expect(after.retryVersions?.has('demo')).toBeFalsy();
    if (kind === 'wrong case' || kind === 'directory') expect(JSON.parse(read(extra))).toEqual({ ...id, version: manifest.version });
    expect(read(config)).toBe('custom');
});

test('a first install interrupted before publication keeps its installed manifest and allows an explicit retry after reset', async () => {
    const { canRetryPublication } = await import('@/components/side/AppStore/pkgLifecycle/manifest');
    const id = await beginJob('demo', 'install');
    await jobRequest(id, 'stage', 'job.stage = "merging"; saveJob(job);');
    const manifest = { version: '1.0.0', neoExtensions: { apiVersion: 1, features: {} } };
    const file = '/work/public/demo/package.json';
    write(file, JSON.stringify(manifest));
    expect(canRetryPublication('demo', manifest, await discoverManagedPackages())).toBe(false);
    await recoverJob(await discovered(), 'reset', true);
    const managed = await discoverManagedPackages();
    expect(canRetryPublication('demo', manifest, managed)).toBe(true);
    expect(canRetryPublication('demo', { version: '1.0.0' }, managed)).toBe(false);
    expect(read(file)).toBe(JSON.stringify(manifest));
    expect(read(config)).toBe('custom');
});

test('a retry whose release cannot be fetched does not stop the running service', async () => {
    const manifest = { version: '1.0.0', scripts: { stop: 'echo stop' }, neoExtensions: { apiVersion: 1, features: {} } };
    const file = '/work/public/demo/package.json';
    write(file, JSON.stringify(manifest));
    const onProgress = jest.fn();
    const result = await runUpdate({ appName: 'demo', fullName: '', logs: [], retryPublication: true, tag: manifest.version, onProgress });
    expect(result.ok).toBe(false);
    expect(onProgress).not.toHaveBeenCalledWith('run stop');
    expect(onProgress).toHaveBeenCalledWith('fetch release');
    expect(read(file)).toBe(JSON.stringify(manifest));
    expect(read(config)).toBe('custom');
});

test.each(['missing', 'malformed', 'wrong-case', 'directory', 'absent folder'])('update of a partial installation with %s manifest', async kind => {
    const file = '/work/public/demo/package.json';
    if (kind === 'malformed') write(file, '{');
    if (kind === 'wrong-case') write('/work/public/demo/Package.JSON', '{}');
    if (kind === 'directory') fs.mkdirSync(disk(file));
    if (kind === 'absent folder') fs.rmSync(disk('/work/public/demo'), { recursive: true });
    const onProgress = jest.fn();
    const result = await runUpdate({ appName: 'demo', fullName: '', tag: '1.0.0', logs: [], onProgress });
    expect(result.ok).toBe(false);
    if (kind === 'missing') expect(result).toMatchObject({ reason: 'its package.json could not be read — Missing package.json' });
    expect(onProgress).not.toHaveBeenCalledWith('fetch release');
    if (kind !== 'absent folder') expect(read(config)).toBe('custom');
    else expect(fs.existsSync(disk('/work/public/demo'))).toBe(false);
});

test('a changed installed build blocks the retry before fetching the release', async () => {
    const file = '/work/public/demo/package.json';
    const before = JSON.stringify({ version: '1.0.0+linux' });
    write(file, before);
    write(registry, registrationV1(false));
    const onProgress = jest.fn();
    const result = await runUpdate({ appName: 'demo', fullName: 'owner/repo', tag: 'v1.0.0+windows', logs: [], retryPublication: true, onProgress });
    expect(result).toMatchObject({ ok: false, reason: 'Publication state changed.' });
    expect(onProgress).not.toHaveBeenCalledWith('fetch release');
    expect(read(file)).toBe(before);
});

test.each(['success', 'changed version', 'changed build', 'stop failure'])('retry of a withdrawn Hub release with %s', async kind => {
    const file = '/work/public/demo/package.json';
    const before = JSON.stringify({ version: '1.0.0', scripts: { stop: 'echo stop' } });
    write(file, before);
    write(registry, registrationV1(false));
    const api = apiOrigin + '/repos/owner/repo';
    const raw = rawOrigin + '/owner/repo/' + commitSha + '/package.json';
    const release = JSON.stringify({ version: kind === 'changed version' ? '2.0.0' : kind === 'changed build' ? '1.0.0+other' : '1.0.0' });
    serveHub(new Map<string, unknown>([
        [api + '/commits/refs%2Ftags%2Fv1.0.0', commitData],
        [api + '/git/trees/' + treeSha + '?recursive=1', { sha: treeSha, truncated: false, tree: [treeNode('package.json')] }],
    ]), new Map([[raw, Buffer.from(release)]]));
    const stop = jest.mocked(runShell).mockReset().mockImplementation(async () => {
        const job = JSON.parse(read(journal));
        expect(read(file)).toBe(before);
        expect(read(jobs + '/' + job.jobId + '/source/package.json')).toBe(release);
        const exitCode = kind === 'stop failure' ? 1 : 0;
        write(jobs + '/' + job.jobId + '/stop.json', JSON.stringify({ ...job, hook: 'stop', exitCode, completedAt: 'today' }));
        write(journal, JSON.stringify({ ...job, stage: 'completed-stop', hookExitCode: exitCode }));
        return { ok: true, log: '' };
    });
    const result = await runUpdate({ appName: 'demo', fullName: 'owner/repo', tag: 'v1.0.0', logs: [], retryPublication: true });
    expect(result).toMatchObject({ ok: kind === 'success' });
    expect(stop).toHaveBeenCalledTimes(kind.startsWith('changed') ? 0 : 1);
    expect(httpDo.mock.calls.filter(([request]) => request.url === raw)).toHaveLength(1);
    expect(read(file)).toBe(kind === 'success' ? release : before);
    expect(read(config)).toBe('custom');
});

test('interrupted registration deletion does not delete a restored registration on recovery', async () => {
    write(registry, registrationV1(true));
    write('/work/public/demo/package.json', '{}');
    const job = await beginJob('demo', 'uninstall');
    const shell = jest.mocked(runShell).mockClear();
    const rename = jest.spyOn(jshFs, 'renameSync').mockImplementation((from, to) => {
        if (to === journal && !fs.existsSync(disk(registry))) throw Error('journal interrupted');
        fs.renameSync(disk(from), disk(to));
    });
    await expect(deleteRegistration({ appName: 'demo', job, fullName: '', logs: [] })).rejects.toThrow('journal interrupted');
    rename.mockRestore();
    expect(fs.existsSync(disk(registry))).toBe(false);
    const restored = '{"published":false,"restored":true}';
    write(registry, restored);
    await expect(recoverJob(await discovered(), 'complete-uninstall', true)).rejects.toThrow('Registration changed');
    expect(read(registry)).toBe(restored);
    expect(read(config)).toBe('custom');
    expect(shell).not.toHaveBeenCalled();
    fs.unlinkSync(disk(registry));
    await expect(recoverJob(await discovered(), 'complete-uninstall', true)).resolves.toBe('Uninstall completed.');
});

test.each(['copied', 'changed build', 'changed name'])('a lost Hub copy response allows a confirmed retry only for the same release (%s)', async state => {
    const { canRetryPublication } = await import('@/components/side/AppStore/pkgLifecycle/manifest');
    const manifest = { name: 'demo', version: '1.0.0+linux', scripts: { install: 'setup.js' } };
    const api = apiOrigin + '/repos/owner/repo';
    const raw = rawOrigin + '/owner/repo/' + commitSha + '/';
    const file = '/work/public/demo/package.json';
    const shell = jest.mocked(runShell).mockClear();
    fs.rmSync(disk('/work/public/demo'), { recursive: true });
    serveHub(new Map<string, unknown>([
        [api + '/commits/refs%2Ftags%2Fv1.0.0%2Blinux', commitData],
        [api + '/git/trees/' + treeSha + '?recursive=1', { sha: treeSha, truncated: false, tree: [treeNode('package.json'), treeNode('setup.js')] }],
    ]), new Map([[raw + 'package.json', Buffer.from(JSON.stringify(manifest))], [raw + 'setup.js', Buffer.from('install')]]));
    loseReply('hub-release');
    const result = await runInstall({ appName: 'demo', fullName: 'owner/repo', tag: 'v' + manifest.version, logs: [] });
    expect(result).toMatchObject({ ok: false, needsRecovery: true });
    expect(read(file)).toBe(JSON.stringify(manifest));
    expect(read('/work/public/demo/setup.js')).toBe('install');
    const pending = await discovered();
    await expect(recoverJob(pending, 'reset')).rejects.toThrow('Confirm');
    if (state === 'changed build') write(file, JSON.stringify({ ...manifest, version: '1.0.0+other' }));
    if (state === 'changed name') write(file, JSON.stringify({ ...manifest, name: 'other' }));
    const before = read(file);
    write(config, 'user settings');
    await recoverJob(pending, 'reset', true);
    const managed = await discoverManagedPackages();
    expect([read(file), read(config)]).toEqual([before, 'user settings']);
    expect(shell).not.toHaveBeenCalled();
    expect(canRetryPublication('demo', manifest, managed)).toBe(state === 'copied');
    expect(canRetryPublication('demo', { ...manifest, version: '1.0.0+other' }, managed)).toBe(false);
});

test('a dependency update cannot overwrite a same-name document folder without package metadata', async () => {
    const file = '/work/public/demo/index.html';
    write(file, 'private dashboard');
    write('/work/public/003.ZIP', JSON.stringify([
        { name: 'demo/package.json', data: JSON.stringify({ name: 'demo', version: '1.0.0' }) },
        { name: 'demo/index.html', data: 'replacement' },
    ]));
    loseReply('archive-release');
    const result = await runUpdate({ appName: 'demo', fullName: '', tag: '1.0.0', source: 'local', logs: [] });
    expect(read(file)).toBe('private dashboard');
    expect(result).toMatchObject({ ok: false, reason: 'its package.json could not be read — Missing package.json' });
    expect(read(config)).toBe('custom');
});

test.each(['other', undefined])('a package restored as %s after reset cannot use the previous retry', async name => {
    const { canRetryPublication } = await import('@/components/side/AppStore/pkgLifecycle/manifest');
    const file = '/work/public/demo/package.json';
    const manifest = { name: 'demo', version: '1.0.0', scripts: { install: 'install.js' } };
    write(file, JSON.stringify(manifest));
    const id = await beginJob('demo', 'install');
    await jobRequest(id, 'stage', 'job.stage = "merging"; job.copiedReleaseVersion = "1.0.0"; saveJob(job);');
    await recoverJob(await discovered(), 'reset', true);
    const managed = await discoverManagedPackages();
    expect(canRetryPublication('demo', manifest, managed)).toBe(true);
    const replaced = { ...manifest, name };
    write(file, JSON.stringify(replaced));
    const onProgress = jest.fn();
    const result = await runUpdate({ appName: 'demo', fullName: '', tag: '1.0.0', retryPublication: true, logs: [], onProgress });
    expect(canRetryPublication('demo', replaced, managed)).toBe(false);
    expect(result).toMatchObject({ ok: false, reason: 'Publication state changed.' });
    expect(onProgress).not.toHaveBeenCalledWith('fetch release');
    expect(read(file)).toBe(JSON.stringify(replaced));
    expect(read(config)).toBe('custom');
});

test('a document restored while the retry downloads is protected at merge time', async () => {
    const manifest = { name: 'demo', version: '1.0.0', scripts: { install: 'install.js' } };
    const file = '/work/public/demo/package.json';
    const page = '/work/public/demo/index.html';
    write(file, JSON.stringify(manifest));
    write('/work/public/003.ZIP', JSON.stringify([
        { name: 'demo/package.json', data: JSON.stringify(manifest) },
        { name: 'demo/index.html', data: 'new' },
    ]));
    const id = await beginJob('demo', 'install');
    await jobRequest(id, 'stage', 'job.stage = "merging"; job.copiedReleaseVersion = "1.0.0"; saveJob(job);');
    await recoverJob(await discovered(), 'reset', true);
    const files = await import('@/api/repository/fileTree');
    jest.spyOn(files, 'getFiles').mockResolvedValue({ data: { isDir: true, children: [{ name: 'demo', isDir: true }] } } as any);
    const run = jest.mocked(runScript).getMockImplementation()!;
    const restored = JSON.stringify({ ...manifest, name: 'other' });
    jest.mocked(runScript).mockImplementation(async (body, params, session) => {
        if (params?.operation === 'merge-retry') {
            write(file, restored);
            write(page, 'restored');
        }
        return run(body, params, session);
    });
    const result = await runUpdate({ appName: 'demo', fullName: '', tag: manifest.version, source: 'local', retryPublication: true, logs: [] });
    expect(read(page)).toBe('restored');
    expect(read(file)).toBe(restored);
    expect(result).toMatchObject({ ok: false, reason: expect.stringContaining('Publication state changed') });
});

test.each(['missing', 'withdrawn', 'republished', 'before stop', 'removed install'])('a changed retry must not stop or overwrite the package (%s)', async kind => {
    const file = '/work/public/demo/package.json';
    const page = '/work/public/demo/index.html';
    const regular = kind === 'removed install';
    const stop = regular || kind === 'before stop';
    const manifest = {
        name: 'demo', version: '1.0.0',
        scripts: { install: 'install.js', ...(stop && { stop: 'stop.js' }) },
        ...(!regular && { neoExtensions: { apiVersion: 1, features: {} } }),
    };
    write(file, JSON.stringify(manifest));
    write(page, 'original');
    if (kind === 'withdrawn') write(registry, registrationV1(false));
    if (regular) {
        const job = await beginJob('demo', 'install');
        await jobRequest(job, 'stage', 'job.stage = "merging"; job.copiedReleaseVersion = "1.0.0"; saveJob(job);');
        await recoverJob(await discovered(), 'reset', true);
    }
    // The staged release must pass the initial type check to exercise a later race.
    write('/work/public/003.tar', JSON.stringify([
        { name: 'demo/package.json', data: JSON.stringify(regular ? { name: 'demo', version: manifest.version } : manifest) },
        { name: 'demo/index.html', data: 'replacement' },
    ]));
    const files = await import('@/api/repository/fileTree');
    jest.spyOn(files, 'getFiles').mockResolvedValue({ data: { isDir: true, children: [{ name: 'demo', isDir: true }] } } as any);
    const shell = jest.mocked(runShell).mockReset().mockResolvedValue({ ok: false, log: '', reason: 'unexpected stop' });
    const run = jest.mocked(runScript).getMockImplementation()!;
    jest.mocked(runScript).mockImplementation(async (body, params, session) => {
        if (kind === 'before stop' && params?.operation === 'archive-release') {
            const staged = await run(body, params, session);
            fs.unlinkSync(disk(file));
            write(page, 'restored');
            return staged;
        }
        if (!stop && params?.operation === 'merge-retry') {
            if (kind === 'republished') write(registry, '{"published":true}');
            else fs.unlinkSync(disk(file));
            write(page, 'restored');
        }
        return run(body, params, session);
    });
    const result = await runUpdate({ appName: 'demo', fullName: '', tag: manifest.version, source: 'local', retryPublication: true, logs: [] });
    expect(shell).not.toHaveBeenCalled();
    expect(read(page)).toBe(regular ? 'original' : 'restored');
    expect(result.ok).toBe(false);
    if (regular || kind === 'republished') expect(read(file)).toBe(JSON.stringify(manifest));
    else expect(fs.existsSync(disk(file))).toBe(false);
    if (kind === 'republished') expect(read(registry)).toBe('{"published":true}');
    if (regular) expect((await discoverManagedPackages()).retryVersions?.get('demo')?.version).toBe(manifest.version);
    expect(read(config)).toBe('custom');
});

test.each(['appeared', 'replaced', 'asset changed'])('a regular install preserves extension files that %s while downloading', async change => {
    const slot = '/work/public/.neo-extensions/fresh.json';
    const asset = '/work/public/.neo-extensions-assets/fresh/old.mjs';
    const original = '{"published":false}';
    if (change !== 'appeared') {
        write(slot, original);
        write(asset, 'old');
    }
    const restored = change === 'asset changed' ? original : '{"published":false,"restored":true}';
    write('/work/public/003.ZIP', JSON.stringify([{ name: 'fresh/package.json', data: '{"name":"fresh","version":"2.0.0"}' }]));
    const files = await import('@/api/repository/fileTree');
    jest.spyOn(files, 'getFiles').mockResolvedValue({ data: { isDir: true, children: [{ name: 'fresh', isDir: true }] } } as any);
    const run = jest.mocked(runScript).getMockImplementation()!;
    jest.mocked(runScript).mockImplementation(async (body, params, session) => {
        const result = await run(body, params, session);
        if (params?.operation === 'archive-release') {
            write(slot, restored);
            write(asset, 'restored');
        }
        return result;
    });
    const result = await runInstall({ appName: 'fresh', fullName: '', source: 'local', tag: '2.0.0', logs: [] });
    expect(read(slot)).toBe(restored);
    expect(read(asset)).toBe('restored');
    expect(read(config)).toBe('custom');
    expect(result).toMatchObject({ ok: false, reason: expect.stringContaining('changed') });
});

test.each([
    ['new schema', JSON.stringify({ apiVersion: 2, published: false, assets: {}, comment: 'keep' })],
    ['missing fields', '{"published":false,"assets":{}}'],
    ['foreign asset', registrationV1(false, { './note.js': '/public/.neo-extensions-assets/other/note.' + hash('old') + '.mjs' })],
    ['wrong stem', registrationV1(false, { './note.js': '/public/.neo-extensions-assets/demo/other.' + hash('old') + '.mjs' })],
])('an unowned registration cannot authorize a retry (%s)', async (_, record) => {
    const { canRetryPublication } = await import('@/components/side/AppStore/pkgLifecycle/manifest');
    const installed = { name: 'demo', version: '1.0.0', neoExtensions: { apiVersion: 1, features: {} } };
    const file = '/work/public/demo/package.json';
    const page = '/work/public/demo/index.html';
    write(file, JSON.stringify(installed));
    write(page, 'original');
    write(registry, record);
    write('/work/public/003.tar', JSON.stringify([
        { name: 'demo/package.json', data: JSON.stringify(installed) },
        { name: 'demo/index.html', data: 'replacement' },
    ]));
    const files = await import('@/api/repository/fileTree');
    jest.spyOn(files, 'getFiles').mockResolvedValue({ data: { isDir: true, children: [{ name: 'demo', isDir: true }] } } as any);
    const eligible = canRetryPublication('demo', installed, await discoverManagedPackages());
    // Even a retry planned before the file changed must stop before merge.
    const result = await runUpdate({ appName: 'demo', fullName: '', tag: '1.0.0', source: 'local', retryPublication: true, logs: [] });
    expect({ eligible, ok: result.ok, page: read(page), record: read(registry) }).toEqual({ eligible: false, ok: false, page: 'original', record });
    expect(read(file)).toBe(JSON.stringify(installed));
    expect(read(config)).toBe('custom');
});

test('publish checks ownership again if the registration changed since staging', async () => {
    const job = await beginJob('demo', 'update');
    write(jobs + '/' + job.jobId + '/declaration.json', '{"features":{}}');
    const record = JSON.stringify({ apiVersion: 2, published: false, assets: {}, comment: 'keep' });
    write(registry, record);
    await expect(publishAssets({ job, appName: 'demo', fullName: '', logs: [] }, [])).rejects.toThrow();
    expect(read(registry)).toBe(record);
    expect(read(config)).toBe('custom');
});

test.each(['different app', 'plain ZIP', 'different app with extension', 'unchanged'])('a publication retry checks the installed and downloaded packages (%s)', async kind => {
    const { canRetryPublication } = await import('@/components/side/AppStore/pkgLifecycle/manifest');
    const other = kind.startsWith('different app');
    const extension = { neoExtensions: { apiVersion: 1, features: {} } };
    const installed = { name: other ? 'other' : 'demo', version: '1.0.0', ...(kind === 'different app' ? {} : extension) };
    const release = { name: 'demo', version: '1.0.0', ...(kind === 'plain ZIP' ? {} : extension) };
    const file = '/work/public/demo/package.json';
    const page = '/work/public/demo/index.html';
    const asset = '/work/public/.neo-extensions-assets/demo/old.mjs';
    write(file, JSON.stringify(installed));
    write(page, 'original');
    write(asset, 'original asset');
    write(registry, registrationV1(false));
    write(kind === 'plain ZIP' ? '/work/public/003.ZIP' : '/work/public/003.tar', JSON.stringify([
        { name: 'demo/package.json', data: JSON.stringify(release) },
        { name: 'demo/index.html', data: 'replacement' },
    ]));
    const files = await import('@/api/repository/fileTree');
    jest.spyOn(files, 'getFiles').mockResolvedValue({ data: { isDir: true, children: [{ name: 'demo', isDir: true }] } } as any);
    const eligible = canRetryPublication('demo', installed, await discoverManagedPackages());
    const result = await runUpdate({ appName: 'demo', fullName: '', tag: '1.0.0', source: 'local', retryPublication: true, logs: [] });
    if (kind === 'unchanged') {
        expect(result).toMatchObject({ ok: true });
        expect(read(page)).toBe('replacement');
        expect(JSON.parse(read(registry)).published).toBe(true);
    } else {
        expect(read(page)).toBe('original');
        expect(read(file)).toBe(JSON.stringify(installed));
        expect(read(asset)).toBe('original asset');
        expect(JSON.parse(read(registry)).published).toBe(false);
        expect(result.ok).toBe(false);
    }
    expect(eligible).toBe(!other);
    expect(read(config)).toBe('custom');
});

test.each(['restored', 'added folder', 'before delete'])('a marked asset directory with changed contents survives cleanup (%s)', async kind => {
    const dir = '/work/public/.neo-extensions-assets/demo';
    write(registry, registrationV1(false));
    write(dir + '/001.mjs', 'original');
    write(dir + '/003.MJS', 'keep');
    write(dir + '/003.txt', 'also keep');
    const job = await beginJob('demo', 'install');
    const ctx = { appName: 'demo', fullName: '', logs: [], job };
    await deleteRegistration(ctx);
    if (kind === 'added folder') write(dir + '/002.mjs/keep', 'folder');
    else write(dir + '/001.mjs', 'restored');
    const pending = await discovered();
    if (kind === 'before delete') await expect(deleteAssets(ctx)).rejects.toThrow(/assets changed/i);
    await expect(recoverJob(pending, 'recheck')).rejects.toThrow(/assets changed/i);
    await recoverJob(pending, 'reset', true);
    expect(read(dir + '/001.mjs')).toBe(kind === 'added folder' ? 'original' : 'restored');
    if (kind === 'added folder') expect(read(dir + '/002.mjs/keep')).toBe('folder');
    expect(read(dir + '/003.MJS')).toBe('keep');
    expect(read(dir + '/003.txt')).toBe('also keep');
    expect(read(config)).toBe('custom');
});

describe('package and extension ownership', () => {
    const file = '/work/public/demo/package.json';
    const asset = '/work/public/.neo-extensions-assets/demo/original.mjs';
    const active = registrationV1(true);
    function hooks(failStop = false) {
        const calls: string[] = [];
        jest.mocked(runShell).mockReset().mockImplementation(async () => {
            const job = JSON.parse(read(journal));
            const hook = job.stage.slice('ready-'.length);
            calls.push(hook);
            const exitCode = failStop && hook === 'stop' ? 1 : 0;
            write(jobs + '/' + job.jobId + '/' + hook + '.json', JSON.stringify({ ...job, hook, exitCode, completedAt: 'today' }));
            write(journal, JSON.stringify({ ...job, stage: 'completed-' + hook, hookExitCode: exitCode }));
            return { ok: true, log: '' };
        });
        return calls;
    }
    beforeEach(async () => {
        const files = await import('@/api/repository/fileTree');
        jest.spyOn(files, 'getFiles').mockResolvedValue({ data: { isDir: true, children: [{ name: 'demo', isDir: true }] } } as any);
    });
    const ctx = () => ({ appName: 'demo', source: 'local' as const, fullName: '', tag: '2.0.0', logs: [] });
    const archive = (manifest: object) => {
        write('/work/public/003.ZIP', JSON.stringify([{ name: 'demo/package.json', data: JSON.stringify(manifest) }]));
    };

    const otherModule = '/public/.neo-extensions-assets/other/note.' + hash('keep') + '.mjs';
    test.each([
        ['broken JSON', '{unfinished'],
        ['unrelated file', '{"value":7}'],
        ['incomplete record', '{"published":false}'],
        ['partial publication', JSON.stringify({ published: true, assets: { './note.js': otherModule.replace('/other/', '/demo/') } })],
        ['unknown version', JSON.stringify({ ...JSON.parse(active), apiVersion: 2 })],
        ['foreign asset', JSON.stringify({ ...JSON.parse(active), assets: { './note.js': otherModule } })],
        ['foreign previous asset', JSON.stringify({ ...JSON.parse(active), previousAssets: [otherModule] })],
        ['mismatched path', JSON.stringify({ ...JSON.parse(active), assets: { './not-note.js': otherModule.replace('/other/', '/demo/') } })],
    ])('an ordinary install preserves an unverified registration and its directory (%s)', async (_kind, record) => {
        fs.rmSync(disk('/work/public/demo'), { recursive: true });
        const dir = '/work/public/.neo-extensions-assets/demo/';
        const originals = new Map([[registry, record], [dir + '001.mjs', 'one'], [dir + '003.MJS', 'three'],
            [dir + '003.txt', 'text'], [dir + '004.mjs/keep', 'folder'], ['/work/public/.neo-extensions/other.json', active]]);
        for (const [path, data] of originals) write(path, data);
        archive({ name: 'demo', version: '2.0.0' });
        expect(await runInstall(ctx())).toMatchObject({ ok: true });
        expect(JSON.parse(read(file))).toMatchObject({ name: 'demo', version: '2.0.0' });
        for (const [path, data] of originals) expect(read(path)).toBe(data);
        expect(fs.readdirSync(disk(dir)).sort()).toEqual(['001.mjs', '003.MJS', '003.txt', '004.mjs']);
    });

    test('an ordinary update does not withdraw or remove an unrelated record', async () => {
        const bytes = '{"value":7}';
        write(registry, bytes);
        write(asset, 'keep');
        write(file, JSON.stringify({ name: 'demo', version: '1.0.0' }));
        archive({ name: 'demo', version: '2.0.0' });
        expect(await runUpdate(ctx())).toMatchObject({ ok: true });
        expect(read(registry)).toBe(bytes);
        expect(read(asset)).toBe('keep');
        expect(read(config)).toBe('custom');
    });

    test('a different package in the installation directory is not uninstalled', async () => {
        const other = JSON.stringify({ name: 'other', version: '1.0.0' });
        write(file, other);
        write(registry, active);
        write(asset, 'old');
        const result = await runUninstall(ctx());
        expect(result.ok).toBe(false);
        expect([read(file), read(registry), read(asset), read(config)]).toEqual([other, active, 'old', 'custom']);
    });

    test.each(['delete-registration', 'delete-package'])('a package replaced before %s is left alone', async operation => {
        write(file, JSON.stringify({ name: 'demo', version: '1.0.0' }));
        const asset = '/work/public/.neo-extensions-assets/demo/original.' + hash('old') + '.mjs';
        const active = registrationV1(true, { './original.js': asset.slice(5) });
        write(registry, active);
        write(asset, 'old');
        const other = JSON.stringify({ name: 'other', version: '2.0.0' });
        const run = jest.mocked(runScript).getMockImplementation()!;
        jest.mocked(runScript).mockImplementation(async (body, params, session) => {
            if (params?.operation === operation) write(file, other);
            return run(body, params, session);
        });
        const result = await runUninstall(ctx());
        expect(result.ok).toBe(false);
        expect([read(file), read(asset), read(config)]).toEqual([other, 'old', 'custom']);
        if (operation === 'delete-registration') expect(read(registry)).toBe(active);
    });

    test.each(['declared', 'registered'])('a failed stop keeps the %s extension intact even with no live service', async kind => {
        const before = JSON.stringify({ name: 'demo', version: '1.0.0', scripts: { stop: 'stop.js' },
            ...(kind === 'declared' && { neoExtensions: { apiVersion: 1, features: {} } }) });
        write(file, before);
        if (kind === 'registered') write(registry, active);
        archive({ name: 'demo', version: '2.0.0' });
        const calls = hooks(true);
        const result = await runUpdate(ctx());
        expect(result).toMatchObject({ ok: false, reason: 'stop exited with 1' });
        expect(calls).toEqual(['stop']);
        expect(read(file)).toBe(before);
        if (kind === 'registered') expect(read(registry)).toBe(active);
        expect(read(config)).toBe('custom');
    });

    test('managed failure details keep the selected version check before archive extraction', async () => {
        const result = await runInstall({ ...ctx(), tag: '' });
        expect(result).toMatchObject({ ok: false, reason: 'no version selected for demo', issue: { kind: 'no-version', name: 'demo' } });
        expect(read(config)).toBe('custom');
    });

    test('managed failure details keep the archive probe failure and the copied files', async () => {
        const next = { name: 'demo', version: '2.0.0' };
        fs.rmSync(disk('/work/public/demo'), { recursive: true });
        archive(next);
        jest.spyOn(await import('@/components/side/AppStore/pkgLifecycle/fsProbe'), 'waitForPkgInstalled').mockResolvedValue(false);
        const result = await runInstall(ctx());
        expect(result).toMatchObject({ ok: false, issue: { kind: 'archive-missing', path: '/public/demo' } });
        expect(JSON.parse(read(file))).toEqual(next);
    });

    test.each(['stop', 'install', 'start'] as const)('managed failure details follow the update through %s', async script => {
        const before = { name: 'demo', version: '1.0.0', scripts: script === 'install' ? {} : { stop: 'stop.js' } };
        const next = { name: 'demo', version: '2.0.0', scripts: { [script]: script + '.js' } };
        write(file, JSON.stringify(before));
        archive(next);
        const calls: string[] = [];
        mockPkgRunner('demo', (...args) => {
            calls.push(args[4]);
            return args[4] === script ? 7 : 0;
        });
        const result = await runUpdate(ctx());
        expect(result).toMatchObject({ ok: false, reason: script + ' exited with 7', issue: { kind: 'command-failed', script,
            detail: { reason: 'exit code 7', issue: { kind: 'exit-code', exit: '7' } } } });
        expect(calls).toEqual(script === 'start' ? ['stop', 'start'] : [script]);
        expect(JSON.parse(read(file))).toEqual(script === 'stop' ? before : next);
        expect(read(config)).toBe('custom');
    });

    test('managed failure details leave stop exit 1 available to the idle update check', async () => {
        write(file, JSON.stringify({ name: 'demo', version: '1.0.0', scripts: { stop: 'stop.js' } }));
        archive({ name: 'demo', version: '2.0.0' });
        const exec = mockHookResponse('already stopped', 1);
        const health = jest.mocked(checkPkgHealth).mockClear().mockResolvedValue({ reachable: true, running: false, status: 'stopped' });
        const result = await runUpdate(ctx());
        expect(result).toMatchObject({ ok: true });
        expect(result).not.toHaveProperty('issue');
        expect(exec).toHaveBeenCalledTimes(1);
        expect(health).toHaveBeenCalledWith('demo');
        expect(JSON.parse(read(file)).version).toBe('2.0.0');
        expect(read(config)).toBe('custom');
    });

    test('managed failure details preserve the install diagnostic after copying the release', async () => {
        fs.rmSync(disk('/work/public/demo'), { recursive: true });
        const next = { name: 'demo', version: '2.0.0', scripts: { install: 'install.js' } };
        archive(next);
        const exec = mockHookResponse('preparing\nE_SETUP');
        const result = await runInstall(ctx());
        expect(result).toMatchObject({ ok: false, reason: 'install exited with 7',
            issue: { kind: 'command-failed', script: 'install', detail: { reason: 'E_SETUP' } } });
        expect(exec).toHaveBeenCalledWith('/sbin/pkg.js', 'run', '-C', '/work/public/demo', 'install');
        expect(JSON.parse(read(file))).toEqual(next);
    });

    test('a broken stop does not strand a regular idle package or poison its successful completion', async () => {
        write(file, JSON.stringify({ name: 'demo', version: '1.0.0', scripts: { stop: 'stop.js' } }));
        archive({ name: 'demo', version: '2.0.0' });
        const calls = hooks(true);
        expect(await runUpdate(ctx())).toMatchObject({ ok: true });
        expect(calls).toEqual(['stop']);
        expect(JSON.parse(read(file)).version).toBe('2.0.0');
        expect(fs.existsSync(disk(journal))).toBe(false);
    });

    test.each(['other exit', 'conflicting journal'])('an ordinary update stops at %s despite zero running services', async kind => {
        const before = JSON.stringify({ name: 'demo', version: '1.0.0', scripts: { stop: 'stop.js' } });
        write(file, before);
        archive({ name: 'demo', version: '2.0.0' });
        jest.mocked(checkPkgHealth).mockResolvedValue({ reachable: true, running: false, status: 'stopped' });
        jest.mocked(runShell).mockReset().mockImplementation(async () => {
            const job = JSON.parse(read(journal));
            write(jobs + '/' + job.jobId + '/stop.json', JSON.stringify({
                ...job, hook: 'stop', exitCode: kind === 'other exit' ? 7 : 1, completedAt: 'today',
            }));
            write(journal, JSON.stringify({ ...job, stage: 'completed-stop', hookExitCode: 7, outcome: 'failed' }));
            return { ok: true, log: '' };
        });
        expect(await runUpdate(ctx())).toMatchObject({ ok: false });
        expect([read(file), read(config)]).toEqual([before, 'custom']);
    });

    function runRetryHooks() {
        const calls: string[] = [];
        mockPkgRunner('demo', (...args) => {
            const hook = args[4];
            calls.push(hook);
            return hook === 'stop' ? 1 : 0;
        });
        return calls;
    }

    test.each(['active', 'no reply', 'missing receipt', 'other exit', 'empty health', 'broken summary', 'idle'])(
        'a confirmed ZIP retry handles %s before a verified idle stop', async kind => {
            const manifest = { name: 'demo', version: '2.0.0+linux', scripts: { install: 'setup.js', stop: 'stop.js' } };
            const request = () => ({ ...ctx(), tag: manifest.version });
            fs.rmSync(disk('/work/public/demo'), { recursive: true });
            archive(manifest);
            const calls = runRetryHooks();
            const run = jest.mocked(runScript).getMockImplementation()!;
            loseReply('archive-release');
            expect(await runInstall(request())).toMatchObject({ ok: false, needsRecovery: true });
            expect(read(file)).toBe(JSON.stringify(manifest));
            expect(calls).toEqual([]);
            write(config, 'custom');
            const log = '/work/public/demo/logs/003.LOG';
            write(log, 'keep');
            await recoverJob(await discovered(), 'reset', true);
            // The lost response applies only to the first copy.
            jest.mocked(runScript).mockImplementation(run);
            const retry = () => runUpdate({ ...request(), retryPublication: true });
            const health = jest.mocked(checkPkgHealth);
            const idle = { reachable: true, running: false, serviceSummary: { total: 3, running: 0, scope: 'demo', errors: [] } };
            health.mockResolvedValue(idle);
            if (kind !== 'idle') {
                if (kind === 'active') health.mockResolvedValue({ ...idle, serviceSummary: { ...idle.serviceSummary, running: 1 } });
                if (kind === 'no reply') health.mockResolvedValue({ reachable: false, running: false });
                if (kind === 'empty health' || kind === 'broken summary') {
                    const originalFetch = global.fetch;
                    const data = kind === 'empty health' ? {} : { healthy: false, service_summary: { total: 3, running: '?' } };
                    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, data }) });
                    try {
                        const actual = jest.requireActual('@/components/side/AppStore/pkgLifecycle/steps/pkgHealth');
                        health.mockResolvedValue(await actual.checkPkgHealth('demo'));
                    } finally { global.fetch = originalFetch; }
                }
                if (kind === 'missing receipt') jest.mocked(runShell).mockResolvedValueOnce({ ok: false, log: '', reason: 'no reply' });
                if (kind === 'other exit') jest.mocked(runShell).mockImplementationOnce(async () => {
                    const job = JSON.parse(read(journal));
                    write(jobs + '/' + job.jobId + '/stop.json', JSON.stringify({ ...job, hook: 'stop', exitCode: 7, completedAt: 'today' }));
                    write(journal, JSON.stringify({ ...job, stage: 'completed-stop', hookExitCode: 7, outcome: 'failed' }));
                    return { ok: true, log: '' };
                });
                expect(await retry()).toMatchObject({ ok: false });
                expect(calls).not.toContain('install');
                if (kind === 'missing receipt') await recoverJob(await discovered(), 'reset', true);
                expect((await discoverManagedPackages()).retryVersions?.get('demo')?.version).toBe(manifest.version);
                expect([read(file), read(config), read(log)]).toEqual([JSON.stringify(manifest), 'custom', 'keep']);
                calls.length = 0;
                health.mockResolvedValue(idle);
            }
            expect(await retry()).toMatchObject({ ok: true, log: expect.stringContaining('nothing is running') });
            expect(calls).toEqual(['stop', 'install']);
            expect((await discoverManagedPackages()).retryVersions?.has('demo')).toBeFalsy();
            expect([read(file), read(config), read(log)]).toEqual([JSON.stringify(manifest), 'custom', 'keep']);
        },
    );

    test.each(['hub', 'local'] as const)('a managed %s conflict is detected before stop or withdrawal', async source => {
        const before = JSON.stringify({ name: 'demo', version: '1.0.0', scripts: { stop: 'stop.js', start: 'start.js' } });
        const target = '/work/public/demo/conf/options.json';
        write(file, before);
        write(registry, active);
        write(asset, 'old');
        write(target + '/inside', 'keep');
        write('/work/public/demo/app.js', 'old');
        const release = JSON.stringify({ name: 'demo', version: '2.0.0' });
        const files = new Map([['app.js', 'new'], ['conf/options.json', 'default'], ['package.json', release]]);
        if (source === 'local') write('/work/public/003.ZIP', JSON.stringify([...files].map(([name, data]) => ({ name: 'demo/' + name, data }))));
        else serveUpdate(files);
        jest.mocked(checkPkgHealth).mockResolvedValue({ reachable: true, running: true });
        const calls = hooks();
        const result = await runUpdate({ ...ctx(), source, fullName: 'owner/repo' });
        expect(result).toMatchObject({ ok: false, reason: expect.stringContaining('Expected file: ' + target) });
        expect(calls).toEqual([]);
        expect([read(file), read(config), read(asset), read(registry), read(target + '/inside'), read('/work/public/demo/app.js')])
            .toEqual([before, 'custom', 'old', active, 'keep', 'old']);
    });

    function serveUpdate(files: Map<string, string>) {
        const api = apiOrigin + '/repos/owner/repo';
        const tree = [treeDir('conf'), treeDir('logs'), ...[...files.keys()].map(path => treeNode(path))];
        serveHub(new Map<string, unknown>([
            [api + '/commits/refs%2Ftags%2F2.0.0', commitData],
            [api + '/git/trees/' + treeSha + '?recursive=1', { sha: treeSha, truncated: false, tree }],
        ]), new Map([...files].map(([path, data]) => [rawOrigin + '/owner/repo/' + commitSha + '/' + path, Buffer.from(data)])));
    }

    test.each(['success', 'late conflict', 'lost reply', 'partial copy'])('a managed Hub update stages once and checks again at merge (%s)', async kind => {
        const before = JSON.stringify({ name: 'demo', version: '1.0.0', scripts: { stop: 'stop.js', start: 'start.js' } });
        const next = JSON.stringify({ name: 'demo', version: '2.0.0', scripts: { start: 'start.js' } });
        const dest = '/work/public/demo/';
        const files = new Map([['app.js', 'new'], ['conf/options.json', 'default'], ['logs/003.LOG', 'default'], ['package.json', next]]);
        serveUpdate(files);
        write(file, before);
        write(dest + 'app.js', 'old');
        write(dest + 'logs/003.LOG', 'custom log');
        if (kind !== 'late conflict') write(dest + 'conf/options.json', 'custom settings');
        const calls: string[] = [];
        let stagedAtStop: string | undefined;
        mockPkgRunner('demo', (...args) => {
            calls.push(args[4]);
            if (args[4] === 'stop') {
                const job = JSON.parse(read(journal));
                const staged = jobs + '/' + job.jobId + '/source/package.json';
                if (fs.existsSync(disk(staged))) stagedAtStop = read(staged);
                if (kind === 'late conflict') write(dest + 'conf/options.json/inside', 'user data');
            }
            return 0;
        });
        if (kind === 'lost reply') loseReply('merge-release');
        if (kind === 'partial copy') {
            const writeFile = jshFs.writeFileSync;
            jest.spyOn(jshFs, 'writeFileSync').mockImplementation((path, data) => {
                if (path === file) throw Error('copy failed');
                writeFile(path, data);
            });
        }
        const result = await runUpdate({ ...ctx(), source: 'hub', fullName: 'owner/repo' });
        expect(result).toMatchObject({ ok: kind === 'success' });
        expect(httpDo).toHaveBeenCalledTimes(2 + files.size);
        expect(stagedAtStop).toBe(next);
        expect(calls).toEqual(kind === 'success' ? ['stop', 'start'] : ['stop']);
        expect(read(dest + 'app.js')).toBe(kind === 'late conflict' ? 'old' : 'new');
        expect(read(file)).toBe(['success', 'lost reply'].includes(kind) ? next : before);
        if (kind === 'lost reply') expect(result).toMatchObject({ needsRecovery: true });
        if (kind === 'late conflict') expect(read(dest + 'conf/options.json/inside')).toBe('user data');
        else expect(read(dest + 'conf/options.json')).toBe('custom settings');
        expect([read(config), read(dest + 'logs/003.LOG')]).toEqual(['custom', 'custom log']);
    });

    test.each(['missing ZIP', 'missing Hub release', 'lost reply', 'partial copy'])('a missing release never stops a running service and an uncertain copy never restarts it: %s', async kind => {
        const before = JSON.stringify({ name: 'demo', version: '1.0.0', scripts: { stop: 'stop.js', start: 'start.js' } });
        write(file, before);
        jest.mocked(checkPkgHealth).mockResolvedValue({ reachable: true, running: true });
        const calls = hooks();
        if (kind === 'missing Hub release') serveHub(new Map(), new Map());
        if (kind === 'lost reply' || kind === 'partial copy') {
            archive({ name: 'demo', version: '2.0.0' });
            if (kind === 'lost reply') loseReply('archive-release');
            else {
                const writeFile = jshFs.writeFileSync;
                jest.spyOn(jshFs, 'writeFileSync').mockImplementation((path, bytes) => {
                    if (path === file) throw Error('copy failed');
                    writeFile(path, bytes);
                });
            }
        }
        const result = await runUpdate(kind === 'missing Hub release' ? { ...ctx(), source: 'hub', fullName: 'owner/repo' } : ctx());
        expect(result.ok).toBe(false);
        expect(calls).toEqual(kind === 'partial copy' ? ['stop'] : []);
        if (kind.startsWith('missing')) expect(read(file)).toBe(before);
        if (kind === 'lost reply') expect(result).toMatchObject({ needsRecovery: true });
        expect(read(config)).toBe('custom');
    });

    test.each(['empty', 'with files', 'registered'])('retiring a declaration only cleans resources of a removed registration (%s)', async kind => {
        const directory = '/work/public/.neo-extensions-assets/demo';
        write(file, JSON.stringify({ name: 'demo', version: '1.0.0', neoExtensions: { apiVersion: 1, features: {} } }));
        if (kind === 'registered') write(registry, active);
        fs.mkdirSync(disk(directory), { recursive: true });
        const files = ['001.mjs', '003.MJS', '003.txt', '004.mjs/keep'];
        if (kind !== 'empty') for (const name of files) write(directory + '/' + name, 'original ' + name);
        archive({ name: 'demo', version: '2.0.0' });
        const result = await runUpdate(ctx());
        expect(result).toMatchObject({ ok: true });
        expect(JSON.parse(read(file)).version).toBe('2.0.0');
        expect(read(config)).toBe('custom');
        expect(fs.existsSync(disk(journal))).toBe(false);
        expect(fs.existsSync(disk(registry))).toBe(false);
        expect(fs.existsSync(disk(directory))).toBe(kind !== 'registered');
        if (kind === 'with files') for (const name of files) expect(read(directory + '/' + name)).toBe('original ' + name);
        if (kind === 'empty') expect(fs.readdirSync(disk(directory))).toEqual([]);
    });

    test.each(['appeared', 'changed registration', 'changed assets'])('a regular update cannot delete a restored tree: %s', async kind => {
        const withdrawn = JSON.stringify({ published: false });
        if (kind !== 'appeared') { write(registry, withdrawn); write(asset, 'old'); }
        const job = await beginJob('demo', 'update');
        const restored = kind === 'changed assets' ? withdrawn : active;
        write(registry, restored);
        write(asset, 'restored');
        const owned = { ...ctx(), job };
        await expect(deleteRegistration(owned)).rejects.toThrow(/changed/i);
        expect([read(registry), read(asset), read(config)]).toEqual([restored, 'restored', 'custom']);
    });
});

test.each(['unpublish', 'delete-registration'] as const)('a lost %s reply still suspends the named installation', async operation => {
    write(registry, registrationV1(true));
    write('/work/public/.neo-extensions/neighbor.json', registrationV1(true));
    const job = await beginJob('demo', operation === 'unpublish' ? 'update' : 'uninstall');
    const context = { job, appName: 'demo', fullName: '', logs: [] };
    loseReply(operation);
    const listener = jest.fn();
    const stop = listenForRegistryChanges(listener);
    try {
        await expect(operation === 'unpublish' ? unpublish(context) : deleteRegistration(context)).rejects.toThrow('reply lost');
        if (operation === 'unpublish') expect(JSON.parse(read(registry)).published).toBe(false);
        else expect(fs.existsSync(disk(registry))).toBe(false);
        expect(read('/work/public/.neo-extensions/neighbor.json')).toBe(registrationV1(true));
        expect(read(config)).toBe('custom');
        expect(listener.mock.calls).toEqual([[{ kind: operation === 'unpublish' ? operation : 'delete', installName: 'demo' }]]);
    } finally { stop(); }
});

test.each(['003.MJS', '004.mjs/keep', '003.txt', 'modified', 'previously absent'])('uninstall preserves an asset tree changed after withdrawal (%s)', async kind => {
    const base = '/work/public/.neo-extensions-assets/demo/';
    const file = base + 'note.' + hash('old') + '.mjs';
    if (kind !== 'previously absent') {
        write(file, 'old');
        write(registry, registrationV1(true, { './note.js': file.slice(5) }));
    }
    write('/work/public/demo/package.json', JSON.stringify({ scripts: { uninstall: 'remove.js' } }));
    const added = kind === 'modified' ? file : base + kind;
    mockPkgRunner('demo', () => { write(added, 'preserve'); return 0; });
    expect(await runUninstall({ appName: 'demo', fullName: '', logs: [] })).toMatchObject({ ok: false, needsRecovery: true });
    expect(read(added)).toBe('preserve');
    await expect(recoverJob(await discovered(), 'complete-uninstall', true)).rejects.toThrow(/changed|remaining/);
    expect(read(added)).toBe('preserve');
    if (kind !== 'modified' && kind !== 'previously absent') expect(read(file)).toBe('old');
});

test.each(['occupied', 'registration appeared'])('publish refuses an unowned target (%s)', async kind => {
    const target = '/work/public/.neo-extensions-assets/demo/note.' + hash('module') + '.mjs';
    if (kind === 'occupied') write(target, 'custom');
    const job = await beginJob('demo', 'update');
    if (kind === 'registration appeared') write(registry, registrationV1(true));
    write(jobs + '/' + job.jobId + '/source/note.js', 'module');
    write(jobs + '/' + job.jobId + '/declaration.json', '{"features":{}}');
    await jobRequest(job, 'stage', 'job.sourceRoot = jobDir + "/source"; saveJob(job);');
    await expect(publishAssets({ job, appName: 'demo', fullName: '', logs: [] }, kind === 'occupied' ? ['./note.js'] : [])).rejects.toThrow();
    if (kind === 'occupied') expect(read(target)).toBe('custom');
    else expect(read(registry)).toBe(registrationV1(true));
});

describe('registry changes during journal sync', () => {
    const foreign = '{"foreign":true}';

    test.each(['empty', 'module', 'registered module'])('publish preserves a new registry (%s)', async kind => {
        if (kind === 'registered module') write(registry, registrationV1(false));
        const job = await beginJob('demo', 'update');
        const dir = jobs + '/' + job.jobId;
        write(dir + '/declaration.json', '{"features":{}}');
        write(dir + '/source/note.js', 'module');
        await jobRequest(job, 'stage', 'job.sourceRoot = jobDir + "/source"; saveJob(job);');
        afterJournalSync('publishing', () => write(registry, foreign));
        await expect(publishAssets({ job, appName: 'demo', fullName: '', logs: [] }, kind === 'empty' ? [] : ['./note.js'])).rejects.toThrow(/registration/i);
        expect(read(registry)).toBe(foreign);
        expect(fs.existsSync(disk('/work/public/.neo-extensions-assets/demo/note.' + hash('module') + '.mjs'))).toBe(false);
        expect(read(config)).toBe('custom');
    });

    test.each([false, true])('uninstall preserves a new registry (initial registration %s)', async registered => {
        if (registered) write(registry, registrationV1(true));
        afterJournalSync('removing-registration', () => write(registry, foreign));
        expect(await runUninstall({ appName: 'demo', fullName: '', logs: [] })).toMatchObject({ ok: false, needsRecovery: true });
        await expect(recoverJob(await discovered(), 'complete-uninstall', true)).rejects.toThrow(/registration/i);
        expect([read(registry), read(config)]).toEqual([foreign, 'custom']);
    });

    test('retiring a registration during update preserves its replacement', async () => {
        write(registry, registrationV1(false));
        const job = await beginJob('demo', 'update');
        afterJournalSync('pending-asset-cleanup', () => write(registry, foreign));
        await expect(deleteRegistration({ job, appName: 'demo', fullName: '', logs: [] })).rejects.toThrow(/registration/i);
        expect([read(registry), read(config)]).toEqual([foreign, 'custom']);
    });
});

describe('legacy uninstall receipt ahead of the journal', () => {
    async function interrupted(stage: string, exitCode: number, change = {}) {
        const id = await beginJob('demo', 'uninstall');
        await jobRequest(id, 'stage', `
            removePath(destination, true);
            job.stage = String($.params.stage);
            if (job.stage === "uninstall-confirmed") job.outcome = "succeeded";
            delete job.removalPlan;
            delete job.hookExitCode;
            saveJob(job);
        `, { stage });
        const path = jobs + '/' + id.jobId + '/uninstall.json';
        write(path, JSON.stringify({ ...id, hook: 'uninstall', exitCode, completedAt: 'today', ...change }));
        return { id, path, record: await discovered() as JobRecord };
    }

    test.each([0, 7])('verify-removal and recheck record the verified exit %i', async exit => {
        const { id, record } = await interrupted('assets-removed', exit);
        const outcome = exit ? 'failed' : 'succeeded';
        const reason = await jobRequest(id, 'verify-removal', 'return confirmRemoval(job).reason;');
        expect(reason).toBe(exit ? 'Uninstall hook exited with 7. Package files were removed.' : '');
        expect(JSON.parse(read(journal))).toMatchObject({ hookExitCode: exit, outcome, stage: 'uninstall-confirmed' });
        expect(await recoverJob(record, 'recheck')).toBe(exit ? 'Job failed: ' + reason : 'Job completed.');
        expect(JSON.parse(read(completion(id)))).toMatchObject({ hook: 'uninstall', exitCode: exit, outcome });
    });

    test.each(['assets-removed', 'uninstall-confirmed'])('owner recheck at %s uses the receipt even before verification', async stage => {
        const { id, record } = await interrupted(stage, 7);
        expect(await recoverJob(record, 'recheck')).toContain('exited with 7');
        expect(JSON.parse(read(completion(id)))).toMatchObject({ outcome: 'failed', exitCode: 7 });
    });

    test.each(['package-removed', 'assets-removed', 'uninstall-confirmed'])('manual completion from %s preserves failure', async stage => {
        const { id, record } = await interrupted(stage, 7);
        await expect(recoverJob(record, 'complete-uninstall', true)).rejects.toThrow('exited with 7');
        expect(JSON.parse(read(completion(id)))).toMatchObject({ outcome: 'failed', exitCode: 7 });
        expect(await recoverJob(record, 'recheck')).toContain('exited with 7');
    });

    test.each(['owner', 'generation'])('a different receipt %s cannot complete the journal', async key => {
        const { id, path, record } = await interrupted('assets-removed', 7, { [key]: randomUUID() });
        const before = [read(journal), read(path)];
        await expect(jobRequest(id, 'verify-removal', 'return confirmRemoval(job);')).rejects.toThrow(/Unverified pkg completion/);
        for (const action of ['recheck', 'complete-uninstall'] as const) {
            await expect(recoverJob(record, action, true)).rejects.toThrow(/Unverified pkg completion/);
            expect([read(journal), read(path)]).toEqual(before);
            expect(fs.existsSync(disk(completion(id)))).toBe(false);
        }
    });

    test('a previous owner reads the receipt without changing the journal or completing it', async () => {
        const { id, path, record } = await interrupted('uninstall-confirmed', 7);
        await jobRequest(id, 'stage', `
            transferOwner(job, String($.params.next));
            job.outcome = "succeeded"; saveJob(job);
        `, { next: randomUUID() });
        const before = [read(journal), read(path)];
        expect(await recoverJob(record, 'recheck')).toContain('exited with 7');
        expect([read(journal), read(path)]).toEqual(before);
        expect(fs.existsSync(disk(completion(id)))).toBe(false);
        expect(await recoverJob(await discovered(), 'recheck')).toContain('exited with 7');
        expect(JSON.parse(read(completion(id)))).toMatchObject({ outcome: 'failed', exitCode: 7 });
    });
});

describe('server removal result', () => {
    const hub = jobs + '/.hub/demo.json';
    const assets = '/work/public/.neo-extensions-assets/demo/003.MJS';
    const targets = [registry, config, assets, hub];

    test.each(targets)('finish preserves the journal and a reappearing %s before applying a browser result', async path => {
        const run = jest.mocked(runScript).getMockImplementation()!;
        let original = '';
        jest.mocked(runScript).mockImplementation(async (body, params, session) => {
            if (params?.operation === 'finish') {
                original = read(journal);
                write(path, 'restored');
                params.outcome = 'failed';
                params.reason = 'browser reason';
            }
            return run(body, params, session);
        });
        expect(await runUninstall({ appName: 'demo', fullName: '', logs: [] })).toMatchObject({ ok: false, needsRecovery: true });
        expect(original).toContain('uninstall-confirmed');
        expect(read(journal)).toBe(original);
        expect(read(path)).toBe('restored');
        const record = await discovered();
        for (const action of ['recheck', 'complete-uninstall'] as const) {
            await expect(recoverJob(record, action, true)).rejects.toThrow(/remaining files/);
            expect(read(journal)).toBe(original);
            expect(read(path)).toBe('restored');
        }
    });

    test.each([0, 7])('server exit %i outranks a conflicting browser result and remains read-only after reinstall', async exit => {
        write('/work/public/demo/package.json', '{"scripts":{"uninstall":"remove.js"}}');
        mockPkgRunner('demo', () => exit);
        let original!: JobRecord;
        const run = jest.mocked(runScript).getMockImplementation()!;
        jest.mocked(runScript).mockClear().mockImplementation(async (body, params, session) => {
            if (params?.operation === 'finish') {
                original = JSON.parse(read(journal));
                params.outcome = exit ? 'succeeded' : 'failed';
                params.reason = 'browser reason';
            }
            return run(body, params, session);
        });
        const result = await runUninstall({ appName: 'demo', fullName: '', logs: [] });
        const reason = exit ? 'Uninstall hook exited with 7. Package files were removed.' : '';
        expect(result).toMatchObject(exit ? { ok: false, reason, gone: true } : { ok: true });
        const receipt = read(completion(original));
        expect(JSON.parse(receipt)).toMatchObject({ outcome: exit ? 'failed' : 'succeeded', reason, gone: true });
        for (const path of targets) write(path, 'replacement');
        const writeCall = jest.spyOn(jshFs, 'writeSync');
        const guard = jest.spyOn(jshFs, 'renameSync');
        expect(await recoverJob(original, 'recheck')).toBe(exit ? 'Job failed: ' + reason : 'Job completed.');
        expect(targets.map(read)).toEqual(targets.map(() => 'replacement'));
        expect(read(completion(original))).toBe(receipt);
        expect(writeCall).not.toHaveBeenCalled();
        expect(guard).not.toHaveBeenCalled();
        const scripts = jest.mocked(runScript).mock.calls;
        expect(scripts.map(([, params]) => params?.operation)).toEqual(expect.arrayContaining(['verify-uninstall', 'verify-removal', 'finish', 'recheck']));
        for (const [body] of scripts) {
            expect(() => new Function('require', '$', body)).not.toThrow();
            expect(body.match(/const fs = require\("fs"\);/g)).toHaveLength(1);
        }
    });

    test.each(['ordinary', 'removing-assets'])('an unexpected Hub record is never removed at %s', async stage => {
        const id = await beginJob('demo', 'uninstall');
        await deleteRegistration({ job: id, appName: 'demo', fullName: '', logs: [] });
        if (stage === 'removing-assets') await jobRequest(id, 'stage', 'removePath(destination, true); job.stage = "removing-assets"; saveJob(job);');
        else await jobRequest(id, 'stage', 'job.stage = "completed-uninstall"; saveJob(job);');
        const replacement = JSON.stringify({ installName: 'demo', declared: 'other', repo: 'other/name', digest: hash('other') });
        write(hub, replacement);
        await expect(recoverJob(await discovered(), 'complete-uninstall', true)).rejects.toThrow(/changed/);
        expect(read(hub)).toBe(replacement);
        if (stage === 'ordinary') expect(read(config)).toBe('custom');
    });
});

test.each(['unregistered', 'invalid', 'valid but changed'])('uninstall cannot claim %s extension data', async kind => {
    const path = '/work/public/.neo-extensions-assets/demo/003.MJS';
    write(path, 'stray');
    if (kind === 'invalid') write(registry, '{}');
    if (kind === 'valid but changed') write(registry, registrationV1(true));
    const job = await beginJob('demo', 'uninstall');
    if (kind === 'valid but changed') write(registry, registrationV1(false));
    const before = kind === 'unregistered' ? null : read(registry);
    await expect(deleteRegistration({ job, appName: 'demo', fullName: '', logs: [] })).rejects.toThrow();
    expect([read(config), read(path)]).toEqual(['custom', 'stray']);
    if (before !== null) expect(read(registry)).toBe(before);
});

test('publish prunes only the explicit old generation, leaving a valid-looking foreign hash alone', async () => {
    const base = '/public/.neo-extensions-assets/demo/note.';
    const [previous, mine] = ['stale', 'unowned'].map(value => {
        const url = base + hash(value) + '.mjs';
        write('/work' + url, value);
        return url;
    });
    write(registry, JSON.stringify({ ...JSON.parse(registrationV1(false)), previousAssets: [previous] }));
    const job = await beginJob('demo', 'update');
    write(jobs + '/' + job.jobId + '/declaration.json', '{"features":{}}');
    await publishAssets({ job, appName: 'demo', fullName: '', logs: [] }, []);
    expect(JSON.parse(read(journal)).pruneAssets).toEqual([previous]);
    expect(fs.existsSync(disk('/work' + previous))).toBe(false);
    expect(read('/work' + mine)).toBe('unowned');
});

test('a new file during the removing-assets journal sync protects the entire tree', async () => {
    const root = '/work/public/.neo-extensions-assets/demo/';
    const owned = root + 'note.' + hash('old') + '.mjs';
    const added = root + '004.mjs/keep';
    write(owned, 'old');
    write(registry, registrationV1(true, { './note.js': owned.slice(5) }));
    jest.spyOn(jshFs, 'renameSync').mockImplementation((from, to) => {
        fs.renameSync(disk(from), disk(to));
        if (to === journal && JSON.parse(read(journal)).stage === 'removing-assets') write(added, 'new');
    });
    expect(await runUninstall({ appName: 'demo', fullName: '', logs: [] })).toMatchObject({
        ok: false, needsRecovery: true, reason: expect.stringContaining('assets changed'),
    });
    expect([read(owned), read(added)]).toEqual(['old', 'new']);
});

test.each(['missing', 'wrong owner', 'wrong job', 'wrong generation', 'wrong hook', 'contradiction', 'missing root', 'failed root', 'legacy', 'cgi only'])(
    'recheck validates a completed CGI receipt and its required predecessors (%s)', async kind => {
        const id = await beginJob('demo', 'update');
        const dir = jobs + '/' + id.jobId;
        const receipt = { ...id, completedAt: 'today', hook: 'cgi-dependencies', exitCode: 0 };
        const job = { ...JSON.parse(read(journal)), stage: 'completed-cgi-dependencies', hookExitCode: 0,
            merge: { previous: { hadStop: true, extension: true } }, dependencyTargets: kind === 'cgi only' ? ['/cgi-bin'] : ['', '/cgi-bin'],
            completedDependencyTargets: kind === 'cgi only' ? [] : ['/cgi-bin'] };
        write(journal, JSON.stringify(job));
        if (kind !== 'missing root' && kind !== 'cgi only') write(dir + '/dependencies.json',
            JSON.stringify({ ...receipt, hook: 'dependencies', exitCode: kind === 'failed root' ? 7 : 0 }));
        if (kind === 'wrong owner') receipt.owner = randomUUID();
        if (kind === 'wrong job') receipt.jobId = randomUUID();
        if (kind === 'wrong generation') receipt.generation = randomUUID();
        if (kind === 'wrong hook') receipt.hook = 'dependencies';
        if (kind === 'contradiction') receipt.exitCode = 7;
        if (kind !== 'missing') write(dir + '/cgi-dependencies.json', JSON.stringify(receipt));
        const record = await discovered();
        if (kind === 'legacy' || kind === 'cgi only') {
            await expect(recoverJob(record, 'recheck')).resolves.toContain('Pending verification');
            expect(await discovered()).toMatchObject({ completedDependencyTargets: job.dependencyTargets });
        } else {
            for (const action of ['recheck', 'continue-update'] as const) {
                await expect(recoverJob(record, action, true)).rejects.toThrow(/Unverified|contradict/);
                expect(read(journal)).toBe(JSON.stringify(job));
            }
        }
        expect(read(config)).toBe('custom');
    });

for (const replaced of [false, true]) test.each([0, 7])('ordinary uninstall hook exit %i leaves an absent path alone (replaced=' + replaced + ')', async exit => {
    const dir = '/work/public/demo';
    const files = { '001.dsh': 'ONE', '003.DSH': 'THREE', '005.dsh/keep': 'DIR' };
    for (const [name, value] of Object.entries(files)) write('/work/public/own/' + name, value);
    write(dir + '/package.json', '{"name":"demo","scripts":{"uninstall":"remove.js"}}');
    mockPkgRunner('demo', () => { fs.rmSync(disk(dir), { recursive: true }); return exit; });
    const run = jest.mocked(runScript).getMockImplementation()!;
    const remove = jest.spyOn(jshFs, 'rmSync');
    let receipt: any;
    jest.mocked(runScript).mockImplementation(async (body, params, session) => {
        if (params?.operation === 'delete-package') {
            receipt = JSON.parse(read(jobs + '/' + params.jobId + '/uninstall.json'));
            if (replaced) {
                jest.spyOn(core, 'default').mockImplementationOnce(async (request: any) => {
                    expect(request).toMatchObject({ method: 'PUT', url: '/api/files/public/own', data: { destination: '/public/demo' } });
                    expect(fs.existsSync(disk(dir))).toBe(false);
                    fs.renameSync(disk('/work/public/own'), disk('/work' + request.data.destination));
                    return { success: true, reason: 'success' } as any;
                });
                await moveFile('/public/own', '/public/demo');
            }
        }
        return run(body, params, session);
    });
    const result = await runUninstall({ appName: 'demo', fullName: '', logs: [] });
    jest.mocked(runScript).mockImplementation(run);
    if (replaced) {
        const snapshot = () => Object.fromEntries(Object.keys(files).map(name => [name, fs.existsSync(disk(dir + '/' + name)) && read(dir + '/' + name)]));
        expect(snapshot()).toEqual(files);
        expect(result).toMatchObject({ ok: false, needsRecovery: true });
        const original = read(journal);
        for (const action of ['recheck', 'complete-uninstall'] as const) {
            await expect(recoverJob(await discovered(), action, true)).rejects.toThrow(/changed during uninstall/);
            expect(read(journal)).toBe(original);
            expect(snapshot()).toEqual(files);
        }
    } else {
        expect(result).toMatchObject(exit === 0 ? { ok: true } : { ok: false, gone: true, reason: expect.stringContaining('exited with 7') });
        expect(fs.existsSync(disk(journal))).toBe(false);
    }
    expect(receipt).toMatchObject({ exitCode: exit, dirAbsent: true });
    expect(remove.mock.calls.filter(([target]) => target === dir)).toHaveLength(0);
});

test.each([0, 7])('a lost verification reply with an absent ordinary package records removal on recheck (exit %i)', async exit => {
    const dir = '/work/public/demo';
    write(dir + '/package.json', '{"name":"demo","scripts":{"uninstall":"remove.js"}}');
    const exec = jest.fn(() => { fs.rmSync(disk(dir), { recursive: true }); return exit; });
    mockPkgRunner('demo', exec);
    const run = jest.mocked(runScript).getMockImplementation()!;
    loseReply('verify-uninstall');
    expect(await runUninstall({ appName: 'demo', fullName: '', logs: [] })).toMatchObject({ ok: false, needsRecovery: true });
    jest.mocked(runScript).mockImplementation(run);
    await expect(recoverJob(await discovered(), 'recheck')).resolves.toContain('package-removed');
    expect(await discovered()).toMatchObject({ stage: 'package-removed', hookExitCode: exit });
    const complete = recoverJob(await discovered(), 'complete-uninstall', true);
    if (exit) await expect(complete).rejects.toThrow('exited with 7');
    else await expect(complete).resolves.toBe('Uninstall completed.');
    expect(exec).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(disk(journal))).toBe(false);
});
