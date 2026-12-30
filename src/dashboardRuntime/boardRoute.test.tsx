import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Routes } from '@/Routes';
import { useToken } from '@/hooks/useToken';
import { getRequestSession } from '@/api/core/requestSession';
import { getTabSessionRevision } from '@/features/tabs/runtime/sessionExit';
import { boardRoute } from '@/utils/boardRoute';

jest.mock('@/hooks/useToken', () => ({ useToken: jest.fn() }));
jest.mock('@/view/Home/Home', () => () => null);
jest.mock('@/plugin/monaco', () => ({ setMonacoConfig: jest.fn() }));
jest.mock('@/components/rpcProbe/RpcProbe', () => () => <span>probe</span>);
jest.mock('@/view/Dashboard/DashboardView', () => () => <span>dashboard</span>);
jest.mock('@/view/Login/Login', () => () => <span>signin</span>);
jest.mock('@/public-dashboard/PublicApp', () => () => <span>shared</span>);

function enter(path: string) {
    render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }} initialEntries={[path]}><Routes /></MemoryRouter>);
}
afterEach(() => { jest.restoreAllMocks(); jest.resetAllMocks(); sessionStorage.clear(); localStorage.clear(); });

it.each(['/%62oard/%ZZ', '/%62oard/%E0%A4', '/view/%ZZ'])('rejects %s before token checks or loading', path => {
    localStorage.setItem('accessToken', 'keep');
    enter(path);
    expect(useToken).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(localStorage.getItem('accessToken')).toBe('keep');
    expect(sessionStorage.length).toBe(0);
});
it('keeps encoded public routes anonymous', async () => {
    enter('/%62oard/a.dsh');
    await screen.findByText('shared');
    expect(useToken).not.toHaveBeenCalled();
    expect(sessionStorage.length + localStorage.length).toBe(0);
});
it('keeps case sensitivity', () => {
    expect(boardRoute('/BOARD/test').kind).toBe('other');
    enter('/BOARD/test');
    expect(useToken).toHaveBeenCalled();
});
it.each(['/rpcprobe', '/rpcprobe/', '/RpcProbe/'])('opens the authenticated probe at %s', async path => {
    jest.mocked(useToken).mockImplementationOnce(set => set(true));
    enter(path);
    expect(await screen.findByText('probe')).toBeVisible();
});
it.each([
    ['/View/test.dsh', 'test.dsh'],
    ['/VIEW/config/test.dsh', 'config/test.dsh'],
    ['/View/Mixed%252FName.dsh', 'Mixed%2FName.dsh'],
])('records the original path at %s after expiration', async (pathname, file) => {
    jest.mocked(useToken).mockImplementationOnce(set => set(true));
    const path = pathname + '?a=b#here';
    enter(path);
    expect(await screen.findByText('dashboard')).toBeVisible();
    expect(boardRoute(pathname)).toEqual({ kind: 'view', path: file });
    expect(sessionStorage.getItem('view')).toBeNull();
    fireEvent(window, new Event('logoutEvent'));
    expect(sessionStorage.getItem('view')).toBe(JSON.stringify({ path }));
});
it.each(['/view/x%252Fy.dsh?a=b#here', '/View/Mixed%252FName.dsh?a=b#here'])('keeps the original unauthenticated path %s in this tab', async path => {
    jest.mocked(useToken).mockImplementationOnce(set => set(false));
    enter(path);
    await waitFor(() => expect(sessionStorage.getItem('view')).toBe(JSON.stringify({ path })));
    expect(localStorage.getItem('view')).toBeNull();
});

it('ends the session and opens login when the browser blocks return-path storage', async () => {
    const revision = getTabSessionRevision();
    const request = getRequestSession();
    const keys = ['accessToken', 'refreshToken', 'V$ROLLUP_VER'];
    keys.forEach(key => localStorage.setItem(key, 'old'));
    jest.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
        throw new DOMException('Storage blocked', 'SecurityError');
    });
    jest.mocked(useToken).mockImplementation(jest.requireActual('@/hooks/useToken').useToken);
    enter('/view/example.dsh');
    expect(await screen.findByText('signin')).toBeVisible();
    expect(getTabSessionRevision()).toBe(revision + 1);
    expect(getRequestSession()).toBe(request + 1);
    keys.forEach(key => expect(localStorage.getItem(key)).toBeNull());
});

it.each(['/board', '/board/', '/%62oard/'])('shows help without starting the public loader at %s', path => {
    enter(path);
    expect(screen.getByRole('heading')).toBeVisible();
    expect(useToken).not.toHaveBeenCalled();
    expect(screen.queryByText('shared')).toBeNull();
});
