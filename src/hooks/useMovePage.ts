import { exitTabSession, SessionExitReason } from '@/features/tabs/runtime/sessionExit';
import { useNavigate } from 'react-router-dom';

export function useMovePage() {
    const sNavigate = useNavigate();

    const movePage = (sData: any) => {
        if (sData?.response?.status === 401) {
            exitTabSession(SessionExitReason.TokenCheckFailed);
            sNavigate('/login');
        }
    };

    return { movePage };
}
