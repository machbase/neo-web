import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { invalidateRequestSession } from '@/api/core/requestSession';
import { getLogin } from '@/api/repository/login';
import { fetchRollupVersion } from '@/api/repository/database';
import { exitTabSession, SessionExitReason } from '@/features/tabs/runtime/sessionExit';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import Home from './Home';

const mockConnect = jest.fn();
jest.mock('@/context/WebSocketContext', () => ({
    WebSocketProvider: ({ children }: { children: React.ReactNode }) => children,
    useWebSocket: () => ({ connectWebSocket: mockConnect, disconnectWebSocket: jest.fn() }),
}));
jest.mock('@/api/repository/login', () => ({ getLogin: jest.fn() }));
jest.mock('@/api/repository/database', () => ({ fetchRollupVersion: jest.fn(async () => 'RECENT') }));
jest.mock('@/hooks/useToken', () => ({
    useToken: (ready: (value: boolean) => void) => {
        const { useEffect } = jest.requireActual('react');
        useEffect(() => { ready(true); }, [ready]);
    },
}));
jest.mock('@/components/workspaceNav/WorkspaceNav', () => ({
    __esModule: true,
    default: ({ pServerVersion, pLoginChecked }: any) => <output data-testid="status">{pServerVersion}{pLoginChecked && ' ready'}</output>,
}));
jest.mock('@/hooks/useNeoUpdateStatus', () => ({ useNeoUpdateStatus: () => undefined }));
jest.mock('@/components/console/index', () => () => null);
jest.mock('@/components/mainContent/MainContent', () => () => null);
jest.mock('@/components/side', () => ({ SidePanel: () => null }));
jest.mock('@/components/GlobalChecker', () => ({ GlobalChecker: () => null }));
jest.mock('@/components/modal/EulaModal', () => ({ EulaModal: () => null }));
jest.mock('@/utils/UncaughtErrorHelper', () => ({ UncaughtErrorObserver: jest.fn() }));

const login = { success: true, reason: 'success', server: { version: 'v1' }, shells: [], experimentMode: true };
const originalUnload = window.onbeforeunload;

afterEach(() => {
    window.onbeforeunload = originalUnload;
    localStorage.clear();
    jest.clearAllMocks();
});

function mountHome() {
    let finish!: (reply: any) => void;
    const pending = new Promise<any>(resolve => { finish = resolve; });
    jest.mocked(getLogin).mockReturnValue(pending);
    render(
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <TabsTestRoot><Home /></TabsTestRoot>
        </MemoryRouter>,
    );
    expect(getLogin).toHaveBeenCalledTimes(2);
    return finish;
}

it('initializes the current home and checks rollup once', async () => {
    const finish = mountHome();
    await act(async () => finish(login));
    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(fetchRollupVersion).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('status')).toHaveTextContent('v1 ready');
});

it.each(['logout', 'login'] as const)('ignores both late login checks after %s', async change => {
    const finish = mountHome();
    act(() => {
        if (change === 'logout') exitTabSession(SessionExitReason.Logout);
        else invalidateRequestSession();
    });
    await act(async () => finish(login));
    expect(fetchRollupVersion).not.toHaveBeenCalled();
    expect(mockConnect).not.toHaveBeenCalled();
    expect(screen.getByTestId('status')).toBeEmptyDOMElement();
});

it.each(['failed', 'cancelled'])('keeps the new login tokens after a %s init and cancelled getInfo', async result => {
    let cancel!: () => void;
    const pending = new Promise<never>((_, reject) => { cancel = () => reject(new DOMException('cancelled', 'AbortError')); });
    jest.mocked(getLogin).mockReturnValueOnce(pending);
    const finish = mountHome();
    invalidateRequestSession();
    localStorage.setItem('accessToken', 'new');
    localStorage.setItem('refreshToken', 'new-refresh');
    await act(async () => {
        cancel();
        finish(result === 'failed' ? { success: false } : pending);
    });
    expect(fetchRollupVersion).not.toHaveBeenCalled();
    expect(localStorage.getItem('accessToken')).toBe('new');
    expect(localStorage.getItem('refreshToken')).toBe('new-refresh');
});
