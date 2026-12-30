import { useContext, useLayoutEffect, useSyncExternalStore } from 'react';
import { useLatest } from '@/hooks/useLatest';
import { BoardActiveContext, BoardRefreshContext } from '@/dashboardRuntime/boardContext';
export { BoardActiveContext, BoardActiveProvider, BoardRefreshChannel, BoardRefreshContext } from '@/dashboardRuntime/boardContext';

function subscribeDocumentVisible(listener: () => void) {
    if (typeof document === 'undefined') return () => {};
    document.addEventListener('visibilitychange', listener);
    return () => { document.removeEventListener('visibilitychange', listener); };
}

function isDocumentVisible() {
    return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

export function useBoardActive(): boolean {
    const boardActive = useContext(BoardActiveContext);
    const docVisible = useSyncExternalStore(subscribeDocumentVisible, isDocumentVisible, () => true);
    return boardActive && docVisible;
}

export function useBoardRefresh(listener: () => void): void {
    const channel = useContext(BoardRefreshContext);
    const latest = useLatest(listener);
    useLayoutEffect(() => channel?.subscribe(() => {
        if (typeof latest.current === 'function') return latest.current();
    }), [channel, latest]);
}
