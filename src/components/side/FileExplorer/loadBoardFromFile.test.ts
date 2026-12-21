import { AxiosError } from 'axios';
import i18n from '@/i18n';
import { loadBoardFromFile, localizeLoadedBoardError } from './loadBoardFromFile';
import { getFiles } from '@/api/repository/fileTree';
import { createBlockedFileResult, createCancelledFileResult } from '@/api/repository/fileWriteQueue';
import { EXTENSION_SET } from '@/utils/constants';
import { isBoardContentSaved } from '@/utils/boardSaveStatus';
import { applyBoardSaveResult, getBoardSaveData } from '@/utils/boardSaveResult';

jest.mock('@/api/repository/fileTree', () => ({
    getFiles: jest.fn(),
}));

const open = (aName: string, aContent: unknown) => {
    (getFiles as jest.Mock).mockResolvedValue(aContent);
    return loadBoardFromFile({ name: aName, path: '/d/' }, 'board-1');
};

it('keeps an identical server reason intact and distinguishes cancellation from a blocked open', async () => {
    const blocked = createBlockedFileResult();
    const server = await open('server.sql', { ...blocked });
    const cancelled = await loadBoardFromFile({ path: '/d/', name: 'cancelled.sql' }, 'tab', async () => createCancelledFileResult());
    if (server.error === undefined || cancelled.error === undefined) throw new Error('expected failed opens');
    expect(server.blocked).toBeFalsy();
    expect(localizeLoadedBoardError(server, i18n.getFixedT('ko'))).toBe(blocked.reason);
    expect(cancelled.blocked).toBe(true);
    expect(localizeLoadedBoardError(cancelled, i18n.getFixedT('ko'))).toBe('작업 중인 탭이나 로그인 상태가 바뀌어 파일 작업을 취소했습니다.');
    expect(localizeLoadedBoardError(cancelled, i18n.getFixedT('ko'))).not.toContain('이전 파일 작업');
});

describe('loadBoardFromFile — corrupt boards', () => {
    beforeEach(() => jest.clearAllMocks());

    it('translates a local TAZ version error but keeps an identical server response', async () => {
        const message = 'Unsupported TagAnalyzer .taz version: "3.0.0"';
        const local = await open('UPPER.TAZ', '{"version":"3.0.0","panels":[]}');
        const server = await open('UPPER.TAZ', { reason: message });
        if (!local.error || !server.error) throw new Error('expected errors');
        try {
            await i18n.changeLanguage('ko');
            expect(localizeLoadedBoardError(local, i18n.t.bind(i18n))).toBe('지원하지 않는 Tag Analyzer .taz 버전: "3.0.0"');
            expect(localizeLoadedBoardError(server, i18n.t.bind(i18n))).toBe(message);
            expect(local.error).toBe(message);
            expect(getFiles).toHaveBeenCalledWith('/d/UPPER.TAZ', { rawText: true });
        } finally { await i18n.changeLanguage('en'); }
    });

    it('returns {error} for a broken .dsh instead of throwing', async () => {
        const sOut = await open('x.dsh', '{broken');
        expect(sOut.error).toEqual(expect.any(String));
        expect(sOut.board).toBeUndefined();
    });

    it('returns {error} for a broken .wrk instead of throwing', async () => {
        const sOut = await open('x.wrk', '{broken');
        expect(sOut.error).toEqual(expect.any(String));
    });

    it('rejects a {} .wrk (parses, but no data array)', async () => {
        const sOut = await open('x.wrk', '{}');
        expect(sOut.error).toEqual(expect.any(String));
    });

    it('rejects a .dsh without dashboard', async () => {
        const sOut = await open('x.dsh', '{"name":"n"}');
        expect(sOut.error).toEqual(expect.any(String));
    });

    it('marks content errors as invalid (exists but damaged), not as missing', async () => {
        for (const [sName, sText] of [
            ['x.dsh', '{broken'],
            ['x.wrk', '{broken'],
            ['x.wrk', '{}'],
            ['x.dsh', '{"name":"n"}'],
            ['x.taz', '{broken'],
        ]) {
            const sOut: any = await open(sName, sText);
            expect(sOut.invalid).toBe(true);
            expect(sOut.transport).toBeUndefined();
        }
    });

    it('a server "not found" is neither invalid nor transport', async () => {
        const sOut: any = await open('gone.dsh', { status: 404, headers: {}, data: { success: false, reason: 'not found' } });
        expect(sOut.error).toBe('not found');
        expect(sOut.invalid).toBeUndefined();
    });

    it('opens a valid .dsh as a board', async () => {
        const sOut = await open('ok.dsh', JSON.stringify({ dashboard: { panels: [], timeRange: { start: 'now-1h', end: 'now', refresh: 'Off' } } }));
        expect(sOut.error).toBeUndefined();
        expect(sOut.board).toMatchObject({ id: 'board-1', name: 'ok.dsh', type: 'dsh', path: '/d/' });
    });

    it('keeps the original dashboard baseline, repairs a private copy and ignores legacy tab fields', async () => {
        const dashboard = { title: 'Original', panels: [{ id: 'kept', type: 'future', custom: 7 }] };
        const raw = JSON.stringify({ id: 'old', type: 'sql', name: 'old.sql', path: '/old/', code: 'stale', savedCode: 'stale', sheet: [], injected: true, dashboard });
        const { board } = await open('File.2.DSH', raw);
        expect(board).toMatchObject({ id: 'board-1', name: 'File.2.DSH', type: 'dsh', path: '/d/', savedCode: JSON.stringify(dashboard) });
        expect(board.code).not.toBe('stale');
        expect(board).not.toHaveProperty('sheet');
        expect(board).not.toHaveProperty('injected');
        expect(board.dashboard).toMatchObject({ ...dashboard, variables: [], timeRange: { refresh: 'Off' } });
        expect(isBoardContentSaved(board)).toBe(false);

        const submitted = getBoardSaveData(board);
        expect(submitted).toStrictEqual({ dashboard: board.dashboard });
        const saved = applyBoardSaveResult(board, 'dsh', submitted);
        expect(saved.savedCode).toBe(JSON.stringify(submitted.dashboard));
        expect(isBoardContentSaved(saved)).toBe(true);
        const reopened = await open('File.2.DSH', JSON.stringify(submitted));
        expect(reopened.board.dashboard).toEqual(saved.dashboard);
        expect(isBoardContentSaved(reopened.board)).toBe(true);
    });

    it('opens a valid .wrk as a board', async () => {
        const sOut = await open('ok.wrk', JSON.stringify({ data: [{ type: 'mrk', contents: '' }] }));
        expect(sOut.error).toBeUndefined();
        expect(sOut.board).toMatchObject({ name: 'ok.wrk', type: 'wrk' });
    });

    it('keeps empty .wrk data as [] and preserves original chat cell regardless of experiment mode', async () => {
        const prev = localStorage.getItem('experimentMode');
        try {
            for (const mode of ['false', 'true']) {
                localStorage.setItem('experimentMode', mode);
                const emptyRes = await open('empty.wrk', JSON.stringify({ data: [] }));
                expect(emptyRes.error).toBeUndefined();
                expect(emptyRes.board.sheet).toEqual([]);
                expect(emptyRes.board.savedCode).toBe('[]');
                expect(isBoardContentSaved(emptyRes.board)).toBe(true);

                const chatRaw = { data: [{ type: 'chat', contents: 'keep-me' }] };
                const chatRes = await open('chat.wrk', JSON.stringify(chatRaw));
                expect(chatRes.error).toBeUndefined();
                expect(chatRes.board.sheet).toEqual([{ type: 'chat', contents: 'keep-me' }]);
                expect(isBoardContentSaved(chatRes.board)).toBe(true);
            }
        } finally {
            if (prev === null) localStorage.removeItem('experimentMode');
            else localStorage.setItem('experimentMode', prev);
        }
    });

    it('requests the encoded-ready raw path', async () => {
        await open('a.sql', 'SELECT 1');
        expect(getFiles).toHaveBeenCalledWith('/d/a.sql', { rawText: true });
    });
});

// r17/r18: URL download now accepts py/sh/ipynb/htm/mjs/markdown/apng/avif/tiff (SERVER_FILE_EXTENSIONS). Clicking such a file in the explorer
// goes onSelect → loadBoardFromFile → a tab whose type is the extension. None of them is in EXTENSION_SET, so
// MainContent.checkExtension routes them to UnknownExtension (read-only Monaco; objects are JSON.stringified).
describe('loadBoardFromFile — server-only extensions (download set)', () => {
    beforeEach(() => jest.clearAllMocks());

    it.each([
        ['x.py', 'print(1)\n'],
        ['x.sh', '#!/bin/sh\necho hi\n'],
        ['x.htm', '<p>hi</p>'],
        ['x.mjs', 'export const a = 1;\n'],
        ['r.markdown', '# hi\n'],
        // not in IMAGE_EXTENSION_LIST: fetched without responseType arraybuffer, shown read-only like any unknown file
        ['a.apng', '\u0089PNG'],
        ['x.avif', 'ftypavif'],
        ['scan.tiff', 'II*\u0000'],
        // axios parses a JSON body (no raw-text override for .ipynb in the interceptor) → an object arrives
        ['x.ipynb', { cells: [], metadata: {}, nbformat: 4, nbformat_minor: 5 }],
    ])('%s opens as an unknown-extension tab without throwing', async (aName, aContent) => {
        const sOut = await open(aName, aContent);
        expect(sOut.error).toBeUndefined();
        const sExt = aName.split('.').at(-1) as string;
        expect(sOut.board).toMatchObject({ id: 'board-1', name: aName, path: '/d/', type: sExt, code: aContent });
        expect(EXTENSION_SET.has(sExt)).toBe(false);
    });
});

// #1553: a tab shows the file's own text. Parsing it into an object first meant serializing it back,
// which lost the file's layout and overflowed the call stack on a deeply nested document.
describe('loadBoardFromFile — file text as stored', () => {
    beforeEach(() => jest.clearAllMocks());

    it('asks for the body as raw text', async () => {
        await open('x.json', '{}');
        expect(getFiles).toHaveBeenCalledWith('/d/x.json', { rawText: true });
    });

    it('opens a .json with its own layout untouched', async () => {
        const sText = '{\n  "a": [ 1.0, 2 ],\n\t"b": {}\n}\n';
        const sOut = await open('x.json', sText);
        expect(sOut.board).toMatchObject({ code: sText, savedCode: sText, type: 'json' });
    });

    it('opens a deeply nested .json as its text', async () => {
        const sText = '['.repeat(8000) + ']'.repeat(8000);
        const sOut = await open('deep.json', sText);
        expect(sOut.board?.code).toBe(sText);
    });
});

it('publishes once per actual tab and path, keeping the original read time even across repeated acknowledgements', async () => {
    const { publishLoadedBoard, queueFileWrite, isFileSnapshotCurrent } = await import('@/api/repository/fileWriteQueue');
    const { applyFileReadResult } = await import('@/utils/boardSaveResult');
    const { rememberFileIdentity } = await import('@/utils/fileIdentity');
    const loaded = await open('report.sql', 'old bytes');
    if (loaded.error !== undefined) throw Error(loaded.error);
    expect(loaded.board).not.toHaveProperty('savedBaseline');
    await queueFileWrite('/d/report.sql', async () => ({success: true}));
    rememberFileIdentity('/d/REPORT.sql', '/d/report.sql');
    const board = publishLoadedBoard(loaded);
    expect(loaded.board).not.toHaveProperty('savedBaseline');
    const peer = { ...board, id: 'peer', name: 'REPORT.sql' };
    const boards = applyFileReadResult([board, peer], loaded.board, loaded.observation);
    const repeated = applyFileReadResult(boards, loaded.board, loaded.observation);
    expect(boards[0]).toBe(board);
    expect(boards[1]).not.toBe(peer);
    for (const [index, item] of boards.entries()) {
        expect(item.savedBaseline).toEqual({
            status: 'confirmed', value: 'old bytes', ...loaded.observation,
            fileRef: { path: '/d/', name: index === 0 ? 'report.sql' : 'REPORT.sql' },
        });
        expect(repeated[index]).toBe(item);
        expect(isFileSnapshotCurrent(item, item.path + item.name)).toBe(false);
    }
});

it('translates only local board-shape failures and preserves server reasons', async () => {
    await i18n.changeLanguage('ko');
    try {
        const badDashboard = await open('x.dsh', '{"name":"SQL"}');
        const badWorksheet = await open('x.wrk', '{}');
        const server = await open('x.dsh', { status: 500, headers: {}, data: { reason: 'Not a dashboard file: "dashboard" is missing.' } });
        if (badDashboard.error === undefined || badWorksheet.error === undefined || server.error === undefined) throw new Error('expected failures');
        expect(localizeLoadedBoardError(badDashboard, i18n.t)).toBe('Dashboard 파일이 아닙니다: "dashboard" 항목이 없습니다.');
        expect(localizeLoadedBoardError(badWorksheet, i18n.t)).toBe('Worksheet 파일이 아닙니다: "data" 항목이 없습니다.');
        expect(localizeLoadedBoardError(server, i18n.t)).toBe('Not a dashboard file: "dashboard" is missing.');
        expect((await open('x.sql', 'SELECT * FROM TAG')).board.code).toBe('SELECT * FROM TAG');
    } finally { await i18n.changeLanguage('en'); }
});

it('translates only a missing error reason and keeps an identical server reason untouched', async () => {
    await i18n.changeLanguage('ko');
    try {
        const fallback = await open('x.sql', { status: 500, headers: {}, data: {} });
        const server = await open('x.sql', { status: 500, headers: {}, data: { reason: 'Unknown error' } });
        if (fallback.error === undefined || server.error === undefined) throw new Error('expected failures');
        expect(localizeLoadedBoardError(fallback, i18n.t)).toBe('알 수 없는 오류');
        expect(localizeLoadedBoardError(server, i18n.t)).toBe('Unknown error');
    } finally { await i18n.changeLanguage('en'); }
});

it('keeps a local board structure error distinct from the same server text', async () => {
    const local = await open('x.TAZ', 'null');
    const server = await open('x.TAZ', { reason: 'Invalid TagAnalyzer .taz board structure.' });
    if (local.error === undefined || server.error === undefined) throw new Error('expected failures');
    expect(local.tazError).toEqual({ key: 'board' });
    expect(localizeLoadedBoardError(local, i18n.getFixedT('ko'))).toBe('Tag Analyzer .taz 보드 구조가 올바르지 않습니다.');
    expect(localizeLoadedBoardError(server, i18n.getFixedT('ko'))).toBe(server.error);
});

it('keeps the server reason when an HTTP failure on an image path returns bytes, and localizes empty reasons', async () => {
    const reason = 'Failed to open the file.';
    const data = new TextEncoder().encode(JSON.stringify({ success: false, reason })).buffer;
    const failed = await open('x.png', { status: 404, headers: {}, data });
    if (failed.error === undefined) throw new Error('expected a server error');
    expect(localizeLoadedBoardError(failed, i18n.getFixedT('ko'))).toBe(reason);

    const emptyData = new TextEncoder().encode(JSON.stringify({ success: false, reason: '' })).buffer;
    const emptyFailed = await open('x.png', { status: 404, headers: {}, data: emptyData });
    if (emptyFailed.error === undefined) throw new Error('expected an unknown error');
    expect(emptyFailed.code).toBe('unknown-error');
    expect(localizeLoadedBoardError(emptyFailed, i18n.getFixedT('ko'))).toBe('알 수 없는 오류');
    expect(localizeLoadedBoardError(emptyFailed, i18n.getFixedT('en'))).toBe('Unknown error');

    const literalUnknown = new TextEncoder().encode(JSON.stringify({ success: false, reason: 'Unknown error' })).buffer;
    const literalFailed = await open('x.png', { status: 404, headers: {}, data: literalUnknown });
    if (literalFailed.error === undefined) throw new Error('expected a literal server error');
    expect(literalFailed.code).toBeUndefined();
    expect(localizeLoadedBoardError(literalFailed, i18n.getFixedT('ko'))).toBe('Unknown error');
});

it('translates only the missing transport message and preserves the transport flag', async () => {
    const fallback = await open('gap-03.SQL', new AxiosError('', 'ERR_NETWORK'));
    const network = await open('gap-03.SQL', new AxiosError('Failed to open the file.', 'ERR_NETWORK'));
    if (fallback.error === undefined || network.error === undefined) throw new Error('expected transport failures');
    expect(fallback).toMatchObject({ transport: true, code: 'open-failed' });
    expect(localizeLoadedBoardError(fallback, i18n.getFixedT('ko'))).toBe('파일을 열지 못했습니다.');
    expect(network.transport).toBe(true);
    expect(localizeLoadedBoardError(network, i18n.getFixedT('ko'))).toBe('Failed to open the file.');
});

it('distinguishes a damaged panel list from a missing dashboard', async () => {
    const damaged = await open('x.DSH', '{"dashboard":{"panels":{}}}');
    if (damaged.error === undefined) throw new Error('expected a damaged file');
    expect(damaged).toMatchObject({ invalid: true, code: 'dashboard-shape' });
    const message = 'Not a dashboard file: "panels" is not a list.';
    expect(localizeLoadedBoardError(damaged, i18n.getFixedT('en'))).toBe(message);
    expect(localizeLoadedBoardError(damaged, i18n.getFixedT('ko'))).toBe('Dashboard 파일이 아닙니다: "panels" 항목은 목록이어야 합니다.');
    const server = await open('x.DSH', { status: 400, headers: {}, data: { reason: message } });
    if (server.error === undefined) throw new Error('expected a server error');
    expect(localizeLoadedBoardError(server, i18n.getFixedT('ko'))).toBe(message);
});

it.each(['x.DSH', 'x.WRK', 'x.TAZ'])('localizes invalid JSON parse failures for %s while keeping an identical server HTTP error verbatim', async (name) => {
    const local = await open(name, '{broken');
    if (local.error === undefined) throw new Error('expected local JSON error');
    const server = await open(name, { status: 400, headers: {}, data: { reason: local.error } });
    if (server.error === undefined) throw new Error('expected server error');
    expect(local).toMatchObject({ invalid: true, code: 'invalid-json' });
    expect(localizeLoadedBoardError(local, i18n.getFixedT('ko'))).toBe(`올바르지 않은 파일입니다: ${local.error}`);
    expect(localizeLoadedBoardError(server, i18n.getFixedT('ko'))).toBe(local.error);
});
