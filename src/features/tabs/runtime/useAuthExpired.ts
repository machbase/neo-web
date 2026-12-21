import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { exitTabSession, getTabSessionRevision, SessionExitReason } from './sessionExit';

export function useAuthExpired() {
    const navigate = useNavigate();
    useEffect(() => {
        const revision = getTabSessionRevision();
        const expired = () => {
            if (revision !== getTabSessionRevision()) return;
            exitTabSession(SessionExitReason.AuthExpired);
            localStorage.removeItem('refreshToken');
            navigate('/login');
        };
        window.addEventListener('logoutEvent', expired);
        return () => window.removeEventListener('logoutEvent', expired);
    }, [navigate]);
}
