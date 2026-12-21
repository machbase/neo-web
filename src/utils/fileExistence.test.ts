import i18n from '@/i18n';
import { localizeFileDecision } from './localizeFileDecision';
import { ensureFolderPath, findExistingEntry, getTypedFileList, keepTypeEntries, readTargetDir, resolveCloneTarget, resolveNewFolder, resolveOverwrite } from './fileExistence';
import { getFiles } from '@/api/repository/fileTree';
import { getFileList, postFileList } from '@/api/repository/api';

jest.mock('@/api/repository/fileTree', () => ({
    getFiles: jest.fn(),
}));
jest.mock('@/api/repository/api', () => ({
    getFileList: jest.fn(),
    postFileList: jest.fn(),
}));

describe('findExistingEntry', () => {
    const sChildren = [
        { name: 'a.sql', isDir: false },
        { name: 'docs', isDir: true },
        { name: 'Report.TQL', isDir: false },
    ];
    it('finds an exact file', () => {
        expect(findExistingEntry(sChildren, 'a.sql')).toEqual({ name: 'a.sql', isDir: false });
    });
    it('finds an exact folder', () => {
        expect(findExistingEntry(sChildren, 'docs')).toEqual({ name: 'docs', isDir: true });
    });
    it('a case-only difference exists and returns the server\'s real name (r12)', () => {
        expect(findExistingEntry(sChildren, 'report.tql')).toEqual({ name: 'Report.TQL', isDir: false });
        expect(findExistingEntry(sChildren, 'A.sql')).toEqual({ name: 'a.sql', isDir: false });
        expect(findExistingEntry(sChildren, 'DOCS')).toEqual({ name: 'docs', isDir: true });
        expect(findExistingEntry(sChildren, 'Report.TQL')).toEqual({ name: 'Report.TQL', isDir: false });
    });
    it('prefers the exact entry when both cases exist (Linux)', () => {
        expect(findExistingEntry([{ name: 'A.sql', isDir: false }, { name: 'a.sql', isDir: false }], 'a.sql')).toEqual({ name: 'a.sql', isDir: false });
    });
    it('returns null when nothing matches', () => {
        expect(findExistingEntry(sChildren, 'b.sql')).toBeNull();
    });
    it('returns null when children is missing', () => {
        expect(findExistingEntry(undefined, 'a.sql')).toBeNull();
        expect(findExistingEntry(null, 'a.sql')).toBeNull();
    });
    it('recognises the save dialog shape (type: dir)', () => {
        expect(findExistingEntry([{ name: 'x', type: 'dir' }], 'x')).toEqual({ name: 'x', isDir: true });
    });
    it('r15: a virtual item (not on disk) is not an existing entry; a real same-name entry still is', () => {
        expect(findExistingEntry([{ name: 'neo-apps', isDir: true, virtual: true }], 'neo-apps')).toBeNull();
        expect(findExistingEntry([{ name: 'neo-apps', isDir: true, virtual: true }, { name: 'Neo-Apps', isDir: true }], 'neo-apps')).toEqual({ name: 'Neo-Apps', isDir: true });
        expect(findExistingEntry([{ name: 'a.sql', isDir: false, virtual: false }], 'a.sql')).toEqual({ name: 'a.sql', isDir: false });
    });
});

const dirOf = (aChildren: { name: string; isDir: boolean }[]) => ({ success: true, data: { isDir: true, children: aChildren } });
const NOT_FOUND = { status: 404, headers: {}, data: { success: false, reason: 'stat /x: no such file or directory' } };

describe('readTargetDir (r20 — the one lookup)', () => {
    beforeEach(() => jest.clearAllMocks());
    it('queries the folder (normalised to /p/) and returns its children', async () => {
        (getFiles as jest.Mock).mockResolvedValue(dirOf([{ name: 'n', isDir: true }]));
        expect(await readTargetDir('p')).toEqual({ ok: true, dir: { missing: false, children: [{ name: 'n', isDir: true }] } });
        expect(getFiles).toHaveBeenCalledWith('/p/');
    });
    it('404 → missing (the caller decides), other failures → reason', async () => {
        (getFiles as jest.Mock).mockResolvedValue(NOT_FOUND);
        expect(await readTargetDir('/missing/')).toEqual({ ok: true, dir: { missing: true } });
        (getFiles as jest.Mock).mockResolvedValue({ status: 500, headers: {}, data: { success: false, reason: 'boom' } });
        expect(await readTargetDir('/')).toEqual({ ok: false, reason: 'boom' });
    });
    it("a file used as the folder (GET /f.sql/ answers the file's text, measured) → not a folder", async () => {
        (getFiles as jest.Mock).mockResolvedValue('select 1');
        expect(await readTargetDir('/f.sql/')).toMatchObject({ ok: false, reason: "'/f.sql/' is not a folder." });
    });
});

describe('ensureFolderPath (#1572)', () => {
    const DIR = '/.neo-web/new-tab';
    const SERVER_ERROR = { status: 500, headers: {}, data: { success: false, reason: 'some server text' } };
    // Answer each lookup from a set of existing folders, each mkdir with `aMkdir`.
    const serve = (aFolders: string[], aMkdir: (aPath: string) => unknown = (aPath) => { aFolders.push(aPath); return { success: true }; }) => {
        (getFiles as jest.Mock).mockImplementation(async (aPath: string) => (aFolders.includes(aPath.replace(/\/$/, '')) ? dirOf([]) : NOT_FOUND));
        (postFileList as jest.Mock).mockImplementation(async (_aData: unknown, aParent: string, aName: string) => aMkdir(aParent === '/' ? `/${aName}` : `${aParent}/${aName}`));
    };
    beforeEach(() => jest.resetAllMocks());

    it('creates every level, top down, when none exists', async () => {
        serve([]);
        expect(await ensureFolderPath(DIR)).toEqual({ ok: true });
        expect((postFileList as jest.Mock).mock.calls).toEqual([[undefined, '/', '.neo-web'], [undefined, '/.neo-web', 'new-tab']]);
    });
    it('creates only the missing level when a parent already exists', async () => {
        serve(['/.neo-web']);
        expect(await ensureFolderPath(DIR)).toEqual({ ok: true });
        expect((postFileList as jest.Mock).mock.calls).toEqual([[undefined, '/.neo-web', 'new-tab']]);
    });
    it('sends no mkdir when every level exists', async () => {
        serve(['/.neo-web', DIR]);
        expect(await ensureFolderPath(DIR)).toEqual({ ok: true });
        expect(postFileList).not.toHaveBeenCalled();
    });
    it('stops with the reason when a level is a file', async () => {
        (getFiles as jest.Mock).mockResolvedValue('file content');
        expect(await ensureFolderPath(DIR)).toEqual({ ok: false, reason: "'/.neo-web/' is not a folder.", local: { kind: 'not-folder', path: '/.neo-web/' } });
        expect(postFileList).not.toHaveBeenCalled();
    });
    it('stops with the reason when a lookup fails', async () => {
        (getFiles as jest.Mock).mockResolvedValue(SERVER_ERROR);
        expect(await ensureFolderPath(DIR)).toEqual({ ok: false, reason: 'some server text' });
        expect(postFileList).not.toHaveBeenCalled();
    });
    it('a failed mkdir counts as done when the folder is there on a second look, whatever the error says', async () => {
        const sFolders: string[] = [];
        serve(sFolders, (aPath) => { sFolders.push(aPath); return SERVER_ERROR; });
        expect(await ensureFolderPath(DIR)).toEqual({ ok: true });
        expect(postFileList).toHaveBeenCalledTimes(2);
    });
    it('a failed mkdir stops with the server reason when the folder is still missing', async () => {
        serve([], () => SERVER_ERROR);
        expect(await ensureFolderPath(DIR)).toEqual({ ok: false, reason: 'some server text' });
        expect(postFileList).toHaveBeenCalledTimes(1);
    });
});

describe('resolveOverwrite (shared check)', () => {
    beforeEach(() => jest.clearAllMocks());
    it('re-queries without a filter and asks only for an existing file', async () => {
        (getFiles as jest.Mock).mockResolvedValue(dirOf([{ name: 'X.DSH', isDir: false }]));
        const sAsk = jest.fn().mockResolvedValue(false);
        expect(await resolveOverwrite('/d', 'X.DSH', sAsk)).toEqual({ status: 'cancel' });
        expect(getFiles).toHaveBeenCalledWith('/d/');
        expect(sAsk).toHaveBeenCalledWith('X.DSH');
    });
    it('confirmed / none / folder / failed — confirmed carries no substitute name (r20: the typed name is written)', async () => {
        (getFiles as jest.Mock).mockResolvedValue(dirOf([{ name: 'a.sql', isDir: false }, { name: 'f', isDir: true }]));
        expect(await resolveOverwrite('/', 'a.sql', () => Promise.resolve(true))).toEqual({ status: 'confirmed' });
        expect(await resolveOverwrite('/', 'A.sql', () => Promise.resolve(true))).toEqual({ status: 'confirmed' });
        const sAsk = jest.fn();
        expect(await resolveOverwrite('/', 'b.sql', sAsk)).toEqual({ status: 'none' });
        expect((await resolveOverwrite('/', 'f', sAsk)).status).toBe('folder');
        expect((await resolveOverwrite('/', 'F', sAsk)).status).toBe('folder');
        expect(sAsk).not.toHaveBeenCalled();
        // case-only: detected, and the question names the existing real file
        const sAskCase = jest.fn().mockResolvedValue(false);
        expect(await resolveOverwrite('/', 'A.SQL', sAskCase)).toEqual({ status: 'cancel' });
        expect(sAskCase).toHaveBeenCalledWith('a.sql');
        (getFiles as jest.Mock).mockResolvedValue({ status: 500, headers: {}, data: { success: false, reason: 'boom' } });
        expect(await resolveOverwrite('/', 'a.sql', sAsk)).toEqual({ status: 'failed', reason: 'boom' });
    });
    it('a missing folder → failed (a file POST does not create folders)', async () => {
        (getFiles as jest.Mock).mockResolvedValue(NOT_FOUND);
        expect(await resolveOverwrite('nope', 'a.sql', jest.fn())).toMatchObject({ status: 'failed', reason: "The folder '/nope/' does not exist." });
    });
});

describe('resolveNewFolder (r20 — plain mkdir)', () => {
    beforeEach(() => jest.clearAllMocks());
    it('blocks only the EXACT same name; a case-only difference goes to the server', async () => {
        (getFiles as jest.Mock).mockResolvedValue(dirOf([{ name: 'Dir', isDir: true }]));
        expect(await resolveNewFolder('/', 'Dir')).toEqual({ status: 'exists', conflict: { kind: 'exists', name: 'Dir' }, reason: "'Dir' already exists." });
        expect(await resolveNewFolder('/', 'dir')).toEqual({ status: 'none' });
        expect(await resolveNewFolder('/', 'other')).toEqual({ status: 'none' });
    });
    it('a missing parent → failed (mkdir does not create intermediate folders, measured)', async () => {
        (getFiles as jest.Mock).mockResolvedValue(NOT_FOUND);
        expect(await resolveNewFolder('/a/', 'b')).toMatchObject({ status: 'failed', reason: "Parent folder '/a/' does not exist." });
    });
});

describe('resolveCloneTarget (r14)', () => {
    beforeEach(() => jest.clearAllMocks());
    const sList = dirOf([{ name: 'Repo', isDir: true }, { name: 'x.sql', isDir: false }]);
    it('free name → none, no question', async () => {
        (getFiles as jest.Mock).mockResolvedValue(sList);
        const sAsk = jest.fn();
        expect(await resolveCloneTarget('/', 'other', sAsk)).toEqual({ status: 'none' });
        expect(sAsk).not.toHaveBeenCalled();
    });
    it('same-name folder (case-insensitive) → asks with the real name; confirm/cancel', async () => {
        (getFiles as jest.Mock).mockResolvedValue(sList);
        const sAsk = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
        expect(await resolveCloneTarget('/', 'repo', sAsk)).toEqual({ status: 'confirmed' });
        expect(await resolveCloneTarget('/', 'REPO', sAsk)).toEqual({ status: 'cancel' });
        expect(sAsk).toHaveBeenCalledWith('Repo');
    });
    it('same-name file → blocked; failed lookup → failed', async () => {
        (getFiles as jest.Mock).mockResolvedValue(sList);
        expect((await resolveCloneTarget('/', 'X.SQL', jest.fn())).status).toBe('file');
        (getFiles as jest.Mock).mockResolvedValue({ status: 500, headers: {}, data: { success: false, reason: 'boom' } });
        expect(await resolveCloneTarget('/', 'repo', jest.fn())).toEqual({ status: 'failed', reason: 'boom' });
    });
    it('a missing parent → none: the clone POST creates it (measured r20 L1: /a/b/edu with no /a → 200)', async () => {
        (getFiles as jest.Mock).mockResolvedValue(NOT_FOUND);
        const sAsk = jest.fn();
        expect(await resolveCloneTarget('/a/b/', 'edu', sAsk)).toEqual({ status: 'none' });
        expect(sAsk).not.toHaveBeenCalled();
    });
});

// r19: the server `?filter=*.sql` is case-sensitive (measured: `*.sql` drops `X.SQL`), so the type lists are
// fetched unfiltered and narrowed client-side, extension compared without case.
describe('keepTypeEntries (r19)', () => {
    const sChildren = [
        { name: 'sub', isDir: true, type: 'dir' },
        { name: 'X.SQL', isDir: false, type: '.SQL' },
        { name: 'x.Sql', isDir: false, type: '.Sql' },
        { name: 'x.sql', isDir: false, type: '.sql' },
        { name: 'x.tql', isDir: false, type: '.tql' },
        { name: 'sql', isDir: false, type: '' },
        { name: 'my.sql.bak', isDir: false, type: '.bak' },
    ];
    it('keeps X.SQL / x.Sql / x.sql for type sql, drops x.tql and non-sql names, keeps folders, keeps server order', () => {
        expect(keepTypeEntries(sChildren, 'sql').map((aC) => aC.name)).toEqual(['sub', 'X.SQL', 'x.Sql', 'x.sql']);
    });
    it('the type itself is compared without case and may carry a leading dot', () => {
        expect(keepTypeEntries(sChildren, 'SQL').map((aC) => aC.name)).toEqual(['sub', 'X.SQL', 'x.Sql', 'x.sql']);
        expect(keepTypeEntries(sChildren, '.sql').map((aC) => aC.name)).toEqual(['sub', 'X.SQL', 'x.Sql', 'x.sql']);
    });
    it('a folder is recognised by isDir or by type "dir", even with a dotted name', () => {
        expect(keepTypeEntries([{ name: 'v1.tql', isDir: true }, { name: 'd.x', type: 'dir' }] as any, 'sql').map((aC: any) => aC.name)).toEqual(['v1.tql', 'd.x']);
    });
    it('missing children → empty list', () => {
        expect(keepTypeEntries(undefined, 'sql')).toEqual([]);
        expect(keepTypeEntries(null, 'sql')).toEqual([]);
    });
});

describe('getTypedFileList (r19)', () => {
    beforeEach(() => jest.clearAllMocks());
    it('requests the folder WITHOUT ?filter= and returns the same response shape with narrowed children', async () => {
        (getFileList as jest.Mock).mockResolvedValue({
            success: true,
            reason: 'success',
            data: { isDir: true, name: 's', children: [{ name: 'sub', isDir: true, type: 'dir' }, { name: 'X.SQL', isDir: false }, { name: 'b.tql', isDir: false }] },
        });
        const sRes = await getTypedFileList('sql', 's');
        expect(getFileList).toHaveBeenCalledWith('', 's', '');
        expect(sRes).toEqual({
            success: true,
            reason: 'success',
            data: { isDir: true, name: 's', children: [{ name: 'sub', isDir: true, type: 'dir' }, { name: 'X.SQL', isDir: false }] },
        });
    });
    it('a failed response (no children) is returned untouched', async () => {
        const sFail = { success: false, reason: 'boom', data: null };
        (getFileList as jest.Mock).mockResolvedValue(sFail);
        expect(await getTypedFileList('sql', '')).toBe(sFail);
    });
});

it('typed listings forward the live cancellation predicate to authentication retries',async()=>{
    const canRead=jest.fn(()=>true);
    (getFileList as jest.Mock).mockResolvedValue({success:true,data:{children:[]}});
    await getTypedFileList('sql','/work/',canRead);
    expect(getFileList).toHaveBeenLastCalledWith('','/work/','',{canRetryFileRequest:canRead});
    (getFileList as jest.Mock).mockClear();canRead.mockReturnValue(false);
    expect(await getTypedFileList('sql','/work/',canRead)).toBeUndefined();expect(getFileList).not.toHaveBeenCalled();
});

it('translates locally detected folder errors while preserving identical server messages', async () => {
    await i18n.changeLanguage('ko');
    try {
        (getFiles as jest.Mock).mockResolvedValue(NOT_FOUND);
        const missing = await resolveOverwrite('/SQL/', 'x.sql', jest.fn());
        if (missing.status !== 'failed') throw new Error('expected failure');
        expect(localizeFileDecision(missing, i18n.t)).toBe("'/SQL/' 폴더가 없습니다.");
        (getFiles as jest.Mock).mockResolvedValue({ status: 500, headers: {}, data: { reason: "The folder '/SQL/' does not exist." } });
        const server = await resolveOverwrite('/SQL/', 'x.sql', jest.fn());
        if (server.status !== 'failed') throw new Error('expected failure');
        expect(localizeFileDecision(server, i18n.t)).toBe("The folder '/SQL/' does not exist.");
    } finally { await i18n.changeLanguage('en'); }
});

it('translates the local folder lookup fallback without translating a server message', async () => {
    await i18n.changeLanguage('ko');
    try {
        (getFiles as jest.Mock).mockResolvedValue(null);
        const fallback = await resolveOverwrite('/docs/', 'file.sql', jest.fn());
        expect(fallback).toEqual({ status: 'failed', reason: 'Failed to read the target folder.', local: { kind: 'lookup-failed', path: '/docs/' } });
        if (fallback.status !== 'failed') throw new Error('expected failure');
        expect(localizeFileDecision(fallback, i18n.t)).toBe('대상 폴더를 읽지 못했습니다.');
        (getFiles as jest.Mock).mockResolvedValue({ status: 500, headers: {}, data: { reason: 'Failed to read the target folder.' } });
        const server = await resolveOverwrite('/docs/', 'file.sql', jest.fn());
        expect(server).toEqual({ status: 'failed', reason: 'Failed to read the target folder.' });
    } finally { await i18n.changeLanguage('en'); }
});

it('translates only locally detected conflicts and preserves the original spelling', async () => {
    (getFiles as jest.Mock).mockResolvedValue(dirOf([{ name: 'Report.SQL', isDir: true }]));
    const conflict = await resolveOverwrite('/', 'report.sql', jest.fn());
    if (conflict.status !== 'folder') throw new Error('expected a folder');
    const t = i18n.getFixedT('ko');
    expect(localizeFileDecision(conflict, t)).toBe("'Report.SQL' 이름의 폴더가 이미 있습니다.");
    expect(localizeFileDecision({ status: 'folder', reason: conflict.reason }, t)).toBe(conflict.reason);
});

it('keeps a folder creation fallback distinct from an identical server reason', async () => {
    (getFiles as jest.Mock).mockResolvedValue(NOT_FOUND);
    const reason = "Failed to create the folder '/docs/'.";
    (postFileList as jest.Mock).mockResolvedValueOnce({ success: false, reason: '' }).mockResolvedValueOnce({ success: false, reason });
    const local = await ensureFolderPath('/docs');
    const external = await ensureFolderPath('/docs');
    if (local.ok || external.ok) throw new Error('expected failures');
    const t = i18n.getFixedT('ko');
    expect(localizeFileDecision({ status: 'failed', ...local }, t)).toBe("'/docs/' 폴더를 만들지 못했습니다.");
    expect(localizeFileDecision({ status: 'failed', ...external }, t)).toBe(reason);
});

it('localizes tracked folder and target file identification fallbacks while keeping server reasons raw', async () => {
    const { resolveTrackedOverwrite } = await import('./fileTargetInspection');
    const t = i18n.getFixedT('ko');

    (getFiles as jest.Mock)
        .mockResolvedValueOnce(dirOf([]))
        .mockResolvedValueOnce(dirOf([]));
    const missingFolder = await resolveTrackedOverwrite('/Team/', 'a.sql', jest.fn());
    expect(missingFolder.status).toBe('failed');
    if (missingFolder.status === 'failed') {
        expect(localizeFileDecision(missingFolder, t)).toBe("'/Team/' 폴더를 확인하지 못했습니다.");
    }

    (getFiles as jest.Mock)
        .mockResolvedValueOnce(dirOf([{ name: 'REPORT.SQL', isDir: false }]))
        .mockResolvedValueOnce({ status: 500, headers: {}, data: {} });
    const fileFallback = await resolveTrackedOverwrite('/', 'report.sql', jest.fn());
    expect(fileFallback.status).toBe('failed');
    if (fileFallback.status === 'failed') {
        expect(localizeFileDecision(fileFallback, t)).toBe('대상 파일을 확인하지 못했습니다.');
    }

    (getFiles as jest.Mock)
        .mockResolvedValueOnce(dirOf([{ name: 'REPORT.SQL', isDir: false }]))
        .mockResolvedValueOnce({ status: 500, headers: {}, data: { reason: 'Failed to identify the target file.' } });
    const serverReason = await resolveTrackedOverwrite('/', 'report.sql', jest.fn());
    expect(serverReason.status).toBe('failed');
    if (serverReason.status === 'failed') {
        expect(localizeFileDecision(serverReason, t)).toBe('Failed to identify the target file.');
    }
});
