import { useRef, useState } from 'react';
import { useRecoilState } from 'recoil';
import { getRequestSession } from '@/api/core/requestSession';
import { gSideReadAt } from '@/recoil/sideRead';
import { useTranslation } from 'react-i18next';
import { inlineResponseError, inlineErrorText, type InlineResponseError } from '@/utils/resMessage';

/**
 * One side panel list's read, as Side.State and Side.Refresh show it. The list itself stays where the panel keeps
 * it: `aApply` gets it only from a read that succeeded, is the latest and belongs to this login.
 */
export const useSideRead = <T>(aName: string, aRead: () => Promise<{ success: boolean; data?: T; reason?: string; fallbackUsed?: boolean }>, aApply: (aData: T) => void, aFallback: string) => {
    const { t } = useTranslation();
    const [sReadAt, setReadAt] = useRecoilState(gSideReadAt);
    const [sLoading, setLoading] = useState(false);
    const [sError, setError] = useState<InlineResponseError>();
    const sLatest = useRef(0);

    /** Answers why it failed; undefined when it did not (or no longer matters). */
    const reload = async (): Promise<InlineResponseError | undefined> => {
        const sRequest = ++sLatest.current;
        const sSession = getRequestSession();
        setLoading(true);
        let sFailure: InlineResponseError | undefined;
        let sData: T | undefined;
        try {
            const sRes = await aRead();
            if (sRes.success) sData = sRes.data;
            else sFailure = sRes.fallbackUsed ? { kind: 'local' } : inlineResponseError(sRes);
        } catch {
            sFailure = { kind: 'local' };
        }
        if (sRequest !== sLatest.current) return undefined;
        setLoading(false);
        if (sSession !== getRequestSession()) return undefined;
        setError(sFailure);
        if (sFailure !== undefined) return sFailure;
        aApply(sData as T);
        setReadAt((aPrev) => ({ ...aPrev, [aName]: { at: Date.now(), session: sSession } }));
        return undefined;
    };

    const sLast = sReadAt[aName];
    return { loading: sLoading, error: sError && inlineErrorText(sError, aFallback, t), loadedAt: sLast?.session === getRequestSession() ? sLast.at : undefined, reload };
};
