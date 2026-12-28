import { useTranslation } from 'react-i18next';
import { workspaceFailureText } from './workspaceFailure';
import { useCallback } from 'react';
import { useRecoilState, useRecoilValue, useSetRecoilState } from 'recoil';
import { getRequestSession } from '@/api/core/requestSession';
import { listWorkspaceDocs, type WorkspaceDoc, type WorkspaceDocView, type WorkspaceResult } from '@/api/repository/workspaceDocs';
import { gLibrary, gLibraryDocId } from '@/recoil/library';
import { forgetDocument, recordDocument } from './recentDocument';

let sLatest = 0;

/** Puts what was read of a document in place of its row in the list, which may have been read before the document was made. */
export const usePutRow = () => {
    const setState = useSetRecoilState(gLibrary);
    return useCallback(
        ({ id, name, kind, version, updated }: WorkspaceDocView) =>
            setState((aState) => ({
                ...aState,
                docs: [{ id, name, kind, version, updated }, ...aState.docs.filter((aDoc) => aDoc.id !== id)].sort((a, b) => b.updated - a.updated),
            })),
        [setState],
    );
};

/** The documents of the account signed in, newest first, and the picked one. */
export const useLibrary = () => {
    const { t } = useTranslation();
    const [sState, setState] = useRecoilState(gLibrary);
    const sPicked = useRecoilValue(gLibraryDocId);
    const pick = useSetRecoilState(gLibraryDocId);
    const putRow = usePutRow();

    /** Reads the list again, and answers what it read; undefined when it was cancelled. */
    const reload = useCallback(async (): Promise<WorkspaceResult<WorkspaceDoc[]> | undefined> => {
        const sRequest = ++sLatest;
        const sSession = getRequestSession();
        const isStale = () => sRequest !== sLatest || sSession !== getRequestSession();
        setState((aState) => ({ ...aState, loading: true }));
        try {
            const sResult = await listWorkspaceDocs();
            if (sSession !== getRequestSession()) return;
            // a later read answers for the list
            if (isStale()) return sResult;
            if (sResult.ok) setState((aState) => ({ ...aState, docs: sResult.data, loading: false, loadedAt: Date.now(), error: undefined }));
            else setState((aState) => ({ ...aState, loading: false, error: sResult }));
            return sResult;
        } catch {
            // cancelled with its session
            if (!isStale()) setState((aState) => ({ ...aState, loading: false }));
        }
    }, [setState]);

    /** What a change answered, in place of the document's row. */
    const put = useCallback(
        (aDoc: WorkspaceDocView) => {
            recordDocument(aDoc);
            putRow(aDoc);
        },
        [putRow],
    );
    const drop = useCallback(
        (aId: string) => {
            forgetDocument(aId);
            setState((aState) => ({ ...aState, docs: aState.docs.filter((aDoc) => aDoc.id !== aId) }));
        },
        [setState],
    );

    /** Whether the document has been deleted, as far as the list tells: one that is not read yet does not. */
    const isGone = (aId: string) => sState.loadedAt !== undefined && !sState.loading && !sState.docs.some(({ id }) => id === aId);

    // with none picked yet, the list's first
    return { ...sState, error: sState.error && workspaceFailureText(sState.error, t), currentId: sPicked || sState.docs[0]?.id || '', pick, reload, put, drop, isGone };
};
