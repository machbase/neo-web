import { useTranslation } from 'react-i18next';
import { workspaceFailureText } from './workspaceFailure';
import { useCallback } from 'react';
import { useRecoilState, useRecoilValue, useSetRecoilState } from 'recoil';
import type { WorkspaceShare } from '@/api/repository/workspaceAccess';
import { listAllShares, listSharedDocs } from '@/api/repository/workspaceShares';
import { getRequestSession } from '@/api/core/requestSession';
import { listWorkspaceDocs, type WorkspaceDoc, type WorkspaceDocView, type WorkspaceResult } from '@/api/repository/workspaceDocs';
import { gLibrary, gLibraryDocId } from '@/recoil/library';
import { isCurUserEqualAdmin } from '@/utils';
import { forgetDocument, recordDocument } from './recentDocument';

let sLatest = 0;
let sLatestShares = 0;

/** Who sees a document besides its owner, and at which version. */
export interface Sharing {
    /** The accounts' names. */
    accounts: readonly string[];
    version: number;
}

/** Puts what was read of a document in place of its row in the list, which may have been read before the document was made. */
export const usePutRow = () => {
    const setState = useSetRecoilState(gLibrary);
    return useCallback(
        ({ id, name, kind, version, updated, published }: WorkspaceDocView) =>
            setState((aState) => ({
                ...aState,
                docs: [{ id, name, kind, version, updated, published }, ...aState.docs.filter((aDoc) => aDoc.id !== id)].sort((a, b) => b.updated - a.updated),
            })),
        [setState],
    );
};

/**
 * The workspace's documents, newest first, and the picked one. SYS's own; another account has the ones shared with it,
 * to view. `allowed` tells the two apart: whether documents can be made and changed.
 */
export const useLibrary = () => {
    const { t } = useTranslation();
    const [sState, setState] = useRecoilState(gLibrary);
    const sPicked = useRecoilValue(gLibraryDocId);
    const pick = useSetRecoilState(gLibraryDocId);
    const putRow = usePutRow();
    const sAllowed = isCurUserEqualAdmin();

    /** Reads again whom the documents are shared with. One that fails leaves it unknown: "only you" is not to be said of a document that may be shared. */
    const reloadShares = useCallback(async () => {
        const sRequest = ++sLatestShares;
        const sSession = getRequestSession();
        let sResult: Awaited<ReturnType<typeof listAllShares>> | undefined;
        try {
            sResult = await listAllShares();
        } catch {
            // cancelled with its session
        }
        if (sRequest !== sLatestShares || sSession !== getRequestSession()) return;
        setState((aState) => ({ ...aState, shares: sResult?.ok ? sResult.data : undefined, sharesUnread: !!sResult && !sResult.ok }));
    }, [setState]);

    /** Reads the list again, and answers what it read; undefined when it was cancelled. */
    const reload = useCallback(async (): Promise<WorkspaceResult<WorkspaceDoc[]> | undefined> => {
        const sRequest = ++sLatest;
        const sSession = getRequestSession();
        const isStale = () => sRequest !== sLatest || sSession !== getRequestSession();
        setState((aState) => ({ ...aState, loading: true }));
        // only SYS can read whom its documents are shared with
        if (sAllowed) void reloadShares();
        try {
            const sResult = await (sAllowed ? listWorkspaceDocs : listSharedDocs)();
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
    }, [setState, sAllowed, reloadShares]);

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

    /** Whom the document is shared with now, before they are all read again. */
    const putShares = useCallback(
        (aId: string, aShares: WorkspaceShare[]) => setState((aState) => (aState.shares ? { ...aState, shares: { ...aState.shares, [aId]: aShares } } : aState)),
        [setState],
    );

    /** Who sees the document: null when only its owner does, undefined while that is not known. It takes a version to see and an account to see it. */
    const sharingOf = ({ id, published }: Pick<WorkspaceDoc, 'id' | 'published'>): Sharing | null | undefined => {
        if (!published) return null;
        const sShares = sState.shares && (sState.shares[id] ?? []);
        return sShares && (sShares.length ? { accounts: sShares.map(({ account }) => account), version: published } : null);
    };

    /** Whether the document has been deleted, as far as the list tells: one that is not read yet does not. */
    const isGone = (aId: string) => sState.loadedAt !== undefined && !sState.loading && !sState.docs.some(({ id }) => id === aId);

    // with none picked yet, the list's first
    return { ...sState, error: sState.error && workspaceFailureText(sState.error, t), allowed: sAllowed, currentId: sPicked || sState.docs[0]?.id || '', pick, reload, put, putShares, drop, isGone, sharingOf, reloadShares };
};
