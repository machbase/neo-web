import { showTranslatedToast } from '@/i18n/LiveText';
import { useCallback, useEffect, useRef, useState } from 'react';
import { clearQueryHistory, getQueryHistory, getRecordFailure, type QueryHistoryReason, type QueryRun } from '@/api/repository/queryHistory';
import { Toast } from '@/design-system/components';
import { historyReason, lastDays } from './historyModel';

/** The runs are not being recorded. */
export interface RecordingStopped {
    /** When the first run was not (epoch ms); absent when none was tried. */
    since?: number;
    reason: QueryHistoryReason;
    /** The table is not there any more. */
    gone: boolean;
}
export type HistoryState =
    | { status: 'loading' }
    /** Recording has not been started. */
    | { status: 'off' }
    | { status: 'error'; reason: QueryHistoryReason }
    | { status: 'ok'; runs: QueryRun[]; readAt: number; stopped?: RecordingStopped };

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
                if (aAsked) showTranslatedToast(Toast.error, t => t('workspace.history.refresh.error', { reason: historyReason(sAnswer.reason, t) }));
                return;
            }
            const sFailure = getRecordFailure();
            // the table was dropped: the rows already here stay, with a word on it
            if (sAnswer.status === 'off' && sShown.current.status === 'ok' && sShown.current.runs.length)
                return show({ ...sShown.current, stopped: { since: sFailure?.since, reason: sFailure?.reason ?? { code: 'table-missing' }, gone: true } });
            // with the table back, the next run is recorded
            show(sAnswer.status === 'ok' ? { ...sAnswer, readAt: Date.now(), stopped: sFailure && !sFailure.gone ? sFailure : undefined } : sAnswer);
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

    /** `aAnew`: without the rows that are here. */
    const refresh = useCallback(
        (aAnew = false) => {
            if (aAnew || sShown.current.status !== 'ok') show({ status: 'loading' });
            void read(true);
        },
        [read, show],
    );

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
