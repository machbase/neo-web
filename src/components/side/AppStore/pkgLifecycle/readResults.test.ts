import { getFileList } from '@/api/repository/api';
jest.mock('@/api/repository/api', () => ({ getFileList: jest.fn() }));
import { readManifest, readManifestResult } from './manifest';
import { probePath } from './fsProbe';
import { runScript } from './script';

jest.mock('./script', () => ({ runScript: jest.fn() }));

test.each(['404', '401', '500', 'network error'])('failed %s manifest requests do not prove absence', async reason => {
    (runScript as jest.Mock).mockResolvedValue({ ok: false, reason });
    expect((await readManifestResult('field-note')).status).toBe('error');
    jest.mocked(getFileList).mockRejectedValueOnce(new Error(reason));
    await expect(readManifest('field-note')).rejects.toThrow(reason);
});

test('only an exact parent listing proves absence. Directories and failed reads are errors', async () => {
    let names: string[] = [], isDirectory = false, contents = '{}', unreadable = false;
    (runScript as jest.Mock).mockImplementation(async (script, params) => {
        let log: string | undefined;
        const fs = {
            lstatSync: (path: string) => ({
                isFile: () => path.endsWith('/package.json') && !isDirectory,
                isDirectory: () => !path.endsWith('/package.json') || isDirectory,
                isSymbolicLink: () => false,
            }),
            readFileSync: () => { if (unreadable) throw Error('EACCES'); return contents; },
        };
        const readDir = (path: string) => (path === '/work' ? ['public'] : path === '/work/public' ? ['field-note'] : names).map(n => ({ name: () => n }));
        new Function('require', '$', script)((module: string) => module === 'fs' ? fs : { readDir }, { params, yield: (row: string) => { log = row; } });
        return { ok: true, log };
    });
    const result = () => readManifestResult('field-note');
    expect(await result()).toEqual({ status: 'missing' });
    names = ['Package.json'];
    expect((await result()).status).toBe('error');
    names = ['package.json'];
    isDirectory = true;
    expect((await result()).status).toBe('error');
    isDirectory = false;
    unreadable = true;
    expect((await result()).status).toBe('error');
    unreadable = false;
    contents = '{';
    expect((await result()).status).toBe('error');
    contents = '{"scripts":{"uninstall":"cleanup"}}';
    expect(await result()).toMatchObject({ status: 'ok', manifest: { scripts: { uninstall: 'cleanup' } } });
});
test('a missing marker, wrong path, 401 and network failure never confirm removal', async () => {
    const path = '/work/public/field-note';
    for (const response of [
        { ok: true, log: '' }, { ok: true, log: JSON.stringify({ path: path + 'x', result: { status: 'missing' } }) },
        { ok: false, reason: '401' }, { ok: false, reason: 'network' },
    ]) {
        (runScript as jest.Mock).mockResolvedValue(response);
        expect((await probePath(path)).status).toBe('error');
    }
});
