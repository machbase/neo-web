import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { exitTabSession, getTabSessionRevision, SessionExitReason } from '@/features/tabs/runtime/sessionExit';
import { saveViewPath, useAuthExpired } from '@/features/tabs/runtime/useAuthExpired';
import { useToken } from '@/hooks/useToken';
import { BoardHelp } from '@/components/dashboard/controls/BoardPath';
import { boardRoute, isRpcProbeRoute } from '@/utils/boardRoute';
import ErrorBoundary from '@/components/ErrorBoundary';

const PublicApp = lazy(() => import('./public-dashboard/PublicApp'));
const StandaloneView = lazy(() => import('./view/Dashboard/StandaloneView'));
const Login = lazy(() => import('./view/Login/Login'));
const MainApp = lazy(() => import('./MainApp'));

function PublicFailure() {
    const { t } = useTranslation();
    return <div role="alert">{t('error-page.fallback.label')} <button onClick={() => window.location.reload()}>{t('error-page.reload.label')}</button></div>;
}

class PublicErrorBoundary extends Component<{ children: ReactNode }> {
    state = { failed: false };
    static getDerivedStateFromError() { return { failed: true }; }
    render() { return this.state.failed ? <PublicFailure /> : this.props.children; }
}

function AuthEntry({ view }: { view: boolean }) {
    const { pathname, search, hash } = useLocation();
    const navigate = useNavigate();
    const [authenticated, setAuthenticated] = useState<boolean>();
    const checkedSession = useRef(getTabSessionRevision());
    const login = pathname === '/login';
    useAuthExpired(view ? pathname + search + hash : undefined);
    useToken(setAuthenticated);
    useEffect(() => {
        if (authenticated) checkedSession.current = getTabSessionRevision();
        if (authenticated !== false) return;
        if (view) saveViewPath(pathname + search + hash);
        if (!login && checkedSession.current === getTabSessionRevision()) exitTabSession(SessionExitReason.TokenCheckFailed);
        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
        localStorage.removeItem('V$ROLLUP_VER');
        if (!login) navigate('/login', { replace: true });
    }, [authenticated, login, view, pathname, search, hash, navigate]);
    if (authenticated === undefined) return null;
    return (
        <Suspense fallback={null}>
            {login ? (authenticated ? <Navigate replace to="/" /> : <Login />)
                : !authenticated ? null
                : view ? <StandaloneView />
                : pathname === '/' || isRpcProbeRoute(pathname) ? <MainApp />
                : <Navigate replace to="/" />}
        </Suspense>
    );
}

export const Routes = () => {
    const { pathname } = useLocation();
    const { t } = useTranslation();
    const route = boardRoute(pathname);
    if (route.kind === 'invalid') return <div role="alert">{t('extension-ui.invalid-path.label')}</div>;
    if (route.kind === 'board' && !route.path) return <BoardHelp />;
    if (route.kind === 'board') return (
        <PublicErrorBoundary key={pathname}>
            <Suspense fallback={null}><PublicApp /></Suspense>
        </PublicErrorBoundary>
    );
    return <ErrorBoundary><AuthEntry key={pathname === '/login' ? 'login' : 'session'} view={route.kind === 'view'} /></ErrorBoundary>;
};
