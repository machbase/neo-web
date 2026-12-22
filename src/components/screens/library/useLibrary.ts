import { useTranslation } from 'react-i18next';
import { workspaceFailureText } from './workspaceFailure';
import { useCallback } from 'react';
import { useRecoilState, useRecoilValue, useSetRecoilState } from 'recoil';
import { getRequestSession } from '@/api/core/requestSession';
import { listWorkspaceDocs, type WorkspaceDoc, type WorkspaceDocView, type WorkspaceResult } from '@/api/repository/workspaceDocs';
import { gLibrary, gLibraryDocId } from '@/recoil/library';
import { isCurUserEqualAdmin } from '@/utils';

let sLatest = 0;

/** The workspace's documents, newest first, and the picked one. SYS's only, until documents can be shared. */
export const useLibrary = () => {
    const { t } = useTranslation();
    const [sState, setState] = useRecoilState(gLibrary);
    const sPicked = useRecoilValue(gLibraryDocId);
    const pick = useSetRecoilState(gLibraryDocId);
    const sAllowed = isCurUserEqualAdmin();

    /** Reads the list again, and answers what it read; undefined when it was cancelled. */
    const reload = useCallback(async (): Promise<WorkspaceResult<WorkspaceDoc[]> | undefined> => {
        if (!sAllowed) return;
        const sRequest = ++sLatest;
        const sSession = getRequestSession();
        const isStale = () => sRequest !== sLatest || sSession !== getRequestSession();
        setState((aState) => ({ ...aState, loading: true }));
        try {
            const sResult = await listWorkspaceDocs();
            if (sSession !== getRequestSession()) return;
            // a later read answers for the list
            if (isStale()) return sResult;
            if (sResult.ok) setState({ docs: sResult.data, loading: false, loadedAt: Date.now() });
            else setState((aState) => ({ ...aState, loading: false, error: sResult }));
            return sResult;
        } catch {
            // cancelled with its session
            if (!isStale()) setState((aState) => ({ ...aState, loading: false }));
        }
    }, [setState, sAllowed]);

    /** What a change answered, in place of the document's row. */
    const put = useCallback(
        ({ id, name, kind, version, updated }: WorkspaceDocView) =>
            setState((aState) => ({
                ...aState,
                docs: [{ id, name, kind, version, updated }, ...aState.docs.filter((aDoc) => aDoc.id !== id)].sort((a, b) => b.updated - a.updated),
            })),
        [setState],
    );
    const drop = useCallback((aId: string) => setState((aState) => ({ ...aState, docs: aState.docs.filter((aDoc) => aDoc.id !== aId) })), [setState]);

    // with none picked yet, the list's first
    return { ...sState, error: sState.error && workspaceFailureText(sState.error, t), allowed: sAllowed, currentId: sPicked || sState.docs[0]?.id || '', pick, reload, put, drop };
};
