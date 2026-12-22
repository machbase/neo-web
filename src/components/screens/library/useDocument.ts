import { useCallback, useEffect, useRef, useState } from 'react';
import { getWorkspaceDoc, getWorkspaceDocContent, type WorkspaceDoc, type WorkspaceDocView, type WorkspaceFailure } from '@/api/repository/workspaceDocs';

interface DocumentState {
    id: string;
    /** The document at its latest version. */
    view?: WorkspaceDocView;
    /** The contents read so far, by version. */
    contents: Record<number, string>;
    /** Why the last read failed, and of which version (0: the document itself). */
    failure?: WorkspaceFailure & { revision: number };
    /** The version on screen; 0 is the latest, whichever that is. */
    selected: number;
}

const blank = (aId: string): DocumentState => ({ id: aId, contents: {}, selected: 0 });

/** One document of My workspace: its latest version, and the content of the version on screen. */
export const useDocument = (aId: string, aSummary: WorkspaceDoc | undefined) => {
    const [sState, setState] = useState<DocumentState>(() => blank(aId));
    const sShown = sState.id === aId ? sState : blank(aId);
    const sCurrentId = useRef(aId);
    sCurrentId.current = aId;

    // the view taken last: the list can show its version a render before this hook's own state does
    const sTaken = useRef<WorkspaceDocView>();

    /** Whether the document is still the one on screen: another may be picked while a request is out. */
    const isCurrent = useCallback((aDocId: string) => sCurrentId.current === aDocId, []);

    /** Takes a view of the latest version; `hold` keeps the version on screen there. One of another document is not taken. */
    const accept = useCallback((aView: WorkspaceDocView, aHold = false) => {
        if (sCurrentId.current !== aView.id) return;
        sTaken.current = aView;
        setState((aState) => {
            const sBase = aState.id === aView.id ? aState : blank(aView.id);
            return {
                id: aView.id,
                view: aView,
                contents: { ...sBase.contents, [aView.version]: aView.content },
                selected: aHold ? sBase.selected || (sBase.view?.version ?? 0) : 0,
            };
        });
    }, []);

    const read = useCallback(
        async (aRevision = 0, aHold = false) => {
            if (!aId) return;
            setState((aState) => (aState.id === aId ? { ...aState, failure: undefined } : blank(aId)));
            const fail = (aFailure: WorkspaceFailure) => setState((aState) => (aState.id === aId ? { ...aState, failure: { ...aFailure, revision: aRevision } } : aState));
            if (aRevision) {
                const sResult = await getWorkspaceDocContent(aId, aRevision).catch(() => undefined);
                if (!sResult || sCurrentId.current !== aId) return;
                if (!sResult.ok) return fail(sResult);
                setState((aState) => (aState.id === aId ? { ...aState, contents: { ...aState.contents, [aRevision]: sResult.data } } : aState));
            } else {
                const sResult = await getWorkspaceDoc(aId).catch(() => undefined);
                if (!sResult || sCurrentId.current !== aId) return;
                if (!sResult.ok) return fail(sResult);
                accept(sResult.data, aHold);
            }
        },
        [aId, accept],
    );

    // the document itself: when it is picked, and when the list says it has moved on
    const sKnown = sShown.view;
    const sIsCurrent = !!sKnown && (!aSummary || sKnown.version === aSummary.version);
    useEffect(() => {
        const sIsTaken = !!sKnown && sTaken.current?.id === aId && sTaken.current.version === aSummary?.version;
        if (!sIsCurrent && !sIsTaken) void read(0, !!sKnown && sShown.selected !== 0);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [aId, aSummary?.version]);

    const sRevision = sShown.selected || sKnown?.version || 0;
    const sContent = sShown.contents[sRevision];

    const select = (aRevision: number) => {
        if (!sKnown) return;
        const sNext = aRevision === sKnown.version ? 0 : aRevision;
        setState((aState) => ({ ...aState, selected: sNext, failure: undefined }));
        if (sShown.contents[aRevision] === undefined) void read(aRevision);
    };

    return {
        view: sKnown,
        /** The version on screen. */
        revision: sRevision,
        /** Its content; undefined until it is read. */
        content: sContent as string | undefined,
        latest: sKnown ? sShown.contents[sKnown.version] : undefined,
        failure: sContent === undefined ? sShown.failure : undefined,
        select,
        accept,
        isCurrent,
        retry: () => read(sKnown ? sRevision : 0),
    };
};
