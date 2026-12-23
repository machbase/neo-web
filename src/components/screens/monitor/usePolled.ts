import { useCallback, useEffect, useRef, useState } from 'react';
import { NoAnswerError, StatementError } from '@/api/repository/sysTable';

export interface Polled<T> {
    data?: T;
    /** When `data` was read. */
    readAt?: number;
    /** Why the last read failed. `data` is then the one before it. Empty when the server did not answer: `reasonText` says so. */
    reason?: string;
}

/**
 * Reads when the tab is shown, again every `every` ms while it stays shown and the browser window is visible, and never
 * otherwise. `read` must be stable: another one starts over, without the old answer when `subject` is another one too.
 */
export function usePolled<T>(read: () => Promise<T>, { active, every, subject = '' }: { active: boolean; every: number | null; subject?: string }) {
    const [sState, setState] = useState<Polled<T> & { subject: string }>({ subject });
    const [sRevision, setRevision] = useState(0);
    const [sIsReading, setReading] = useState(false);
    const sLastRead = useRef(0);

    useEffect(() => {
        if (!active) return;
        let sIsLive = true;
        let sIsPending = false;
        let sIsFirst = true;
        const load = async () => {
            if (sIsPending || document.visibilityState === 'hidden') return;
            sIsPending = true;
            sIsFirst = false;
            setReading(true);
            sLastRead.current = Date.now();
            try {
                const sData = await read();
                if (sIsLive) setState({ subject, data: sData, readAt: Date.now() });
            } catch (aError) {
                const sReason = aError instanceof NoAnswerError ? '' : aError instanceof StatementError ? (aError.reason ?? '') : aError instanceof Error ? aError.message : String(aError);
                if (sIsLive) setState((aState) => ({ ...(aState.subject === subject ? aState : {}), subject, reason: sReason }));
            } finally {
                sIsPending = false;
                if (sIsLive) setReading(false);
            }
        };
        void load();
        const sTimer = every === null ? undefined : window.setInterval(load, every);
        const onVisible = () => {
            // opened while the window was hidden, or due since
            if (sIsFirst || sLastRead.current + (every ?? Infinity) <= Date.now()) void load();
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            sIsLive = false;
            window.clearInterval(sTimer);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [active, every, read, subject, sRevision]);

    const refresh = useCallback(() => setRevision((aRevision) => aRevision + 1), []);
    const sPolled: Polled<T> = sState.subject === subject ? sState : {};
    return { ...sPolled, reading: sIsReading, refresh };
}
