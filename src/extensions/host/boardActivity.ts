import { createContext, useContext, useLayoutEffect, useSyncExternalStore } from 'react';
import toast from 'react-hot-toast';
import { useLatest } from '@/components/dashboard/useLatest';

export const BoardActiveContext = createContext(true);
export const BoardActiveProvider = BoardActiveContext.Provider;

function subscribeDocumentVisible(listener: () => void) {
    if (typeof document === 'undefined') return () => {};
    document.addEventListener('visibilitychange', listener);
    return () => { document.removeEventListener('visibilitychange', listener); };
}

function isDocumentVisible() {
    return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

export class BoardRefreshChannel {
    private readonly listeners = new Set<() => void>();

    subscribe(listener: () => void) {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }

    emit() {
        for (const listener of Array.from(this.listeners)) {
            if (!this.listeners.has(listener)) continue;
            try {
                listener();
            } catch (error) {
                let message = 'A board refresh listener failed.';
                try { message = String(error); } catch { /* Extensions may throw non-stringifiable objects. */ }
                toast(message);
            }
        }
    }
}

export const BoardRefreshContext = createContext<BoardRefreshChannel | null>(null);

export function useBoardActive(): boolean {
    const boardActive = useContext(BoardActiveContext);
    const docVisible = useSyncExternalStore(subscribeDocumentVisible, isDocumentVisible, () => true);
    return boardActive && docVisible;
}

export function useBoardRefresh(listener: () => void): void {
    const channel = useContext(BoardRefreshContext);
    const latest = useLatest(listener);
    useLayoutEffect(() => channel?.subscribe(() => {
        if (typeof latest.current === 'function') latest.current();
    }), [channel, latest]);
}
