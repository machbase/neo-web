// newTabStorage builds its own GET /api/files URL; it goes through the shared builder (issue-1544 r5).
import i18n from '@/i18n';
import { invalidateRequestSession } from '@/api/core/requestSession';
import { createBlockedFileResult, createCancelledFileResult } from '@/api/repository/fileWriteQueue';
import { localizeNewTabFailure, NEW_TAB_DIR, readJsonFile, writeJsonFile } from './newTabStorage';
import request from '@/api/core';
import { postFileList } from '@/api/repository/api';
import { getFiles } from '@/api/repository/fileTree';

jest.mock('@/api/core', () => ({
    __esModule: true,
    default: jest.fn(() => Promise.resolve('{"v":1}')),
}));
jest.mock('@/api/repository/api', () => ({ getFileList: jest.fn(), postFileList: jest.fn() }));
jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn() }));

describe('newTabStorage readJsonFile url', () => {
    beforeEach(() => (request as unknown as jest.Mock).mockClear());

    it('reads from the hidden new-tab folder', async () => {
        const sOut = await readJsonFile('layout.A.json');
        expect((request as unknown as jest.Mock).mock.calls[0][0]).toEqual({ method: 'GET', url: `/api/files${NEW_TAB_DIR}/layout.A.json` });
        expect(sOut).toEqual({ status: 'ok', data: { v: 1 } });
    });
    it('segment-encodes the file name', async () => {
        await readJsonFile('a b#?.json');
        expect((request as unknown as jest.Mock).mock.calls[0][0].url).toBe('/api/files/.neo-web/new-tab/a%20b%23%3F.json');
    });
});

describe('newTabStorage writeJsonFile (#1572)', () => {
    const FILE_POST = [expect.any(String), NEW_TAB_DIR, 'layout.A.json'];
    const fail = (aReason: string) => ({ status: 500, headers: {}, config: {}, data: { success: false, reason: aReason } });
    const mockPost = postFileList as unknown as jest.Mock;
    // A small server: `aFolders` exist, a file write needs NEW_TAB_DIR, and it fails with `aError` when that is missing.
    const serve = (aFolders: string[], aError: string, aMkdir?: () => unknown) => {
        (getFiles as jest.Mock).mockImplementation(async (aPath: string) =>
            aFolders.includes(aPath.replace(/\/$/, ''))
                ? { success: true, data: { isDir: true, children: [] } }
                : { status: 404, headers: {}, config: {}, data: { success: false, reason: 'not found' } });
        mockPost.mockImplementation(async (aData: unknown, aParent: string, aName: string) => {
            if (aData !== undefined) return aFolders.includes(aParent) ? { success: true } : fail(aError);
            if (aMkdir) return aMkdir();
            aFolders.push(aParent === '/' ? `/${aName}` : `${aParent}/${aName}`);
            return { success: true };
        });
    };
    beforeEach(() => jest.resetAllMocks());

    it.each([
        ['Windows', 'open C:\\x\\layout.A.json: The system cannot find the path specified.'],
        ['macOS/Linux', 'open /x/layout.A.json: no such file or directory'],
        ['an unknown wording', 'le dossier est introuvable'],
    ])('creates the missing folders and saves again on %s error text', async (_aName, aError) => {
        serve([], aError);
        expect(await writeJsonFile('layout.A.json', { v: 1 })).toEqual({ ok: true });
        expect(mockPost.mock.calls).toEqual([FILE_POST, [undefined, '/', '.neo-web'], [undefined, '/.neo-web', 'new-tab'], FILE_POST]);
    });
    it('creates only new-tab when .neo-web is already there', async () => {
        serve(['/.neo-web'], 'The system cannot find the path specified.');
        expect(await writeJsonFile('layout.A.json', { v: 1 })).toEqual({ ok: true });
        expect(mockPost.mock.calls).toEqual([FILE_POST, [undefined, '/.neo-web', 'new-tab'], FILE_POST]);
    });
    it('makes one POST and no lookup when the folder is there', async () => {
        serve(['/.neo-web', NEW_TAB_DIR], 'unused');
        expect(await writeJsonFile('layout.A.json', { v: 1 })).toEqual({ ok: true });
        expect(mockPost).toHaveBeenCalledTimes(1);
        expect(getFiles).not.toHaveBeenCalled();
    });
    it.each(['permission denied', 'open /x: no such file or directory'])('does not retry when the folder exists and the write fails with "%s"', async (aError) => {
        serve(['/.neo-web', NEW_TAB_DIR], 'unused');
        mockPost.mockResolvedValue(fail(aError));
        expect(await writeJsonFile('layout.A.json', { v: 1 })).toEqual({ ok: false, reason: aError });
        expect(mockPost).toHaveBeenCalledTimes(1);
    });
    it('reports why the folder could not be created, without saving again', async () => {
        serve([], 'The system cannot find the path specified.', () => fail('Access is denied.'));
        expect(await writeJsonFile('layout.A.json', { v: 1 })).toEqual({ ok: false, reason: 'Access is denied.' });
        expect(mockPost.mock.calls).toEqual([FILE_POST, [undefined, '/', '.neo-web']]);
    });
    it('translates only local folder failures when showing a failed save', async () => {
        const reason = 'Failed to read the target folder.';
        const missing = { status: 404, headers: {}, data: { success: false, reason: 'not found' } };
        mockPost.mockResolvedValue(fail('write failed'));
        (getFiles as jest.Mock).mockResolvedValueOnce(missing).mockResolvedValueOnce(null)
            .mockResolvedValueOnce(missing).mockResolvedValueOnce(fail(reason));
        const local = await writeJsonFile('layout.A.json', { v: 1 });
        const server = await writeJsonFile('layout.A.json', { v: 1 });
        if (local.ok || server.ok) throw new Error('expected two save failures');
        expect(local.reason).toBe(reason);
        expect(localizeNewTabFailure(local, i18n.getFixedT('ko'))).toBe('대상 폴더를 읽지 못했습니다.');
        expect(localizeNewTabFailure(server, i18n.getFixedT('ko'))).toBe(reason);
        expect(mockPost.mock.calls).toEqual([FILE_POST, FILE_POST]);
    });
    it('keeps the save error when the folder lookup itself fails', async () => {
        (getFiles as jest.Mock).mockResolvedValue(fail('lookup failed'));
        mockPost.mockResolvedValue(fail('write failed'));
        expect(await writeJsonFile('layout.A.json', { v: 1 })).toEqual({ ok: false, reason: 'write failed' });
        expect(mockPost).toHaveBeenCalledTimes(1);
    });

    it('rejects an empty-reason 500 on the first POST and never rewrites an existing directory', async () => {
        serve(['/.neo-web', NEW_TAB_DIR], '');
        mockPost.mockResolvedValue(fail(''));
        const saved = await writeJsonFile('layout.A.json', { v: 1 });
        expect(saved).toMatchObject({ ok: false, localUnknown: true });
        expect(mockPost.mock.calls).toEqual([FILE_POST]);
        expect(getFiles).toHaveBeenCalledTimes(1);
    });

    it.each(['missing directory', ''])('rejects an empty-reason 500 on the one retry after a 500 with reason %j', async firstReason => {
        const folders: string[] = [];
        serve(folders, '');
        const post = mockPost.getMockImplementation()!;
        mockPost.mockResolvedValueOnce(fail(firstReason)).mockImplementation((data, parent, name) => data === undefined ? post(data, parent, name) : fail(''));
        expect(await writeJsonFile('layout.A.json', { v: 1 })).toMatchObject({ ok: false, localUnknown: true });
        expect(mockPost.mock.calls).toEqual([FILE_POST, [undefined, '/', '.neo-web'], [undefined, '/.neo-web', 'new-tab'], FILE_POST]);
        expect(folders).toEqual(['/.neo-web', NEW_TAB_DIR]);
    });

    it.each([{}, { status: 200, headers: {}, data: {} }, { success: 'true' }, { reason: '' }, 'OK'])(
        'requires explicit success even when the response looks readable %#', async response => {
            serve([], 'missing');
            mockPost.mockResolvedValue(response);
            expect(await writeJsonFile('layout.A.json', {})).toMatchObject({ ok: false });
            expect(mockPost).toHaveBeenCalledTimes(1);
        }
    );

    it('keeps a server diagnostic when a 200 response has no write acknowledgement', async () => {
        mockPost.mockResolvedValue({ status: 200, headers: {}, data: { success: false, reason: 'read-only' } });
        expect(await writeJsonFile('layout.A.json', {})).toEqual({ ok: false, reason: 'read-only' });
        expect(getFiles).not.toHaveBeenCalled();
    });

    it('does not continue or report a folder failure after mkdir is cancelled', async () => {
        serve([], '', () => createCancelledFileResult());
        expect(await writeJsonFile('layout.A.json', {})).toMatchObject({ ok: false, cancelled: true });
        expect(mockPost.mock.calls).toEqual([FILE_POST, [undefined, '/', '.neo-web']]);
    });

    it.each([
        { status: 200, headers: {}, data: { success: true } },
        { status: 200, headers: {}, message: 'read-only', data: { success: true } },
        { success: 0, status: 200, headers: {}, message: 'read-only', data: { success: true } },
        { reason: 'read-only', data: { success: true } },
        { success: false, reason: 'read-only', headers: {}, status: 200, data: { success: true } },
    ])('rejects non-success payloads carrying nested data.success %#', async response => {
        serve(['/.neo-web', NEW_TAB_DIR], 'read-only');
        mockPost.mockResolvedValueOnce(response);
        expect(await writeJsonFile('layout.A.json', {})).toMatchObject({ ok: false });
        expect(mockPost).toHaveBeenCalledTimes(1);
    });

    it.each([
        { success: false, data: { reason: 'Quota reached {{group}} 원문' } },
        { success: false, message: 'Quota reached {{group}} 원문' },
        { success: false, reason: 'Failed', data: { reason: 'Quota reached {{group}} 원문' } },
        { success: false, reason: '   ', data: { reason: 'Quota reached {{group}} 원문' } },
    ])('preserves specific data.reason over generic or blank outer reason on 200 failure %#', async response => {
        serve(['/.neo-web', NEW_TAB_DIR], 'unused');
        mockPost.mockResolvedValueOnce(response);
        const result = await writeJsonFile('layout.A.json', {});
        expect(result).toEqual({ ok: false, reason: 'Quota reached {{group}} 원문' });
        expect(localizeNewTabFailure(result as any, i18n.getFixedT('ko'))).toBe('Quota reached {{group}} 원문');
    });

    it('only translates local save blocks and keeps the layout and the identical server reason intact', async () => {
        serve(['/.neo-web', NEW_TAB_DIR], 'unused');
        const blocked = createBlockedFileResult();
        const layout = { v: 1 };
        mockPost.mockResolvedValueOnce(blocked).mockResolvedValueOnce({ ...blocked });
        const local = await writeJsonFile('layout.A.json', layout);
        expect(getFiles).not.toHaveBeenCalled();
        const server = await writeJsonFile('layout.A.json', layout);
        if (local.ok || server.ok) throw new Error('expected two save failures');
        expect(localizeNewTabFailure(server, i18n.getFixedT('ko'))).toBe(blocked.reason);
        expect(localizeNewTabFailure(local, i18n.getFixedT('ko'))).toBe('이전 저장 요청의 처리 결과를 확인할 수 없습니다.');
        expect(localizeNewTabFailure(local, i18n.getFixedT('en'))).toBe('The earlier save has not been confirmed.');
        expect(mockPost.mock.calls).toEqual([FILE_POST, FILE_POST]);
        expect(layout).toEqual({ v: 1 });
    });

    it('does not hide a server error when the server payload contains a spoofed fileOperationCancelled field', async () => {
        serve(['/.neo-web', NEW_TAB_DIR], 'read-only');
        mockPost.mockResolvedValueOnce({ success: false, reason: 'read-only', fileOperationCancelled: true });
        const result = await writeJsonFile('layout.A.json', {});
        expect(result).toEqual({ ok: false, reason: 'read-only' });
        expect('cancelled' in result && result.cancelled).toBeFalsy();
    });

    it.each([
        () => createCancelledFileResult('cancelled'),
        () => createBlockedFileResult('blocked'),
        () => ({ isAxiosError: true, message: 'network error' }),
        () => ({ status: 502, headers: {}, data: { success: false, reason: 'gateway error' } }),
    ])('never retries a cancelled, blocked or unconfirmed operation %#', async makeResponse => {
        serve([], 'missing');
        mockPost.mockResolvedValueOnce(makeResponse());
        expect(await writeJsonFile('layout.A.json', {})).toMatchObject({ ok: false });
        expect(mockPost).toHaveBeenCalledTimes(1);
        expect(getFiles).not.toHaveBeenCalled();
    });

    it.each(['lookup', 'parent', 'leaf'])('stops subsequent writes when the login changes at %s', async stage => {
        const folders: string[] = [];
        serve(folders, 'missing');
        const post = mockPost.getMockImplementation()!;
        const lookup = (getFiles as jest.Mock).getMockImplementation()!;
        (getFiles as jest.Mock).mockImplementation(async path => {
            const response = await lookup(path);
            if (stage === 'lookup') invalidateRequestSession();
            return response;
        });
        mockPost.mockImplementation(async (data, parent, name) => {
            const response = await post(data, parent, name);
            if (data === undefined && stage === (parent === '/' ? 'parent' : 'leaf')) invalidateRequestSession();
            return response;
        });
        expect(await writeJsonFile('layout.A.json', {})).toMatchObject({ ok: false });
        expect(mockPost).toHaveBeenCalledTimes(stage === 'lookup' ? 1 : stage === 'parent' ? 2 : 3);
    });
});
