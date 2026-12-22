// issue-1544 r13/r15: after a TAZ Save As over an existing file, the saving tab is kept/updated and OTHER tabs open
// on that file (exact real name + path) are closed — only when the overwrite was confirmed. A Ctrl+S save
// (no confirm) closes nothing; a tab whose name differs only in case is a different file (Linux) and stays.

jest.mock('../api/tableMetadataApi', () => ({ ...jest.requireActual('../api/tableMetadataApi'), tableMetadataApi: { fetchRollupMetadata: jest.fn(() => Promise.resolve({})) } }));
jest.mock('@/utils/UpdateTree', () => ({ TreeFetchDrilling: jest.fn(() => Promise.resolve({ tree: {} })) }));
jest.mock('@/design-system/components/Toast', () => ({
    Toast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() },
}));

import i18n from '@/i18n';
import { Toast } from '@/design-system/components';
import { TableMetadataLocalError, tableMetadataApi } from '../api/tableMetadataApi';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { useTabBoards, useTabOwner, type GBoardListType } from '@/features/tabs/runtime';
import { createNewBoardTab } from '@/components/mainContent/tabCloseUtils';
import { useOpenFileTab } from '@/components/side/FileExplorer/useOpenFileTab';
import * as fileTree from '@/api/repository/fileTree';
import { TabsTestRoot, withConfirmedBaseline } from '@/features/tabs/runtime/testUtils';
import type { BoardInfo } from '../board/boardModel';
import { loadTazBoard } from '../board/boardDocuments';
import { createTazBoardSnapshot } from '../persistence/tazBoardSnapshot';
import { localizeTagAnalyzerAppNotice, useTagAnalyzerAppState, type TagAnalyzerAppNotice } from './useTagAnalyzerAppState';

const tab = (id: string, name: string, path: string) => createTazBoardSnapshot({ id, type: 'taz', name, path, code: '', panels: [], boardTimeRange: {start:'now-1h',end:'now'}, boardNumericRange:{start:'',end:''}, savedCode: false }) as any;

const notify = (notice: TagAnalyzerAppNotice) => {
    const { variant, message } = localizeTagAnalyzerAppNotice(notice, i18n.t.bind(i18n));
    if (variant === 'error') Toast.error(message);
    else Toast.warning(message, undefined);
};

const setup = (aTabs: any[]) => {
    const wrapper = ({ children }: { children: ReactNode }) => (
        <TabsTestRoot initialBoards={aTabs} initialSelectedTab="other-tab">{children}</TabsTestRoot>
    );
    return renderHook((board) => ({
        app: useTagAnalyzerAppState(board, notify),
        boards: useTabBoards() as (GBoardListType & BoardInfo)[],
    }), { wrapper, initialProps: aTabs[0] });
};

it('translates the active local rollup failure only once', async () => {
    jest.mocked(Toast.error).mockClear();
    jest.mocked(tableMetadataApi.fetchRollupMetadata).mockRejectedValueOnce(new TableMetadataLocalError('rollup', 'rollup-failed'));
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const { result } = setup([tab('other-tab', 'A.taz', '/')]);
        await waitFor(() => expect(result.current.app.isLoading).toBe(false));
        expect(Toast.error).toHaveBeenCalledWith('롤업 정보를 불러오지 못했습니다.');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
    expect(Toast.error).toHaveBeenCalledTimes(1);
});

it('notifies once for the active rollup failure and ignores a late failure after unmount', async () => {
    const fetch = jest.mocked(tableMetadataApi.fetchRollupMetadata);
    const active = tab('other-tab', 'A.taz', '/');
    const reason = 'Rollup metadata request failed.';
    jest.mocked(Toast.error).mockClear();
    fetch.mockRejectedValueOnce(new Error(reason));
    const first = setup([active]);
    await waitFor(() => expect(first.result.current.app.isLoading).toBe(false));
    expect(Toast.error).toHaveBeenCalledWith(reason);
    first.unmount();
    fetch.mockRejectedValueOnce(new Error('late'));
    const second = setup([active]);
    second.unmount();
    await act(async () => { await Promise.resolve(); });
    expect(Toast.error).toHaveBeenCalledTimes(1);
});

const sTabs = [tab('cur', 'mine.taz', '/'), tab('stale', 'b.taz', '/d/'), tab('caseOnly', 'B.TAZ', '/d/'), tab('elsewhere', 'b.taz', '/x/')];

it('keeps the selected New tab opening its file when a background TAZ save completes', async () => {
    const owner = tab('a', 'mine.taz', '/');
    const blank = createNewBoardTab('b');
    const get = jest.spyOn(fileTree, 'getFiles').mockResolvedValueOnce('SELECT 3' as any);
    const { result } = renderHook(() => ({
        app: useTagAnalyzerAppState(owner), open: useOpenFileTab(), replace: useTabOwner(blank.id), boards: useTabBoards(),
    }), { wrapper: ({ children }) => (
        <TabsTestRoot initialBoards={[owner, blank]} initialSelectedTab={blank.id}>{children}</TabsTestRoot>
    ) });
    try {
        await act(async () => {
            const pending = result.current.open({ path: '/', name: 'gap-03.SQL' }, { replace: result.current.replace });
            result.current.app.updateSavedBoard(owner);
            expect(await pending).toEqual({ status: 'opened', focused: true });
        });
        expect(result.current.boards[0]).toEqual(withConfirmedBaseline(owner));
        expect(result.current.boards[1]).toMatchObject({ id: blank.id, name: 'gap-03.SQL', code: 'SELECT 3', savedCode: 'SELECT 3' });
    } finally { get.mockRestore(); }
});

it('confirmed overwrite (r20): keeps the saving tab, closes other tabs on the confirmed file (case-insensitive name, same path), leaves other-path tabs', async () => {
    const { result } = setup(sTabs);
    await act(async () => {
        // onSaveAs got the TYPED name 'b.taz' (r20) and saved into /d/ after a confirm
        result.current.app.updateSavedBoard({ ...sTabs[0], name: 'b.taz', path: '/d/' }, { overwritten: true });
    });
    expect(result.current.boards.map((aB) => [aB.id, aB.name, aB.path])).toEqual([
        ['cur', 'b.taz', '/d/'],
        ['elsewhere', 'b.taz', '/x/'],
    ]);
});

it('not confirmed (Ctrl+S / new file): only the saving tab changes', async () => {
    const { result } = setup(sTabs);
    await act(async () => {
        result.current.app.updateSavedBoard({ ...sTabs[0], name: 'b.taz', path: '/d/' }, { overwritten: false, saveAs: true });
    });
    expect(result.current.boards.map((aB) => aB.id)).toEqual(['cur', 'stale', 'caseOnly', 'elsewhere']);
    expect(result.current.boards[0].name).toBe('b.taz');
});

it('marks only its own tab unsaved while the board holds edits (F-171)', async () => {
    const { result } = setup(sTabs);
    await act(async () => {
        result.current.app.reportUnsavedChanges(true);
    });
    expect(result.current.boards.map((aB) => [aB.id, aB.hasUnsavedTazChanges])).toEqual([
        ['cur', true],
        ['stale', undefined],
        ['caseOnly', undefined],
        ['elsewhere', undefined],
    ]);
    const sBoardsAfterMark = result.current.boards;
    await act(async () => {
        result.current.app.reportUnsavedChanges(true);
    });
    expect(result.current.boards).toBe(sBoardsAfterMark);
    await act(async () => {
        result.current.app.reportUnsavedChanges(false);
    });
    expect(result.current.boards[0].hasUnsavedTazChanges).toBe(false);
});

it('acknowledgement-only results preserve tabs and later runtime content without moving a newer Save As owner', async () => {
    const writer = {...tab('writer','copy.taz','/new/'), boardTimeRange: {start:'now-4h',end:'now'},panels:[]};
    const target = {...tab('target','old.taz','/'), boardTimeRange:{start:'now-3h',end:'now'},panels:[]};
    const neighbour = {...target,id:'case-neighbour',name:'OLD.TAZ'};
    const {result} = setup([writer,target,neighbour]);
    await act(async () => result.current.app.updateSavedBoard({...writer,name:'old.taz',path:'/',savedCode:'first snapshot'}, {overwritten:false,acknowledgementOnly:true}));
    expect(result.current.boards[0]).toBe(writer);
    expect(result.current.boards[1]).toEqual(withConfirmedBaseline({...target,savedCode:'first snapshot',version:undefined,loadWarning:undefined}));
    expect(result.current.boards[2]).toBe(neighbour);
});


it('mirrors runtime edits without rolling back saved metadata, and ignores a stale renamed owner', async () => {
    const original=tab('owner','a.taz','/');const {result}=setup([original]);
    await act(async()=>result.current.app.updateRuntimeBoard({...original,boardTimeRange:{start:'now-3h',end:'now'},savedCode:'STALE'}));
    expect(result.current.boards[0].boardTimeRange.start).toBe('now-3h');expect(result.current.boards[0].savedCode).toBe(original.savedCode);
    await act(async()=>result.current.app.updateRuntimeBoard({...original,name:'old.taz',boardTimeRange:{start:'now-4h',end:'now'}}));
    expect(result.current.boards[0].boardTimeRange.start).toBe('now-3h');
});

it('keeps different files acknowledgements when success and uncertainty arrive in one batch', async () => {
    const a={...tab('a','a.taz','/'),boardTimeRange:{start:'now-2h',end:'now'}};
    const b={...tab('b','b.taz','/'),boardTimeRange:{start:'now-2h',end:'now'}};
    const saved=createTazBoardSnapshot({...a,name:'b.taz'});
    const {result}=setup([a,b]);
    await act(async()=>{
        result.current.app.updateSavedBoard(saved,{overwritten:false,acknowledgementOnly:true});
        result.current.app.updateSavedBoard({...a,savedCode:false},{overwritten:false,acknowledgementOnly:true});
    });
    expect(result.current.boards[0].savedCode).toBe(false);
    expect(result.current.boards[1].savedCode).toBe(saved.savedCode);
    expect(result.current.boards.map(board=>board.boardTimeRange.start)).toEqual(['now-2h','now-2h']);
});

it('translates an old-format warning and preserves an unrelated warning', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        jest.clearAllMocks();
        const file = { version: '2.0.4', panels: [], loadWarning: 'forged' };
        const local = loadTazBoard(file, 'cur', 'SQL.taz', '/');
        const view = setup([local]);
        expect(view.result.current.boards[0].loadWarning).toEqual({ code: 'outdated-format', params: { version: '2.0.4' } });
        expect(local.savedCode).not.toContain('loadWarning');
        expect(file.loadWarning).toBe('forged');
        view.rerender(JSON.parse(JSON.stringify(local)));
        expect(Toast.warning).toHaveBeenCalledTimes(1);
        expect(Toast.warning).toHaveBeenCalledWith('이전 TAZ 형식(2.0.4)을 불러왔습니다. 현재 형식은 2.1.0입니다. 보드를 저장하면 업데이트됩니다.', undefined);
        view.unmount();
        jest.clearAllMocks();
        setup([{ ...local, loadWarning: { kind: 'external', message: 'SERVER SQL ERROR' } }]);
        expect(Toast.warning).toHaveBeenCalledWith('SERVER SQL ERROR', undefined);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('preserves outdated-format loadWarning on failed-save readback and handles legacy/malformed warnings safely', async () => {
    jest.clearAllMocks();
    const local = loadTazBoard({ version: '2.0.4', panels: [] }, 'cur', 'SQL.taz', '/');
    const view = setup([local]);
    const readback = loadTazBoard({ version: '2.0.4', panels: [] }, 'cur', 'SQL.taz', '/');
    await act(async () => {
        view.result.current.app.updateSavedBoard(readback, { overwritten: false, acknowledgementOnly: true, readOnly: true });
    });
    expect(view.result.current.boards[0].loadWarning).toEqual({ code: 'outdated-format', params: { version: '2.0.4' } });
    const confirmed = createTazBoardSnapshot({ ...local, version: '2.1.0', loadWarning: undefined });
    await act(async () => {
        view.result.current.app.updateSavedBoard(confirmed, { overwritten: false });
    });
    expect(view.result.current.boards[0].loadWarning).toBeUndefined();
    view.unmount();

    jest.clearAllMocks();
    const legacyView = setup([{ ...local, loadWarning: 'legacy warning' as never }]);
    expect(Toast.warning).toHaveBeenCalledWith('legacy warning', undefined);
    legacyView.unmount();

    jest.clearAllMocks();
    const malformedView = setup([{ ...local, loadWarning: { code: 'outdated-format' } as never }]);
    expect(Toast.warning).not.toHaveBeenCalled();
    malformedView.unmount();
});
