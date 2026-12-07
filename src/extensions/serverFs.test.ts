import { SERVER_FS } from './serverFs';

const stat = new Function('require', 'path', SERVER_FS + '\nreturn statPath(path);');
function fakeTree() {
    const files = new Map<string, 'file' | 'directory' | 'link'>([
        ['/work', 'directory'], ['/work/public', 'directory'], ['/work/public/Note.mjs', 'file'],
        ['/work/public/panels', 'directory'], ['/work/public/panels/note-3.mjs', 'file'],
    ]);
    const lstatSync = jest.fn((path: string) => {
        const kind = files.get(path);
        if (!kind) throw Error('No file at ' + path);
        return { isFile: () => kind === 'file', isDirectory: () => kind === 'directory', isSymbolicLink: () => kind === 'link' };
    });
    const readDir = jest.fn((dir: string) => ['.', '..', ...[...files.keys()].filter(path =>
        path.startsWith(dir + '/') && !path.slice(dir.length + 1).includes('/')).map(path => path.slice(dir.length + 1))]
        .map(name => ({ name: () => name, info: () => { throw Error('Concurrent sibling rename'); } })));
    const modules = (id: string) => id === 'fs' ? { lstatSync } : { readDir };
    return { files, readDir, lstatSync, probe: (path: string) => stat(modules, path) };
}
test('name lookup survives a sibling disappearing and lstats every exact ancestor', () => {
    const { probe, lstatSync } = fakeTree();
    expect(probe('/work/public/panels/note-3.mjs').isFile()).toBe(true);
    expect(lstatSync.mock.calls.flat()).toEqual(['/work', '/work/public', '/work/public/panels', '/work/public/panels/note-3.mjs']);
    expect(probe('/work/public/panels/note-2.mjs')).toBeNull();
});
test('spelling mismatches, ambiguous siblings, symlinks and unreadable parents do not imply absence', () => {
    const { probe, files, readDir } = fakeTree();
    expect(() => probe('/work/public/note.mjs')).toThrow('spelling');
    files.set('/work/public/note.mjs', 'file');
    expect(() => probe('/work/public/Note.mjs')).toThrow('spelling');
    files.set('/work/public/panels', 'link');
    expect(() => probe('/work/public/panels/note-3.mjs')).toThrow('Symbolic link');
    readDir.mockImplementationOnce(() => { throw Error('EACCES'); });
    expect(() => probe('/work/public')).toThrow('EACCES');
});

test('atomic writes reject a missing fsync operation', () => {
    const write = new Function('require', SERVER_FS + '\nwriteAndSync(1, new Uint8Array([7]));');
    expect(() => write(() => ({ writeSync: () => 1 }))).toThrow(/fsyncSync/);
});
