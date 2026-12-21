import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { useTabBoards, type GBoardListType } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import request from '@/api/core';
import { hasPendingBoardSave, hasPendingFileWrite, isFileStateUnconfirmed } from '@/api/repository/fileWriteQueue';
import * as codec from '@/features/tabs/codecs/tazCodec';
import { saveBoardFile } from '@/utils/boardFileSave';
import { rememberFileIdentity } from '@/utils/fileIdentity';
import { useBoardSave } from '../board/useBoardSave';
import { loadTazBoard } from '../persistence/tazDocumentService';
import { useTagAnalyzerAppState } from './useTagAnalyzerAppState';

jest.mock('@/api/core', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../api/tableMetadataApi', () => ({ tableMetadataApi: { fetchRollupMetadata: jest.fn().mockResolvedValue({}) } }));
jest.mock('@/design-system/components/Toast', () => ({ Toast: { error: jest.fn(), warning: jest.fn() } }));
const http = jest.mocked(request);

beforeEach(() => {
    http.mockReset().mockResolvedValue({ success: true });
    for (const path of ['/a.taz', '/b.TAZ']) rememberFileIdentity(path, path);
});
afterEach(() => jest.restoreAllMocks());

it('clears a pending board save without POST or uncertainty if TAZ encoding fails', async () => {
    const board = loadTazBoard({ id: 'file', panels: [] }, 'tab', 'a.taz', '/');
    const before = structuredClone(board);
    const onSuccess = jest.fn(), onUncertain = jest.fn();
    let pendingAtEncode = false;
    jest.spyOn(codec, 'encodeTaz').mockImplementation(() => {
        pendingAtEncode = hasPendingBoardSave(board.id);
        throw new Error('Cannot encode');
    });
    expect(await saveBoardFile({ board, onSuccess, onUncertain })).toBe(false);
    expect(pendingAtEncode).toBe(true);
    expect(http).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onUncertain).not.toHaveBeenCalled();
    expect(hasPendingBoardSave(board.id)).toBe(false);
    expect(hasPendingFileWrite('/a.taz')).toBe(false);
    expect(board).toEqual(before);
});

it.each([false, true])('a 504 only invalidates the destination baseline (Save As=%s)', async saveAs => {
    const source = loadTazBoard({ id: 'doc-a', version: '2.1.0', panels: [] }, 'tab-a', 'a.taz', '/');
    const destination = {
        ...loadTazBoard({ id: 'doc-b', version: '2.0.4', panels: [] }, 'tab-b', 'b.TAZ', '/'),
        boardTimeRange: { start: 'now-4h', end: 'now' }, code: 'keep',
    };
    const boards = [source, destination];
    const target = saveAs ? destination : source;
    const wrapper = ({ children }: { children: ReactNode }) => (
        <TabsTestRoot initialBoards={boards as unknown as GBoardListType[]} initialSelectedTab={source.id}>
            {children}
        </TabsTestRoot>
    );
    const applySaveResult = jest.fn(), onFileSaved = jest.fn();
    const { result, unmount } = renderHook(() => {
        const app = useTagAnalyzerAppState(source);
        const save = useBoardSave({
            board: source, isActive: true, onSavedBoard: app.updateSavedBoard,
            getSaveBoards: app.getSaveBoards, applySaveResult, onFileSaved,
        });
        return { save, tabs: useTabBoards() };
    }, { wrapper });
    http.mockResolvedValue({ status: 504, headers: {}, data: { success: false, reason: 'Gateway Timeout' } });
    await act(async () => {
        const saved = saveAs ? await result.current.save.saveAs('/', target.name, true) : await result.current.save.save();
        expect(saved).toBe(false);
    });
    unmount();
    expect(http.mock.calls.map(([config]) => config)).toEqual([expect.objectContaining({
        method: 'POST', url: '/api/files/' + target.name, data: expect.objectContaining({ id: 'doc-a' }),
    })]);
    const unconfirmed = { ...target, savedCode: false, savedBaseline: { status: 'unconfirmed' } };
    expect(result.current.tabs).toEqual(boards.map(board => board === target ? unconfirmed : board));
    if (saveAs) expect(applySaveResult).not.toHaveBeenCalled();
    else expect(applySaveResult).toHaveBeenCalledWith(unconfirmed);
    expect(onFileSaved).not.toHaveBeenCalled();
    expect(hasPendingBoardSave(source.id)).toBe(false);
    expect(isFileStateUnconfirmed('/' + target.name)).toBe(true);
});
