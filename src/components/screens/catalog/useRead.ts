import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { StageResult } from '@/api/repository/stages';
import { NoAnswerError, StatementError } from '@/api/repository/sysTable';

/** What a stage's read (api/repository/stages) answered, or its failure thrown as useRead takes it. */
export const answered = async <T,>(aAsked: Promise<StageResult<T>>): Promise<T> => {
    const sResult = await aAsked;
    if (sResult.ok) return sResult.data;
    throw new (sResult.unanswered ? NoAnswerError : StatementError)(sResult.reason);
};

export interface Read<T> {
    /** The last answer: it stays while the next one is read. */
    data?: T;
    loading: boolean;
    error?: string;
    /** The server's own words for it; none when it did not answer. */
    reason?: string;
    reload: () => void;
}

/** Reads again whenever `aKey` changes, and not at all while it is null. Only the latest read's answer is kept. */
export const useRead = <T>(aKey: string | null, aRead: () => Promise<T>): Read<T> => {
    const { t } = useTranslation();
    const [sState, setState] = useState<{ key?: string; data?: T; loading: boolean; error?: StatementError }>({ loading: true });
    const sLatest = useRef(0);
    const sRead = useRef(aRead);
    sRead.current = aRead;
    const sKey = useRef(aKey);
    sKey.current = aKey;

    const reload = useCallback(() => {
        const sRequest = ++sLatest.current;
        const finish = (aNext: (aState: { data?: T }) => { data?: T; error?: StatementError }) => {
            if (sRequest === sLatest.current) setState((aState) => ({ key: aState.key, loading: false, ...aNext(aState) }));
        };
        setState((aState) => ({ key: sKey.current ?? undefined, data: aState.data, loading: true }));
        sRead.current().then(
            (data) => finish(() => ({ data })),
            // a request cancelled with its session has nothing to say
            (aError) => finish(({ data }) => ({ data, error: aError instanceof StatementError ? aError : undefined })),
        );
    }, []);

    useEffect(() => {
        if (aKey === null) {
            sLatest.current += 1;
            setState({ loading: false });
        } else reload();
    }, [aKey, reload]);
    useEffect(
        () => () => {
            sLatest.current += 1;
        },
        [],
    );
    // a new key is drawn once before its read begins: that is loading too, not an answer of nothing
    // what the browser says of a request without an answer is in no language of the screen's
    const reason = sState.error instanceof NoAnswerError ? undefined : sState.error?.reason;
    const error = sState.error && (reason || t('workspace.no-response.error'));
    return { data: sState.data, error, reason, loading: aKey !== null && (sState.loading || sState.key !== aKey), reload };
};
