// issue #1587 — "it could not be read" is not "it is not there". Taken for one, a removal
// that never happened was reported as done, and one failed listing showed every installed
// package as not installed. The same for a package.json, whose uninstall script was skipped.

import { getFiles } from '@/api/repository/fileTree';
import { getFileList } from '@/api/repository/api';
import { READ_TIMEOUT_MS } from './answerWithin';
import { listPublicDirs, waitForPkgRemoved } from './fsProbe';
import { readManifest } from './manifest';
import { runUninstall } from './uninstallFlow';
import { runShell } from './shell';

jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn() }));
jest.mock('@/api/repository/api', () => ({ getFileList: jest.fn() }));
jest.mock('./shell', () => ({ runShell: jest.fn() }));

const mockFiles = getFiles as jest.Mock;
const mockFile = getFileList as jest.Mock;
const mockShell = runShell as jest.Mock;

const listing = (...names: string[]) => ({ status: 200, data: { isDir: true, children: names.map((name) => ({ name, isDir: true })) } });
/** `request` resolves with the error response; a dropped connection may also reject. */
const REFUSED = { status: 500, headers: {}, data: { success: false, reason: 'boom' } };
const FAILURES: [string, () => void][] = [
    ['a refusal', () => mockFiles.mockResolvedValue(REFUSED)],
    ['a dropped connection', () => mockFiles.mockRejectedValue(new Error('Network Error'))],
    ['no answer', () => mockFiles.mockResolvedValue(undefined)],
];

beforeEach(() => jest.resetAllMocks());

test('the directories under /public/, files left out', async () => {
    mockFiles.mockResolvedValue({ status: 200, data: { isDir: true, children: [{ name: 'neo-pkg-a', isDir: true }, { name: 'neo-pkg-a.zip', isDir: false }] } });
    expect(await listPublicDirs()).toEqual(new Set(['neo-pkg-a']));
});

test('no /public/ at all is nothing installed', async () => {
    mockFiles.mockResolvedValue({ status: 404, data: {} });
    expect(await listPublicDirs()).toEqual(new Set());
});

test.each(FAILURES)('%s: not known', async (_, fail) => {
    fail();
    expect(await listPublicDirs()).toBeUndefined();
    expect(await waitForPkgRemoved('neo-pkg-a', { attempts: 2, delayMs: 0 })).toBe(false);
});

test('removed is what the listing says without it', async () => {
    mockFiles.mockResolvedValueOnce(listing('neo-pkg-a')).mockResolvedValue(listing());
    expect(await waitForPkgRemoved('neo-pkg-a', { attempts: 3, delayMs: 0 })).toBe(true);
});

describe('readManifest', () => {
    test.each([
        ['there is none', { status: 404, data: {} }],
        ['it is not JSON', { status: 200, data: '{ "name": ' }],
        ['it is a list', { status: 200, data: [] }],
    ])('%s → null', async (_, answer) => {
        mockFile.mockResolvedValue(answer);
        expect(await readManifest('neo-pkg-a')).toBeNull();
    });

    test('the server did not return it → thrown, with its reason', async () => {
        mockFile.mockResolvedValue(REFUSED);
        await expect(readManifest('neo-pkg-a')).rejects.toThrow('boom');
    });
});

describe('runUninstall', () => {
    const run = () => runUninstall({ appName: 'neo-pkg-a', fullName: '', logs: [] });
    const commands = () => mockShell.mock.calls.map((c) => c.join(' '));
    beforeEach(() => {
        mockFiles.mockResolvedValue(listing());
        mockShell.mockResolvedValue({ ok: true, log: '' });
    });

    test('its own uninstall script first, then its files', async () => {
        mockFile.mockResolvedValue({ status: 200, data: { scripts: { uninstall: 'x' } } });
        expect(await run()).toMatchObject({ ok: true });
        expect(commands()).toEqual(['pkg run -C /work/public/neo-pkg-a uninstall', 'rm -rf /work/public/neo-pkg-a']);
    });

    test('a package.json that could not be read: nothing is removed, and it says so', async () => {
        mockFile.mockResolvedValue(REFUSED);
        expect(await run()).toMatchObject({ ok: false, reason: expect.stringContaining('boom') });
        expect(commands()).toEqual([]);
    });

    test('none at all, or a broken one: it can still be removed', async () => {
        mockFile.mockResolvedValue({ status: 404, data: {} });
        expect(await run()).toMatchObject({ ok: true });
        expect(commands()).toEqual(['rm -rf /work/public/neo-pkg-a']);
    });

    test('a script that failed: the files go all the same, and both are said', async () => {
        mockFile.mockResolvedValue({ status: 200, data: { scripts: { uninstall: 'x' } } });
        mockShell.mockResolvedValueOnce({ ok: false, log: '', reason: 'boom' });
        expect(await run()).toMatchObject({ ok: false, reason: 'its uninstall script failed — boom (its files were removed)' });
        expect(commands()).toHaveLength(2);
    });
});

// A request the server takes and never answers used to leave the window "Working…" for good.
describe('no answer ever comes', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('a listing: not known', async () => {
        mockFiles.mockReturnValue(new Promise(() => undefined));
        const asked = listPublicDirs();
        await jest.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
        expect(await asked).toBeUndefined();
    });

    test('a package.json: not read', async () => {
        mockFile.mockReturnValue(new Promise(() => undefined));
        const asked = expect(readManifest('neo-pkg-a')).rejects.toThrow('no answer in 10 seconds');
        await jest.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
        await asked;
    });
});

describe('a removal whose answer was lost', () => {
    const run = () => runUninstall({ appName: 'neo-pkg-a', fullName: '', logs: [] });
    beforeEach(() => {
        mockFile.mockResolvedValue({ status: 404, data: {} });
        mockShell.mockResolvedValue({ ok: false, log: '', reason: 'Network Error' });
    });

    test('its files are gone: removed', async () => {
        mockFiles.mockResolvedValue(listing());
        expect(await run()).toMatchObject({ ok: true });
    });

    test('its files are there: failed, with the reason of the command', async () => {
        jest.useFakeTimers();
        try {
            mockFiles.mockResolvedValue(listing('neo-pkg-a'));
            const asked = run();
            await jest.advanceTimersByTimeAsync(20_000);
            expect(await asked).toMatchObject({ ok: false, reason: 'Network Error' });
        } finally {
            jest.useRealTimers();
        }
    });
});
