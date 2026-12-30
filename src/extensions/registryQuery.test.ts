import { runInNewContext } from 'node:vm';
import { REGISTRY_TQL } from './registryQuery';

jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));

const script = REGISTRY_TQL.split('SCRIPT("js", {\n')[1].split('\n})\nJSON(')[0];
const dir = '/work/public/.neo-extensions';
const fsError = (code: string) => Object.assign(new Error(code), { code });

function filesystem() {
    const entries = new Map<string, string>([['/work', 'directory'], ['/work/public', 'directory'], [dir, 'directory']]);
    const lstatSync = jest.fn((path: string) => {
        const item = entries.get(path);
        if (item === undefined) throw fsError('ENOENT');
        return { isDirectory: () => item === 'directory', isSymbolicLink: () => item === 'link', isFile: () => !['directory', 'link'].includes(item) };
    });
    const readDir = jest.fn((path: string) => {
        if (entries.get(path) !== 'directory') throw Error('readDir failed');
        const names = [...entries.keys()].filter(key => key.startsWith(path + '/') && !key.slice(path.length + 1).includes('/'));
        return names.map(key => ({ name: () => key.slice(path.length + 1), info: () => { throw Error('Sibling disappeared'); } }));
    });
    const readFileSync = jest.fn((path: string) => {
        if (path.endsWith('denied.json')) throw fsError('ENOENT'); // Neo can mask EACCES.
        return entries.get(path);
    });
    const run = () => {
        const rows: string[] = [];
        const modules = (id: string) => id === 'fs' ? { lstatSync, readFileSync } : { readDir };
        try { runInNewContext(script, { require: modules, $: { yield: (row: string) => rows.push(row) } }); } catch { /* TQL returns partial rows. */ }
        return rows;
    };
    return { entries, readDir, lstatSync, readFileSync, run };
}

test('reads each exact regular JSON candidate and isolates damage and denied reads', () => {
    const { entries, readFileSync, run } = filesystem();
    for (const [name, contents] of Object.entries({
        'n-1.json': '{"published":true}', 'n-2.json': 'directory', 'n-3.json': '{}', 'bad.json': '{',
        'denied.json': '{}', 'withdrawn.json': '{"published":false}', 'link.json': 'link', '.temp.json': '{}', 'UP.JSON': '{}',
    })) entries.set(dir + '/' + name, contents);
    const result = JSON.parse(run()[0]);
    expect(result.entries.map((r: any) => r.installName)).toEqual(['n-1', 'n-3']);
    expect(result.diagnostics.map((r: any) => r.installName)).toEqual(['bad', 'denied']);
    expect(readFileSync).toHaveBeenCalledTimes(5);
});

test('a candidate disappearing between listing and lstat leaves its siblings readable', () => {
    const { entries, readDir, run } = filesystem();
    entries.set(dir + '/gone.json', '{}');
    entries.set(dir + '/still.json', '{}');
    const list = readDir.getMockImplementation()!;
    readDir.mockImplementation(path => {
        const names = list(path);
        if (path === dir) entries.delete(dir + '/gone.json');
        return names;
    });
    expect(JSON.parse(run()[0])).toMatchObject({ entries: [{ installName: 'still' }], diagnostics: [] });
});

test('a confirmed absent directory is empty. A failed parent or registry listing never completes', () => {
    const { entries, readDir, run } = filesystem();
    entries.delete(dir);
    expect(JSON.parse(run()[0])).toMatchObject({ entries: [], diagnostics: [] });
    entries.set(dir, 'directory');
    const list = readDir.getMockImplementation()!;
    for (const denied of ['/work/public', dir]) {
        readDir.mockImplementation(path => { if (path === denied) throw fsError('ENOENT'); return list(path); });
        expect(run()).toEqual([]);
    }
});
