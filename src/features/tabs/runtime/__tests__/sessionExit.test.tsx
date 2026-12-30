import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useRecoilValue } from 'recoil';
import App from '@/App';
import { Routes } from '@/Routes';
import { consumeViewPath } from '@/view/Login/loginRedirect';
import ErrorBoundary from '@/components/ErrorBoundary';
import { WebSocketProvider, useWebSocket } from '@/context/WebSocketContext';
import { useMovePage } from '@/hooks/useMovePage';
import { getRequestSession } from '@/api/core/requestSession';
import { queueFileWrite, subscribeFileOperations } from '@/api/repository/fileWriteQueue';
import { saveBoardFile } from '@/utils/boardFileSave';
import { gActivePkgView, gOpenPkgViews } from '@/recoil/appStore';
import { gLibraryTabDialog } from '@/recoil/library';
import { TabsTestRoot } from '../testUtils';
import { useTabCommands } from '../../store';
import {
    exitTabSession, getTabSessionRevision, registerTabSessionExit, SessionExitReason,
    useActiveTimer, useActiveBridge, useActiveCamera, useActiveKey, useActiveSubr, useActiveToken,
    useReadTabsTransaction, useTabRuntimeCommands, useTabTransaction, useTabsRuntimeStore,
} from '..';

jest.mock('@/plugin/monaco', () => ({ setMonacoConfig: jest.fn() }));
jest.mock('@/plugin/mermaid', () => ({ initMermaid: jest.fn() }));
jest.mock('@/public-dashboard/PublicApp', () => () => null);
jest.mock('@/view/Login/Login', () => () => <span>Login page</span>);
jest.mock('@/components/rpcProbe/RpcProbe', () => () => <MockCrashPage />);
jest.mock('@/components/dashboard/panels/StandalonePanel', () => () => null);
jest.mock('@/components/GlobalChecker', () => ({ GlobalChecker: () => null }));
jest.mock('@/components/console/index', () => () => null);
jest.mock('@/components/mainContent/MainContent', () => () => null);
jest.mock('@/components/side', () => ({ SidePanel: () => null }));
jest.mock('@/components/modal/EulaModal', () => ({}));
jest.mock('@/components/modal/LicenseModal', () => ({}));
jest.mock('@/components/modal/StatzTableModal', () => ({}));
jest.mock('@/components/password', () => ({}));
jest.mock('@/components/badge', () => ({ BadgeStatus: () => null }));
jest.mock('@/hooks/useNeoUpdateStatus', () => ({ useNeoUpdateStatus: () => ({}) }));
jest.mock('@/hooks/websocket/useWsRouter', () => ({ useWsRouter: () => ({ handleWsMsg: jest.fn() }) }));
jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn().mockResolvedValue(null) }));
jest.mock('@/api/repository/database', () => ({ fetchQuery: jest.fn().mockResolvedValue({}), fetchRollupVersion: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/api/core', () => ({
    __esModule: true, default: jest.fn(async () => ({ reason: 'failed' })),
    notifySessionExpired: jest.fn(), setUserInitiatedLogout: jest.fn(),
}));
jest.mock('@/design-system/components/Menu', () => {
    const wrap = ({ children }: { children: ReactNode }) => <>{children}</>;
    return {
        Menu: {
            Root: wrap, Content: wrap, Trigger: wrap,
            Item: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button>,
        },
    };
});

const originalSocket = window.WebSocket;
let exits: jest.Mock;
let unregister: () => void;
beforeEach(() => {
    localStorage.setItem('refreshToken', `test.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 }))}.test`);
    localStorage.setItem('accessToken', 'token');
    exits = jest.fn();
    unregister = registerTabSessionExit(exits);
});

afterEach(() => {
    unregister();
    jest.restoreAllMocks();
    window.WebSocket = originalSocket;
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState({}, '', '/');
    window.onbeforeunload = null;
});

function Location() {
    return <output data-testid="location">{useLocation().pathname}</output>;
}

function shell(children: ReactNode, path = '/') {
    return (
        <TabsTestRoot>
            <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                <Location />
                {children}
            </MemoryRouter>
        </TabsTestRoot>
    );
}

function pendingSave() {
    const send = jest.fn(async () => ({ success: true }));
    let release!: (allowed: boolean) => void;
    const beforeWrite = new Promise<boolean>(resolve => { release = resolve; });
    const pending = queueFileWrite('/draft.sql', send, { beforeWrite: () => beforeWrite });
    return async () => {
        release(true);
        await expect(pending).resolves.toMatchObject({ fileOperationCancelled: true });
        expect(send).not.toHaveBeenCalled();
    };
}

test('종료 명령 한 번으로 이전 선택과 모든 요청, 강조 표시, 대기 저장이 사라진다', async () => {
    const { result } = renderHook(() => ({
        read: useReadTabsTransaction(), commands: useTabRuntimeCommands(),
        openViews: useRecoilValue(gOpenPkgViews), activeView: useRecoilValue(gActivePkgView),
        dialog: useRecoilValue(gLibraryTabDialog),
        active: [useActiveCamera(), useActiveKey(), useActiveToken(),
            useActiveTimer(), useActiveSubr(), useActiveBridge()],
    }), { wrapper: ({ children }) => (
        <TabsTestRoot initializeState={({ set }) => {
            set(gOpenPkgViews, ['old']);
            set(gActivePkgView, 'old');
            set(gLibraryTabDialog, { kind: 'studio', tabId: 'old' });
        }}>{children}</TabsTestRoot>
    ) });
    const { commands, read } = result.current;
    const controller = commands.getLatestRequestController();
    const before = read.getSessionRevision();
    const request = getRequestSession();
    act(() => {
        commands.updateTabs(([base]) => ({
            boards: ['camera', 'key', 'token', 'timer', 'subscriber', 'bridge'].map(type => ({
                ...base, id: type, type, code: { camera_id: 'old', id: 0, subr: { id: 0 }, name: 'old' },
            })),
            selectedTabId: 'camera',
        }));
    });
    expect(result.current.openViews).toEqual(['old']);
    expect(result.current.activeView).toBe('old');
    expect(result.current.dialog).toBeDefined();
    expect(result.current.active).toEqual(['::old', 0, 0, 0, 0, 'old']);
    const tickets = [controller.issue(['focus', 'sidePanel']), controller.issue(['focus', 'main']), controller.issue(['appView', 'old'])];
    const checkSave = pendingSave();
    act(() => exitTabSession(SessionExitReason.Logout));
    expect(getRequestSession()).toBe(request + 1);
    expect(getTabSessionRevision()).toBe(before + 1);
    const id = `s${before + 1}-t1`;
    const state = read.getStateSnapshot();
    expect(state.boards).toMatchObject([{ id, type: 'home' }]);
    expect(state.selectedTabId).toBe(id);
    expect(state.meta.sessionRevision).toBe(before + 1);
    expect(state.meta.panelOrder).toEqual([id]);
    expect(Object.keys(state.meta.tabById)).toEqual([id]);
    expect(commands.getLatestRequestController()).toBe(controller);
    expect(state.meta.tabById[id]?.meta).toEqual({ id, remountRevision: 0, userEditRevision: 0, externalSyncRevision: 0 });
    tickets.forEach(ticket => expect(controller.isCurrent(ticket)).toBe(false));
    expect(result.current.active).toEqual(Array(6).fill(undefined));
    expect(result.current.openViews).toEqual([]);
    expect(result.current.activeView).toBeNull();
    expect(result.current.dialog).toBeUndefined();
    act(() => { expect(commands.allocateTabId()).toBe(`s${before + 1}-t2`); });
    await checkSave();
});

let readCrashedStore: ReturnType<typeof useReadTabsTransaction>;
function MockCrashPage() {
    const [crash, setCrash] = useState(false);
    const read = useReadTabsTransaction();
    const { addNewTab } = useTabRuntimeCommands();
    if (crash) throw new Error('fatal route');
    return <button onClick={() => {
        readCrashedStore = read;
        addNewTab();
        setCrash(true);
    }}>crash {read.getSessionRevision()}</button>;
}

test('실제 App에서 RecoilRoot가 사라져도 Go to Login은 이동 전에 한 번만 세션을 끝낸다', async () => {
    const revision = getTabSessionRevision();
    const request = getRequestSession();
    window.history.replaceState({}, '', '/web/ui/rpcprobe');
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const navigation: number[][] = [];
    jest.spyOn(ErrorBoundary.prototype, 'redirectToLogin').mockImplementation(() => {
        navigation.push([getTabSessionRevision(), getRequestSession()]);
        const id = `s${revision + 1}-t1`;
        expect(readCrashedStore.getStateSnapshot()).toMatchObject({
            boards: [{ id, type: 'home' }], selectedTabId: id, meta: { sessionRevision: revision + 1, panelOrder: [id] },
        });
    });
    render(<App />);
    const checkSave = pendingSave();
    fireEvent.click(await screen.findByText(`crash ${revision}`));
    expect(screen.getByText('fatal route')).toBeInTheDocument();
    expect(getTabSessionRevision()).toBe(revision);
    expect(readCrashedStore.getBoards()).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Go to Login' }));
    expect(navigation).toEqual([[revision + 1, request + 1]]);
    expect(exits.mock.calls).toEqual([[SessionExitReason.RootErrorLogin, revision + 1]]);
    await checkSave();
});

test.each([
    ['수동 로그아웃', '/', SessionExitReason.Logout],
    ['/view 인증 만료', '/view/example.dsh', SessionExitReason.AuthExpired],
    ['토큰 검사 실패', '/rpcprobe', SessionExitReason.TokenCheckFailed],
    ['로그인 확인 실패', '/', SessionExitReason.LoginCheckFailed],
] as const)('%s 때 실제 라우터가 세션을 한 번만 종료한다', async (_, path, reason) => {
    const before = getTabSessionRevision();
    const request = getRequestSession();
    const checkSave = pendingSave();
    if (reason === SessionExitReason.Logout) jest.mocked(jest.requireMock('@/api/core').default).mockReturnValue(new Promise(() => {}));
    else jest.requireMock('@/api/core').default.mockResolvedValue({ reason: 'failed' });
    if (reason === SessionExitReason.TokenCheckFailed) localStorage.setItem('refreshToken', 'expired');
    render(shell(<Routes />, path));
    if (reason === SessionExitReason.Logout) fireEvent.click(await screen.findByText('Logout'));
    if (reason === SessionExitReason.AuthExpired) act(() => { window.dispatchEvent(new Event('logoutEvent')); });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/login'));
    expect(exits.mock.calls).toEqual([[reason, before + 1]]);
    expect(getRequestSession()).toBe(request + 1);
    await checkSave();
});

test('복귀 주소를 저장할 공간이 없으면 이전 주소를 지우고 인증 만료 시 로그인으로 이동한다', async () => {
    const revision = getTabSessionRevision();
    const request = getRequestSession();
    const checkSave = pendingSave();
    sessionStorage.setItem('view', JSON.stringify({ path: '/view/A.dsh' }));
    const path = '/view/B.dsh?x=1#chart';
    render(shell(<Routes />, path));
    const write = jest.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
        throw new DOMException('Storage full', 'QuotaExceededError');
    });
    act(() => { window.dispatchEvent(new Event('logoutEvent')); });
    expect(write).toHaveBeenCalledWith('view', JSON.stringify({ path }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/login'));
    expect(consumeViewPath()).toBeNull();
    expect(exits.mock.calls).toEqual([[SessionExitReason.AuthExpired, revision + 1]]);
    expect(getRequestSession()).toBe(request + 1);
    expect(localStorage.getItem('accessToken')).toBeNull();
    expect(localStorage.getItem('refreshToken')).toBeNull();
    await checkSave();
});

test('토큰 확인 보조 경로는 401 응답에서만 세션을 끝낸다', () => {
    const { result } = renderHook(useMovePage, { wrapper: ({ children }) => shell(children) });
    act(() => result.current.movePage({ response: { status: 500 } }));
    expect(exits).not.toHaveBeenCalled();
    act(() => result.current.movePage({ response: { status: 401 } }));
    expect(exits).toHaveBeenCalledTimes(1);
    expect(exits.mock.calls[0][0]).toBe(SessionExitReason.TokenCheckFailed);
    expect(screen.getByTestId('location')).toHaveTextContent('/login');
});

test('교체한 소켓의 지연 종료는 무시하고 현재 소켓이 닫힐 때만 로그인으로 이동한다', async () => {
    class Socket {
        // Like a browser, close() schedules the event. Deliver it after reconnecting.
        close = jest.fn();
    }
    window.WebSocket = Socket as unknown as typeof WebSocket;
    const { result } = renderHook(useWebSocket, {
        wrapper: ({ children }) => shell(<WebSocketProvider>{children}</WebSocketProvider>),
    });
    const ws = result.current;
    const before = getTabSessionRevision();
    const request = getRequestSession();
    act(() => ws.connectWebSocket());
    const old = ws.socket.current!;
    act(() => { ws.disconnectWebSocket(); ws.connectWebSocket(); });
    const current = ws.socket.current!;
    const checkSave = pendingSave();
    act(() => old.onclose!(new CloseEvent('close')));
    expect(ws.socket.current).toBe(current);
    expect(exits).not.toHaveBeenCalled();
    expect(getRequestSession()).toBe(request);
    expect(localStorage.getItem('accessToken')).toBe('token');
    expect(screen.getByTestId('location').textContent).toBe('/');
    act(() => current.onclose!(new CloseEvent('close')));
    expect(exits.mock.calls).toEqual([[SessionExitReason.SocketClosed, before + 1]]);
    expect(ws.socket.current).toBeNull();
    expect(localStorage.getItem('accessToken')).toBeNull();
    expect(screen.getByTestId('location')).toHaveTextContent('/login');
    await checkSave();
});

test('런타임 트랜잭션과 저장소 명령은 공용 exitTabSession을 우회하는 저장소 초기화 명령을 노출하지 않는다', () => {
    const { result } = renderHook(() => ({
        run: useTabTransaction(),
        commands: useTabCommands(),
    }), { wrapper: ({ children }) => <TabsTestRoot>{children}</TabsTestRoot> });
    const txKeys = result.current.run(tx => Object.keys(tx));
    const cmdKeys = Object.keys(result.current.commands);
    expect(txKeys).not.toContain('exitSession');
    expect(txKeys).not.toContain('resetSession');
    expect(cmdKeys).not.toContain('exitSession');
    expect(cmdKeys).not.toContain('resetSession');
});

test('store.run 안에서 세션 종료 뒤 예외가 나도 이전 탭이 되살아나지 않는다', () => {
    const { result } = renderHook(() => ({
        store: useTabsRuntimeStore(),
        read: useReadTabsTransaction(),
        commands: useTabRuntimeCommands(),
    }), {
        wrapper: ({ children }) => (
            <TabsTestRoot initialBoards={[{ id: 's-old', type: 'sql', name: 'query.sql', path: '/', code: 'SELECT 1', savedCode: 'SELECT 1' }] as any}>
                {children}
            </TabsTestRoot>
        ),
    });
    const before = getTabSessionRevision();
    expect(() => {
        act(() => {
            result.current.store.run(() => {
                exitTabSession(SessionExitReason.Logout);
                throw new Error('aborted update');
            });
        });
    }).toThrow('aborted update');
    const nextRevision = before + 1;
    expect(getTabSessionRevision()).toBe(nextRevision);
    expect(result.current.read.getSessionRevision()).toBe(nextRevision);
    expect(result.current.read.getBoards()).toMatchObject([{ id: `s${nextRevision}-t1`, type: 'home' }]);
    expect(result.current.commands.allocateTabId()).toBe(`s${nextRevision}-t2`);
});

test('세션 종료의 파일 큐 알림 시점에는 이미 이전 탭이 사라져 이전 세션 저장을 막는다', async () => {
    const sqlBoard = { id: 'q', type: 'sql', name: 'query.sql', path: '/', code: 'SELECT 1', savedCode: '' };
    const { result } = renderHook(() => ({
        read: useReadTabsTransaction(),
    }), {
        wrapper: ({ children }) => (
            <TabsTestRoot initialBoards={[sqlBoard] as any} initialSelectedTab="q">{children}</TabsTestRoot>
        ),
    });
    const preExitSnapshot = result.current.read.getStateSnapshot();
    let seenBoardsDuringNotify: string[] = [];
    let saveOutcome: Promise<boolean> | undefined;
    const unsubscribe = subscribeFileOperations(() => {
        unsubscribe();
        seenBoardsDuringNotify = result.current.read.getBoards().map(b => b.type);
        saveOutcome = saveBoardFile({
            board: sqlBoard,
            sessionRevision: preExitSnapshot.meta.sessionRevision,
            getSaveBoards: result.current.read.getBoards,
            onSuccess: jest.fn(),
            onUncertain: jest.fn(),
        });
    });
    act(() => exitTabSession(SessionExitReason.AuthExpired));
    expect(seenBoardsDuringNotify).toEqual(['home']);
    await expect(saveOutcome).resolves.toBe(false);
});
