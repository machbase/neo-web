// issue #1452 — update flow source branching.
//
// `stepArchiveExtract` replaces `stepPkgCopy(ctx, { force: true })` — including
// its force semantics, which it now takes as the SAME `{ force: true }` option:
// merge the new tree over the installed one and keep the files the archive does
// not carry (conf/, logs/, data/). Passing it is load-bearing, so it is asserted
// here and not merely implied. Everything around it (stop → copy → re-read →
// install → start) must stay put.

import { deleteAssets, deleteRegistration, unpublish } from '@/extensions/assetWriter';
import { runUpdate } from './updateFlow';
import { stepArchiveExtract } from './steps/archiveExtract';
import { stepPkgCopy } from './steps/pkgCopy';
import { stepReadManifest } from './steps/readManifest';
import { stepRunScript } from './steps/runPkgScript';
import { checkPkgHealth } from './steps/pkgHealth';
import type { LifecycleContext } from './types';

jest.mock('@/extensions/assetWriter', () => ({
    preparePublication: jest.fn(), publishAssets: jest.fn(), unpublish: jest.fn(), deleteRegistration: jest.fn(), deleteAssets: jest.fn(),
}));
jest.mock('./steps/archiveExtract', () => ({ stepArchiveExtract: jest.fn() }));
jest.mock('./steps/pkgCopy', () => ({ stepPkgCopy: jest.fn() }));
jest.mock('./steps/readManifest', () => ({ stepReadManifest: jest.fn() }));
jest.mock('./steps/runPkgScript', () => ({ stepRunScript: jest.fn() }));
jest.mock('./steps/pkgHealth', () => ({ ...jest.requireActual('./steps/pkgHealth'), checkPkgHealth: jest.fn() }));

const mockExtract = stepArchiveExtract as jest.MockedFunction<typeof stepArchiveExtract>;
const mockCopy = stepPkgCopy as jest.MockedFunction<typeof stepPkgCopy>;
const mockRead = stepReadManifest as jest.MockedFunction<typeof stepReadManifest>;
const mockScript = stepRunScript as jest.MockedFunction<typeof stepRunScript>;
const mockHealth = checkPkgHealth as jest.MockedFunction<typeof checkPkgHealth>;

const makeCtx = (over: Partial<LifecycleContext> = {}): LifecycleContext => ({
    appName: 'pkg-a',
    fullName: 'machbase/pkg-a',
    logs: [],
    ...over,
});

describe('runUpdate — fetch step selection', () => {
    let order: string[];
    /** Scripts that fail when they are run. */
    const failing = new Set<string>();
    const serviceIs = (...running: boolean[]) => {
        mockHealth.mockReset();
        const health = (on: boolean) => ({ reachable: true, running: on, status: on ? 'running' : 'stopped' }) as any;
        running.slice(0, -1).forEach((on) => mockHealth.mockResolvedValueOnce(health(on)));
        mockHealth.mockResolvedValue(health(running[running.length - 1]));
    };

    /** Manifest scripts returned by the 1st and the 2nd stepReadManifest call. */
    const withManifests = (pre: LifecycleContext['manifest'], post: LifecycleContext['manifest']) => {
        let call = 0;
        mockRead.mockImplementation(async (ctx: LifecycleContext) => {
            order.push('readManifest');
            ctx.manifest = call++ === 0 ? pre : post;
            return { ok: true, log: 'manifest loaded' };
        });
    };

    beforeEach(() => {
        jest.resetAllMocks();
        order = [];
        mockExtract.mockImplementation(async () => {
            order.push('archiveExtract');
            return { ok: true, log: 'extracted' };
        });
        mockCopy.mockImplementation(async () => {
            order.push('pkgCopy');
            return { ok: true, log: 'copied' };
        });
        mockScript.mockImplementation(async (_ctx, script) => {
            order.push(`run ${script}`);
            return failing.has(script) ? { ok: false, log: '', reason: `its ${script} script failed` } : { ok: true, log: '' };
        });
        failing.clear();
        // Answers in order; the last one stands.
        serviceIs(false);
        withManifests(undefined, undefined);
    });

    // issue #1452 — `source` ALONE decides; the archive is found server-side from
    // the package name and `ctx.tag`.
    test("source 'local' → archiveExtract with force:true, replacing pkgCopy -f", async () => {
        const ctx = makeCtx({ source: 'local', tag: '2.0.0' });

        await expect(runUpdate(ctx)).resolves.toEqual({ ok: true, log: '' });

        // WITHOUT `{ force: true }` the extract step refuses an existing
        // destination — an update would fail outright. And the older reading of
        // force (delete dest, then rename) is what destroyed user config.
        expect(mockExtract).toHaveBeenCalledWith(ctx, { force: true });
        expect(mockCopy).not.toHaveBeenCalled();
        expect(order).toEqual(['readManifest', 'archiveExtract', 'readManifest']);
    });

    test("source 'hub' → pkgCopy with force:true", async () => {
        const ctx = makeCtx({ source: 'hub', tag: 'v2.0.0' });

        await runUpdate(ctx);

        expect(mockCopy).toHaveBeenCalledWith(ctx, { force: true });
        expect(mockExtract).not.toHaveBeenCalled();
    });

    test('undefined source → pkgCopy with force:true (unchanged legacy path)', async () => {
        await runUpdate(makeCtx());

        expect(mockCopy).toHaveBeenCalledWith(makeCtx(), { force: true });
        expect(mockExtract).not.toHaveBeenCalled();
    });

    // No silent reroute to GitHub: the extract step refuses a versionless context
    // with a message, which is what an air-gapped admin needs to see.
    test("source 'local' with no version still routes to archiveExtract", async () => {
        await runUpdate(makeCtx({ source: 'local' }));

        expect(mockExtract).toHaveBeenCalledTimes(1);
        expect(mockExtract.mock.calls[0][1]).toEqual({ force: true });
        expect(mockCopy).not.toHaveBeenCalled();
    });

    test('local + pre-update stop script → stop → extract → re-read → install → start', async () => {
        withManifests({ scripts: { stop: 'stop.sh' } }, { scripts: { install: 'setup.sh', start: 'start.sh' } });
        const ctx = makeCtx({ source: 'local', tag: '2.0.0' });

        await expect(runUpdate(ctx)).resolves.toEqual({ ok: true, log: '' });

        expect(order).toEqual(['readManifest', 'run stop', 'archiveExtract', 'readManifest', 'run install', 'run start']);
    });

    test('local + stop but no post-update install script → still restarts', async () => {
        withManifests({ scripts: { stop: 'stop.sh' } }, { scripts: { start: 'start.sh' } });
        const ctx = makeCtx({ source: 'local', tag: '2.0.0' });

        await runUpdate(ctx);

        expect(order).toEqual(['readManifest', 'run stop', 'archiveExtract', 'readManifest', 'run start']);
    });

    test.each(['local', 'hub'] as const)('a regular %s update runs only the declared install command', async source => {
        withManifests({ version: '1.0.0' }, { version: '2.0.0', scripts: { install: 'setup.sh' } });
        failing.add('start');
        expect(await runUpdate(makeCtx({ source, tag: '2.0.0' }))).toMatchObject({ ok: true });
        expect(mockScript.mock.calls.map(([, key]) => key)).toEqual(['install']);
    });

    test.each(['install', 'start'])('a declared %s failure still fails the update', async hook => {
        withManifests({}, { scripts: { install: 'setup.sh', start: 'start.sh' } });
        failing.add(hook);
        expect(await runUpdate(makeCtx())).toMatchObject({ ok: false, reason: `its ${hook} script failed` });
        expect(mockScript.mock.calls.map(([, key]) => key)).toEqual(hook === 'install' ? ['install'] : ['install', 'start']);
    });

    test.each(['declared', 'registration only'])('removing an owned extension (%s) skips an absent start and withdraws assets', async prior => {
        withManifests({ scripts: { stop: 'stop.sh' }, ...(prior === 'declared' && { neoExtensions: { apiVersion: 1, features: {} } }) }, {});
        jest.mocked(unpublish).mockResolvedValueOnce(true);
        // Both cases describe an owned registration. Only its successful removal permits cleanup.
        jest.mocked(deleteRegistration).mockResolvedValueOnce(true);
        const ctx = makeCtx({ source: 'local', tag: '2.0.0' });
        expect((await runUpdate(ctx)).ok).toBe(true);
        expect(order).not.toContain('run start');
        expect(deleteRegistration).toHaveBeenCalledWith(ctx);
        expect(deleteAssets).toHaveBeenCalledWith(ctx);
    });

    test('no registration means no authority to clean a directory left at the asset path', async () => {
        withManifests({ neoExtensions: { apiVersion: 1, features: {} } }, {});
        jest.mocked(unpublish).mockResolvedValueOnce(false);
        jest.mocked(deleteRegistration).mockResolvedValueOnce(false);
        expect(await runUpdate(makeCtx())).toMatchObject({ ok: true });
        expect(deleteAssets).not.toHaveBeenCalled();
    });

    test('a UI-only release with no start hook skips restart', async () => {
        withManifests({ scripts: { stop: 'stop.sh' } }, { neoExtensions: { apiVersion: 1, features: {} } });
        await runUpdate(makeCtx({ source: 'local', tag: '2.0.0' }));
        expect(order).not.toContain('run start');
    });

    test('a failing archiveExtract aborts before the post-update manifest read', async () => {
        mockExtract.mockResolvedValue({ ok: false, log: 'boom', reason: 'version mismatch' });
        const ctx = makeCtx({ source: 'local', tag: '2.0.0' });

        const res = await runUpdate(ctx);

        expect(res.ok).toBe(false);
        expect((res as { reason: string }).reason).toBe('version mismatch');
        expect(mockRead).toHaveBeenCalledTimes(1);
        expect(mockScript).not.toHaveBeenCalled();
    });

    // issue #1587 — whether a script worked is known now, so what follows a failure counts.
    const SERVICE = { scripts: { stop: 'stop.sh', start: 'start.sh' } };

    test('a version with no start script is not asked to start', async () => {
        withManifests(SERVICE, { scripts: { stop: 'stop.sh' } });
        await expect(runUpdate(makeCtx({ source: 'local', tag: '2.0.0' }))).resolves.toMatchObject({ ok: true });
        expect(order).toEqual(['readManifest', 'run stop', 'archiveExtract', 'readManifest']);
    });

    test('a stop that failed with the service still running ends the update before any file is touched', async () => {
        withManifests(SERVICE, SERVICE);
        serviceIs(true);
        failing.add('stop');
        await expect(runUpdate(makeCtx({ source: 'local', tag: '2.0.0' }))).resolves.toMatchObject({ ok: false, reason: 'its stop script failed' });
        expect(order).toEqual(['readManifest', 'run stop']);
    });

    test('a stop script that is broken cannot keep the version that fixes it out', async () => {
        withManifests(SERVICE, SERVICE);
        serviceIs(false);
        failing.add('stop');
        await expect(runUpdate(makeCtx({ source: 'local', tag: '2.0.0' }))).resolves.toMatchObject({ ok: true });
        expect(order).toEqual(['readManifest', 'run stop', 'archiveExtract', 'readManifest', 'run start']);
    });

    test.each([
        [true, ['readManifest', 'run stop', 'run start']],
        [false, ['readManifest', 'run stop']],
    ])('files that could not be fetched: the old version runs again if it did (%s)', async (wasRunning, expected) => {
        withManifests(SERVICE, SERVICE);
        serviceIs(wasRunning, false);
        mockCopy.mockResolvedValue({ ok: false, log: '', reason: 'could not download' });
        await expect(runUpdate(makeCtx({ source: 'hub', tag: 'v2.0.0' }))).resolves.toMatchObject({ ok: false, reason: 'could not download' });
        expect(order).toEqual(expected);
    });

    test.each([
        ['its switch is on, with no job running', { reachable: true, running: true, status: 'running', serviceSummary: { scope: '', total: 0, running: 0, errors: [] } }],
        ['it has no health endpoint, so whether it ran is not known', { reachable: false, running: false }],
    ])('…and so does one of which it is not known to be off: %s', async (_, health) => {
        withManifests(SERVICE, SERVICE);
        mockHealth.mockReset();
        mockHealth.mockResolvedValue(health);
        mockCopy.mockResolvedValue({ ok: false, log: '', reason: 'could not download' });
        await runUpdate(makeCtx({ source: 'hub', tag: 'v2.0.0' }));
        expect(order).toEqual(['readManifest', 'run stop', 'run start']);
    });

    test.each(['install', 'start'])('a %s script that failed is a failed update', async (script) => {
        withManifests(SERVICE, { scripts: { ...SERVICE.scripts, install: 'setup.sh' } });
        failing.add(script);
        await expect(runUpdate(makeCtx({ source: 'local', tag: '2.0.0' }))).resolves.toMatchObject({ ok: false, reason: `its ${script} script failed` });
    });

    // The release tag and its package.json need not agree (a real release does not), so the
    // version read afterwards is no proof of a failed copy; `pkg copy` says that itself.
    test('a release whose package.json states another version is an update all the same', async () => {
        withManifests({ version: '1.0.4' }, { version: '1.0.4' });
        await expect(runUpdate(makeCtx({ source: 'hub', tag: '1.0.5' }))).resolves.toMatchObject({ ok: true });
    });
});
