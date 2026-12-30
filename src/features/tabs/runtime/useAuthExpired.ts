import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { exitTabSession, getTabSessionRevision, SessionExitReason } from './sessionExit';

export function saveViewPath(path: string) {
    try {
        sessionStorage.setItem('view', JSON.stringify({ path }));
    } catch {
        // A full store can still discard the previous board's return path.
        try { sessionStorage.removeItem('view'); } catch { /* Storage is blocked. */ }
    }
}

export function useAuthExpired(redirect?: string) {
    const navigate = useNavigate();
    useEffect(() => {
        const revision = getTabSessionRevision();
        const expired = () => {
            if (revision !== getTabSessionRevision()) return;
            if (redirect) saveViewPath(redirect);
            exitTabSession(SessionExitReason.AuthExpired);
            localStorage.removeItem('refreshToken');
            navigate('/login');
        };
        window.addEventListener('logoutEvent', expired);
        return () => window.removeEventListener('logoutEvent', expired);
    }, [navigate, redirect]);
}
