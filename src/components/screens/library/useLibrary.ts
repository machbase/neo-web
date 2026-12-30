import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { workspaceFailureText } from './workspaceFailure';
import { useCallback } from 'react';
import { useRecoilState, useRecoilValue, useSetRecoilState } from 'recoil';
import { getRequestSession } from '@/api/core/requestSession';
import { arrangeWorkspaces, listWorkspaceDocs, type Workspace, type WorkspaceDocView, type WorkspaceList, type WorkspaceResult } from '@/api/repository/workspaceDocs';
import { gLibrary, gLibraryDocId, gLibraryWorkspace, type LibraryState } from '@/recoil/library';
import { forgetDocument, recordDocument } from './recentDocument';

let sLatest = 0;

export const workspaceName = ({ name }: Workspace, t: TFunction): string => name ?? t('workspace.library.workspace.default.label');

/** The workspace and the folders down to this one, itself the last. */
export const pathOf = (aWorkspaces: readonly Workspace[], aId: string | undefined): Workspace[] => {
    const sOne = aWorkspaces.find(({ id }) => id === aId);
    return sOne ? [...pathOf(aWorkspaces, sOne.parent), sOne] : [];
};
/** That path in words, for where a folder is named away from the tree. */
export const pathName = (aWorkspaces: readonly Workspace[], aId: string, t: TFunction): string =>
    pathOf(aWorkspaces, aId)
        .map((aOne) => workspaceName(aOne, t))
        .join(' / ');
/** The same with what is between its ends left out, for where there is little room. */
export const shortPathName = (aWorkspaces: readonly Workspace[], aId: string, t: TFunction): string => {
    const sNames = pathOf(aWorkspaces, aId).map((aOne) => workspaceName(aOne, t));
    return (sNames.length > 2 ? [sNames[0], '…', sNames[sNames.length - 1]] : sNames).join(' / ');
};

const arrange = (aState: LibraryState, aChange: Partial<WorkspaceList>): LibraryState => ({ ...aState, ...arrangeWorkspaces({ docs: aState.docs, workspaces: aState.workspaces, ...aChange }) });

/** Puts what was read of a document in place of its row in the list, which may have been read before the document was made. */
export const usePutRow = () => {
    const setState = useSetRecoilState(gLibrary);
    return useCallback(
        ({ id, name, kind, version, updated, workspace }: WorkspaceDocView) =>
            setState((aState) =>
                arrange(aState, {
                    docs: [{ id, name, kind, version, updated, workspace }, ...aState.docs.filter((aDoc) => aDoc.id !== id)].sort((a, b) => b.updated - a.updated),
                }),
            ),
        [setState],
    );
};

/** The documents and workspaces of the account signed in, the documents newest first, and the picked one. */
export const useLibrary = () => {
    const { t } = useTranslation();
    const [sState, setState] = useRecoilState(gLibrary);
    const sPicked = useRecoilValue(gLibraryDocId);
    const pick = useSetRecoilState(gLibraryDocId);
    const putRow = usePutRow();
    const [sSavedIn, setSavedIn] = useRecoilState(gLibraryWorkspace);

    /** Reads the list again, and answers what it read; undefined when it was cancelled. */
    const reload = useCallback(async (): Promise<WorkspaceResult<WorkspaceList> | undefined> => {
        const sRequest = ++sLatest;
        const sSession = getRequestSession();
        const isStale = () => sRequest !== sLatest || sSession !== getRequestSession();
        setState((aState) => ({ ...aState, loading: true }));
        try {
            const sResult = await listWorkspaceDocs();
            if (sSession !== getRequestSession()) return;
            // a later read answers for the list
            if (isStale()) return sResult;
            if (sResult.ok) setState((aState) => ({ ...aState, ...sResult.data, loading: false, loadedAt: Date.now(), error: undefined }));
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

    const addWorkspace = useCallback((aNew: Workspace) => setState((aState) => arrange(aState, { workspaces: [...aState.workspaces, aNew] })), [setState]);
    const renameRow = useCallback(
        (aId: string, aName: string) =>
            setState((aState) => arrange(aState, { workspaces: aState.workspaces.map((aOne) => (aOne.id === aId ? { ...aOne, name: aName } : aOne)) })),
        [setState],
    );
    const rememberWorkspace = (aId: string) => setSavedIn({ id: aId, after: sPicked });

    /** Whether the document has been deleted, as far as the list tells: one that is not read yet does not. */
    const isGone = (aId: string) => sState.loadedAt !== undefined && !sState.loading && !sState.docs.some(({ id }) => id === aId);

    const has = (aId?: string) => sState.workspaces.some(({ id }) => id === aId);
    const sSeenIn = sState.docs.find(({ id }) => id === sPicked)?.workspace;
    /** Where the next document is offered to go: with the one looked at, or saved last; with neither, the list's first workspace. */
    const currentWorkspace = sSavedIn.after === sPicked && has(sSavedIn.id) ? sSavedIn.id : has(sSeenIn) ? sSeenIn! : sState.workspaces[0].id;
    /** The names of the workspace and folders the document is in; undefined for one the list does not have. */
    const workspaceNameOf = (aId: string) => {
        const sDoc = sState.docs.find(({ id }) => id === aId);
        return (sDoc && shortPathName(sState.workspaces, sDoc.workspace, t)) || undefined;
    };
    return {
        ...sState,
        error: sState.error && workspaceFailureText(sState.error, t),
        /** The picked one; '' while none is. */
        currentId: sPicked,
        currentWorkspace,
        workspaceNameOf,
        pick,
        reload,
        put,
        drop,
        addWorkspace,
        renameRow,
        rememberWorkspace,
        isGone,
    };
};
