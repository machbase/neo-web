// A damaged board file exists on the server; it must not be reported (and marked) as "not found"
// (issue-1544). loadBoardFromFile tells the two apart with `invalid`.

import { renderHook, act } from '@testing-library/react';
import i18n from '@/i18n';
import { ReactNode } from 'react';
import { useOpenGroupItem } from './useOpenGroupItem';
import { loadBoardFromFile } from '@/components/side/FileExplorer/loadBoardFromFile';
import { Toast } from '@/design-system/components';
import { useSelectedTabId, useTabBoards, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { probePkgHtml } from '@/components/side/AppStore/pkgHtml';
import { resolveItem } from './groupResources';

jest.mock('@/components/side/FileExplorer/loadBoardFromFile', () => ({
    ...jest.requireActual('@/components/side/FileExplorer/loadBoardFromFile'),
    loadBoardFromFile: jest.fn(),
}));
jest.mock('@/components/side/AppStore/pkgHtml', () => ({ probePkgHtml: jest.fn() }));
const mockOpenPkgView = jest.fn();
jest.mock('@/components/side/AppStore/pkgViews', () => ({ useOpenPkgView: () => mockOpenPkgView }));
jest.mock('./groupResources', () => ({
    resolveItem: jest.fn(),
}));
jest.mock('@/utils/recentFiles', () => ({ recordRecentFile: jest.fn() }));
jest.mock('@/design-system/components/Toast', () => ({
    Toast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() },
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
}));

const wrapper = ({ children }: { children: ReactNode }) => <TabsTestRoot>{children}</TabsTestRoot>;
const ITEM = { kind: 'file' as const, ref: '/d/broken.dsh', label: 'broken.dsh' };

test.each(['resolve', 'probe'])('그룹의 앱을 여는 중(%s) 닫은 탭과 옆 패널을 다시 열지 않는다', async step => {
    jest.clearAllMocks();
    const item = { kind: 'package' as const, ref: 'demo', label: 'Demo' };
    const boards = [
        { id: 'group', type: 'new', name: 'new' },
        { id: 'view', type: 'appView', name: 'APP: demo', code: { appName: 'demo' } },
    ];
    const { result } = renderHook(() => ({
        open: useOpenGroupItem(), close: useTabRuntimeCommands().closeTab, boards: useTabBoards(),
    }), { wrapper: ({ children }) => <TabsTestRoot initialBoards={boards as any} initialSelectedTab="group">{children}</TabsTestRoot> });
    const html = { main: true, side: true };
    (resolveItem as jest.Mock).mockResolvedValue(item);
    jest.mocked(probePkgHtml).mockResolvedValue(html);
    let finish!: () => void;
    const started = new Promise<void>(notify => {
        const delayed = step === 'resolve' ? resolveItem : probePkgHtml;
        (delayed as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {
            finish = () => resolve(step === 'resolve' ? item : html);
            notify();
        }));
    });
    await act(async () => {
        const pending = result.current.open(item);
        await started;
        result.current.close('view');
        finish();
        await pending;
    });
    expect(result.current.boards).toEqual([boards[0]]);
    expect(mockOpenPkgView).not.toHaveBeenCalled();
    expect(probePkgHtml).toHaveBeenCalledTimes(step === 'resolve' ? 0 : 1);
});

test.each([
    [false, true],
    [true, false],
] as const)('그룹에서 앱을 여는 중 옆 패널을 바꿀 때 side=%s이면 활성=%s다', async (hasSide, shouldActivate) => {
    jest.clearAllMocks();
    const item = { kind: 'package' as const, ref: 'demo', label: 'Demo' };
    const boards = [{ id: 'group', type: 'new', name: 'new' }];
    const { result } = renderHook(() => ({
        open: useOpenGroupItem(),
        selectSidePanel: useTabRuntimeCommands().selectSidePanel,
        boards: useTabBoards(),
        selected: useSelectedTabId(),
    }), { wrapper: ({ children }) => <TabsTestRoot initialBoards={boards as any} initialSelectedTab="group">{children}</TabsTestRoot> });
    (resolveItem as jest.Mock).mockResolvedValueOnce(item);
    let finishProbe!: () => void;
    const probing = new Promise<void>(notify => {
        jest.mocked(probePkgHtml).mockImplementationOnce(() => new Promise(resolve => {
            finishProbe = () => resolve({ main: true, side: hasSide });
            notify();
        }));
    });
    await act(async () => {
        const pending = result.current.open(item);
        await probing;
        result.current.selectSidePanel('file');
        finishProbe();
        await pending;
    });
    const appTab = result.current.boards.find(board => board.type === 'appView');
    expect(appTab).toBeDefined();
    expect(result.current.selected).toBe(shouldActivate ? appTab!.id : 'group');
    expect(mockOpenPkgView).not.toHaveBeenCalled();
});

describe('useOpenGroupItem — damaged file', () => {
    beforeEach(() => jest.clearAllMocks());

    it('an invalid (damaged) file shows a damaged notice, not "not found", and is not marked missing', async () => {
        (loadBoardFromFile as jest.Mock).mockResolvedValue({ error: 'Unexpected token', invalid: true });
        const { result } = renderHook(() => useOpenGroupItem(), { wrapper });
        let sOk: boolean | undefined;
        await act(async () => {
            sOk = await result.current(ITEM);
        });
        expect(sOk).toBe(true);
        expect(Toast.error).toHaveBeenCalledTimes(1);
        const sMessage = (Toast.error as jest.Mock).mock.calls[0][0];
        expect(sMessage).toContain('damaged');
        expect(sMessage).not.toContain('not found');
    });

    it('keeps a blocked file available and shows the open-specific notice', async () => {
        (loadBoardFromFile as jest.Mock).mockResolvedValue({ error: 'local diagnostic', blocked: true, code: 'unconfirmed' });
        const { result } = renderHook(() => useOpenGroupItem(), { wrapper });
        await act(async () => { expect(await result.current(ITEM)).toBe(true); });
        const [message, options] = jest.mocked(Toast.error).mock.calls[0];
        expect(message).toBe('Cannot open the file until the previous operation is confirmed.');
        expect(options).toMatchObject({ id: 'group-item-open', content: expect.anything() });
    });

    it('a missing file is still reported as not found', async () => {
        (loadBoardFromFile as jest.Mock).mockResolvedValue({ error: 'not found' });
        const { result } = renderHook(() => useOpenGroupItem(), { wrapper });
        let sOk: boolean | undefined;
        await act(async () => {
            sOk = await result.current(ITEM);
        });
        expect(sOk).toBe(false);
        expect((Toast.error as jest.Mock).mock.calls[0][0]).toContain('was not found');
    });

    it('a transport failure stays quiet here (unchanged)', async () => {
        (loadBoardFromFile as jest.Mock).mockResolvedValue({ error: 'Network Error', transport: true });
        const { result } = renderHook(() => useOpenGroupItem(), { wrapper });
        let sOk: boolean | undefined;
        await act(async () => {
            sOk = await result.current(ITEM);
        });
        expect(sOk).toBe(true);
        expect(Toast.error).not.toHaveBeenCalled();
    });
});

jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn() }));

describe('useOpenGroupItem — damaged .taz through the real loader', () => {
    beforeEach(() => jest.clearAllMocks());

    it('a broken .taz (loader catch branch) is reported as damaged, not "not found"', async () => {
        const { getFiles } = jest.requireMock('@/api/repository/fileTree');
        (getFiles as jest.Mock).mockResolvedValue('{broken');
        const sActual = jest.requireActual('@/components/side/FileExplorer/loadBoardFromFile');
        (loadBoardFromFile as jest.Mock).mockImplementation(sActual.loadBoardFromFile);
        const { result } = renderHook(() => useOpenGroupItem(), { wrapper });
        let sOk: boolean | undefined;
        await act(async () => {
            sOk = await result.current({ kind: 'file' as const, ref: '/d/broken.taz', label: 'broken.taz' });
        });
        expect(getFiles).toHaveBeenCalledWith('/d/broken.taz', { rawText: true });
        expect(sOk).toBe(true);
        const sMessage = (Toast.error as jest.Mock).mock.calls[0][0];
        expect(sMessage).toContain('damaged');
        expect(sMessage).not.toContain('not found');
    });
});

it('translates a damaged file notice while preserving the file name and server reason', async () => {
    jest.clearAllMocks();
    (loadBoardFromFile as jest.Mock).mockResolvedValue({ error: 'Unexpected token', invalid: true });
    const { result } = renderHook(() => useOpenGroupItem(), { wrapper });
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        await act(async () => { await result.current(ITEM); });
        expect(Toast.error).toHaveBeenCalledWith(expect.stringContaining('손상되어'), { content: expect.anything(), id: 'group-item-open' });
        expect((Toast.error as jest.Mock).mock.calls[0][0]).toContain('broken.dsh');
        expect((Toast.error as jest.Mock).mock.calls[0][0]).toContain('Unexpected token');
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('falls back to a generic item label when opening an unknown shortcut kind', async () => {
    jest.clearAllMocks();
    (resolveItem as jest.Mock).mockResolvedValueOnce(undefined);
    const { result } = renderHook(() => useOpenGroupItem(), { wrapper });
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        await act(async () => { await result.current({ kind: 'future' as never, ref: '123', label: 'A' }); });
        const message = (Toast.error as jest.Mock).mock.calls[0][0] as string;
        expect(message).not.toContain('group-kind.future');
        expect(message).toContain('"A"');
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('translates both kind and message in the active language if language switches while opening a missing file', async () => {
    jest.clearAllMocks();
    let resolveLoad!: (value: any) => void;
    (loadBoardFromFile as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { resolveLoad = resolve; }));
    const { result } = renderHook(() => useOpenGroupItem(), { wrapper });
    try {
        let opening!: Promise<boolean>;
        await act(async () => {
            opening = result.current(ITEM);
        });
        await act(async () => { await i18n.changeLanguage('ko'); });
        await act(async () => {
            resolveLoad({ error: 'not found', transport: false, invalid: false });
            await opening;
        });
        const message = (Toast.error as jest.Mock).mock.calls[0][0] as string;
        expect(message).toBe('파일 "broken.dsh"을(를) 찾을 수 없습니다. 이름이 바뀌었거나 삭제되었을 수 있습니다.');
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
