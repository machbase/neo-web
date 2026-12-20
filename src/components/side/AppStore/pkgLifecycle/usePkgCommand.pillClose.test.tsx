// A SUCCESSFUL UNINSTALL TAKES THE PILL WITH IT (spec §2).
//
// The package view onto an uninstalled package is a dead end — its cgi-bin is
// gone, so the tree can only report "No hierarchy items" and every switch in it
// is disabled. The cleanup lives in this hook rather than on the Uninstall button
// because uninstall is reachable from BOTH the catalog card and the detail tab,
// and this callback is the single path they share.
//
// Everything below the hook is stubbed, exactly as in usePkgCommand.warnings —
// the subject is the two atom writes, not the lifecycle steps.

import { renderHook, act } from '@testing-library/react';
import { exitTabSession, SessionExitReason, useTabBoards, useSelectedTabId, useTabRuntimeCommands, type GBoardListType } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useRecoilValue, useSetRecoilState, type MutableSnapshot } from 'recoil';
import type { ReactNode } from 'react';
import { usePkgCommand } from './usePkgCommand';
import { readManifest, runInstall, runUninstall } from '.';
import { gActivePkgView, gOpenPkgViews, gPkgBusy } from '@/recoil/appStore';
import { useAppStoreTabs } from '../appTabs';
import { useOpenPkgView } from '../pkgViews';
import { listInstalledNames } from '../catalog';
import { getFiles } from '@/api/repository/fileTree';
import { Toast } from '@/design-system/components';

jest.mock('../catalog', () => ({
    buildCatalog: jest.fn(async () => ({ pkgs: [], mode: 'online', hubError: undefined, lastSyncAt: 1, scanWarnings: [] })),
    listInstalledNames: jest.fn(async () => new Set<string>()),
    installedIconOf: jest.fn(() => undefined),
}));
jest.mock('.', () => ({
    checkPkgHealth: jest.fn(async () => ({ reachable: false, running: false, status: 'unknown' })),
    readManifest: jest.fn(async () => null),
    runInstall: jest.fn(async () => ({ ok: true, log: '' })),
    runUpdate: jest.fn(async () => ({ ok: true, log: '' })),
    runUninstall: jest.fn(async () => ({ ok: true, log: '' })),
    runStart: jest.fn(async () => ({ ok: true, log: '' })),
    runStop: jest.fn(async () => ({ ok: true, log: '' })),
}));
jest.mock('@/api/repository/onpremCatalog', () => ({
    getInstalledIcons: jest.fn(() => undefined),
    invalidateLocalArchiveCache: jest.fn(),
}));
jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn(async () => ({ data: { children: [] } })) }));
jest.mock('@/utils/fileTreeParser', () => ({ fileTreeParser: jest.fn(() => []) }));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn(() => true) }));
jest.mock('@/hooks/useExperiment', () => ({ useExperiment: () => ({ getExperiment: () => false }), isExperimentOn: () => true, EXPERIMENT_CHANGE_EVENT: 'experiment-change', LOCAL_STORAGE_EXPERIMENT_KEY: 'experimentMode' }));
jest.mock('@/design-system/theme', () => ({ ...jest.requireActual('@/design-system/theme'), checkThemeOwner: jest.fn(async () => undefined) }));
jest.mock('@/design-system/components', () => ({
    Toast: { warning: jest.fn(), success: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

const appNamed = (name: string): any => ({ name, latest_version: '1.0.0', github: { full_name: `machbase/${name}` } });

const renderCommand = (open: string[], active: string | null) => {
    const init = ({ set }: MutableSnapshot) => {
        set(gOpenPkgViews, open);
        set(gActivePkgView, active);
    };
    const wrapper = ({ children }: { children: ReactNode }) => <TabsTestRoot initializeState={init}>{children}</TabsTestRoot>;
    return renderHook(
        () => ({
            run: usePkgCommand(),
            ...useAppStoreTabs(),
            boards: useTabBoards(),
            openView: useOpenPkgView(),
            busy: useRecoilValue(gPkgBusy),
            setBusy: useSetRecoilState(gPkgBusy),
            openViews: useRecoilValue(gOpenPkgViews),
            activeView: useRecoilValue(gActivePkgView),
            setOpen: useSetRecoilState(gOpenPkgViews),
        }),
        { wrapper }
    );
};

beforeEach(() => jest.clearAllMocks());

test.each(['uninstall', 'files'])('%s 응답 전에 다시 로그인하면 새 앱 탭과 표시와 작업 상태를 유지한다', async step => {
    const { result } = renderCommand(['demo'], 'demo');
    const delayed = step === 'uninstall' ? runUninstall : getFiles;
    let finish!: () => void;
    const started = new Promise<void>(notify => {
        (delayed as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {
            finish = () => resolve(step === 'uninstall' ? { ok: true, log: '' } : { data: { children: [] } });
            notify();
        }));
    });
    let pending!: ReturnType<typeof result.current.run>;
    await act(async () => {
        pending = result.current.run(appNamed('demo'), 'uninstall');
        await started;
    });
    act(() => exitTabSession(SessionExitReason.Logout));
    const afterLogout = result.current.busy.demo;
    act(() => {
        result.current.openAppViewTab('demo');
        result.current.openView('demo');
        result.current.setBusy({ demo: 'start' });
    });
    const next = result.current.boards;
    expect(next[1]).toMatchObject({ type: 'appView', code: { appName: 'demo' } });
    await act(async () => {
        finish();
        await pending;
    });
    expect(result.current.boards).toBe(next);
    expect(result.current.openViews).toEqual(['demo']);
    expect(result.current.activeView).toBe('demo');
    expect(afterLogout).toBeFalsy();
    expect(result.current.busy).toEqual({ demo: 'start' });
    expect(Toast.success).not.toHaveBeenCalled();
});

test('설치 도중 처음 연 상세 탭에는 설치가 끝난 상태를 표시한다', async () => {
    const { result } = renderCommand([], null);
    const app = { ...appNamed('demo'), installed_frontend: false };
    let finish!: () => void;
    (runInstall as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({ ok: true, log: '' });
    }));
    jest.mocked(listInstalledNames).mockResolvedValueOnce(new Set(['demo']));
    await act(async () => {
        const pending = result.current.run(app, 'install');
        result.current.openPkgDetailTab({ ...app, latest_version: '2.0.0' }, 'EXACT');
        finish();
        await pending;
    });
    const detail = result.current.boards.find(board => board.type === 'appStore')!;
    expect(detail.code).toMatchObject({ app: { name: 'demo', installed_frontend: true, latest_version: '2.0.0' }, status: 'EXACT' });
    expect(detail.savedCode).toEqual(detail.code);
});

test('설치를 시작한 상세 탭을 다른 앱으로 바꾼 뒤 다시 열면 새 상세 정보와 설치 버전을 함께 반영한다', async () => {
    const { result } = renderCommand([], null);
    const app = { ...appNamed('demo'), installed_frontend: false };
    const newer = { ...app, latest_version: '2.0.0' };
    jest.mocked(listInstalledNames).mockResolvedValueOnce(new Set(['demo']));
    jest.mocked(readManifest).mockResolvedValueOnce({ version: '1.0.0' } as any);
    act(() => result.current.openPkgDetailTab(app, 'POSSIBLE'));
    await act(async () => {
        const pending = result.current.run(app, 'install', '1.0.0');
        result.current.openPkgDetailTab(appNamed('other'), 'POSSIBLE');
        result.current.openPkgDetailTab(newer, 'EXACT');
        await pending;
    });
    const detail = result.current.boards.find(board => board.type === 'appStore')!;
    expect(detail.code).toMatchObject({
        app: { name: 'demo', latest_version: '2.0.0', installed_frontend: true, installed_version: '1.0.0' },
        status: 'EXACT',
    });
    expect(detail.savedCode).toEqual(detail.code);
});

test('설치 중 다른 앱 상세 탭으로 이동해 머무르면 다른 앱 상세를 덮어쓰지 않는다', async () => {
    const { result } = renderCommand([], null);
    const app = { ...appNamed('demo'), installed_frontend: false };
    const other = appNamed('other');
    jest.mocked(listInstalledNames).mockResolvedValueOnce(new Set(['demo']));
    jest.mocked(readManifest).mockResolvedValueOnce({ version: '1.0.0' } as any);
    act(() => result.current.openPkgDetailTab(app, 'POSSIBLE'));
    await act(async () => {
        const pending = result.current.run(app, 'install', '1.0.0');
        result.current.openPkgDetailTab(other, 'POSSIBLE');
        await pending;
    });
    const detail = result.current.boards.find(board => board.type === 'appStore')!;
    expect(detail.code).toEqual({ app: other, status: 'POSSIBLE' });
});

test('uninstalling the package the panel is showing closes its pill and returns to the catalog', async () => {
    const { result } = renderCommand(['neo-pkg-a', 'neo-pkg-b'], 'neo-pkg-b');

    await act(async () => {
        await result.current.run(appNamed('neo-pkg-b'), 'uninstall');
    });

    expect(result.current.openViews).toEqual(['neo-pkg-a']);
    expect(result.current.activeView).toBeNull();
});

test('uninstalling a package that is open in the BACKGROUND does not move the view', async () => {
    const { result } = renderCommand(['neo-pkg-a', 'neo-pkg-b'], 'neo-pkg-a');

    await act(async () => {
        await result.current.run(appNamed('neo-pkg-b'), 'uninstall');
    });

    expect(result.current.openViews).toEqual(['neo-pkg-a']);
    expect(result.current.activeView).toBe('neo-pkg-a');
});

test('uninstalling a package with no pill leaves the switcher untouched', async () => {
    const { result } = renderCommand(['neo-pkg-a'], 'neo-pkg-a');

    await act(async () => {
        await result.current.run(appNamed('neo-pkg-zzz'), 'uninstall');
    });

    expect(result.current.openViews).toEqual(['neo-pkg-a']);
    expect(result.current.activeView).toBe('neo-pkg-a');
});

test('uninstalling a package asks the page to look for the theme state\'s owner again (an uninstall cannot reach a browser\'s storage)', async () => {
    const { checkThemeOwner } = jest.requireMock('@/design-system/theme') as { checkThemeOwner: jest.Mock };
    checkThemeOwner.mockClear();
    const { result } = renderCommand([], null);

    await act(async () => {
        await result.current.run(appNamed('neo-pkg-theme-builder'), 'uninstall');
    });

    expect(checkThemeOwner).toHaveBeenCalledWith('neo-pkg-theme-builder');
});

// A FAILED UNINSTALL LEAVES THE PACKAGE INSTALLED, so its view is still valid —
// closing the pill would hide a package the user still has and still has to deal
// with.
test('a failed uninstall keeps the pill open', async () => {
    (runUninstall as jest.Mock).mockResolvedValueOnce({ ok: false, reason: 'script exited 1', log: '' });
    const { result } = renderCommand(['neo-pkg-b'], 'neo-pkg-b');

    await act(async () => {
        await result.current.run(appNamed('neo-pkg-b'), 'uninstall');
    });

    expect(result.current.openViews).toEqual(['neo-pkg-b']);
    expect(result.current.activeView).toBe('neo-pkg-b');
});

// The other commands must not touch the switcher: stopping a package is not a
// reason to close the view you were using to stop it.
test.each(['start', 'stop', 'install', 'update'] as const)('%s leaves the pill alone', async (command) => {
    const { result } = renderCommand(['neo-pkg-b'], 'neo-pkg-b');

    await act(async () => {
        await result.current.run(appNamed('neo-pkg-b'), command);
    });

    expect(result.current.openViews).toEqual(['neo-pkg-b']);
    expect(result.current.activeView).toBe('neo-pkg-b');
});

test('앱 제거를 기다리는 동안 사용자가 선택한 다른 탭과 초안을 유지한다', async () => {
    const base = { type: 'sql', name: 'draft.sql', path: '', savedCode: false, panels: [], range_bgn: '', range_end: '' };
    const draft: GBoardListType = { ...base, id: 'draft', code: 'select 42' };
    const view = { ...base, id: 'view', type: 'appView', code: { appName: 'demo' } };
    const neighbor = { ...base, id: 'neighbor', code: 'select 1' };
    const { result } = renderHook(() => ({
        run: usePkgCommand(), select: useTabRuntimeCommands().selectTab,
        boards: useTabBoards(), selected: useSelectedTabId(),
    }), {
        wrapper: ({ children }) => (
            <TabsTestRoot initialBoards={[view, neighbor, draft]} initialSelectedTab={view.id}>{children}</TabsTestRoot>
        ),
    });

    let complete!: () => void;
    const started = new Promise<void>(notify => {
        jest.mocked(runUninstall).mockImplementationOnce(() => new Promise(done => {
            complete = () => done({ ok: true, log: '' });
            notify();
        }));
    });
    await act(async () => {
        const pending = result.current.run(appNamed('demo'), 'uninstall');
        await started;
        result.current.select(draft.id);
        complete();
        await pending;
    });
    expect(result.current.selected).toBe(draft.id);
    expect(result.current.boards).toEqual([neighbor, draft]);
    expect(result.current.boards[1]).toBe(draft);
});
