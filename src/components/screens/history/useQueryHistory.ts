import { useCallback, useEffect, useRef, useState } from 'react';
import { clearQueryHistory, getQueryHistory, getRecordFailure, type QueryHistoryRead } from '@/api/repository/queryHistory';
import { Toast } from '@/design-system/components';
import { lastDays } from './historyModel';

export type HistoryState = { status: 'loading' } | (QueryHistoryRead & { readAt: number; /** Why the last run is not among them. */ recordFailure?: string });

/** The account's runs, read each time the screen is shown (SQL may have run in another tab meanwhile). */
export function useQueryHistory(aActive: boolean) {
    const [sState, setState] = useState<HistoryState>({ status: 'loading' });
    const sShown = useRef(sState);
    // only the latest request is shown: a read that started before a clear would bring the rows back
    const sTurn = useRef(0);

    const show = useCallback((aState: HistoryState) => {
        sShown.current = aState;
        setState(aState);
    }, []);

    const read = useCallback(
        async (aAsked: boolean) => {
            const sMine = ++sTurn.current;
            const sAnswer = await getQueryHistory(lastDays(Date.now())[0]);
            if (sMine !== sTurn.current) return;
            // rows on screen stay when a later read fails
            if (sAnswer.status === 'error' && sShown.current.status === 'ok') {
                if (aAsked) Toast.error(`Could not refresh the query history. ${sAnswer.reason}`);
                return;
            }
            show({ ...sAnswer, readAt: Date.now(), recordFailure: getRecordFailure() });
        },
        [show],
    );

    useEffect(() => {
        if (!aActive) return;
        void read(false);
        return () => {
            sTurn.current += 1;
        };
    }, [aActive, read]);

    const refresh = useCallback(() => {
        if (sShown.current.status !== 'ok') show({ status: 'loading' });
        void read(true);
    }, [read, show]);

    /** Resolves to why it failed, or null. */
    const clear = useCallback(async () => {
        const sReason = await clearQueryHistory();
        const sNow = sShown.current;
        if (sReason === null && sNow.status === 'ok') {
            sTurn.current += 1;
            show({ ...sNow, runs: [], readAt: Date.now() });
        }
        return sReason;
    }, [show]);

    return { state: sState, refresh, clear };
}
