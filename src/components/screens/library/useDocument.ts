import { useCallback, useEffect, useRef, useState } from 'react';
import { getSharedDoc } from '@/api/repository/workspaceShares';
import { getWorkspaceDoc, getWorkspaceDocContent, type WorkspaceDoc, type WorkspaceDocView, type WorkspaceFailure } from '@/api/repository/workspaceDocs';

interface DocumentState {
    id: string;
    /** The document at its latest version. */
    view?: WorkspaceDocView;
    /** The contents read so far, by version. */
    contents: Record<number, string>;
    /** The versions that could not be read, and why. */
    unread: Record<number, WorkspaceFailure>;
    /** Why the last read failed, and of which version (0: the document itself). */
    failure?: WorkspaceFailure & { revision: number };
    /** The version on screen; 0 is the latest, whichever that is. */
    selected: number;
}

const blank = (aId: string): DocumentState => ({ id: aId, contents: {}, unread: {}, selected: 0 });

const withoutUnread = (aState: DocumentState, aRevision: number): DocumentState => {
    const unread = { ...aState.unread };
    delete unread[aRevision];
    return { ...aState, unread };
};

/** The state once a version was read, or could not be. */
const withContent = (aState: DocumentState, aRevision: number, aResult: Awaited<ReturnType<typeof getWorkspaceDocContent>>): DocumentState =>
    aResult.ok ? { ...withoutUnread(aState, aRevision), contents: { ...aState.contents, [aRevision]: aResult.data } } : { ...aState, unread: { ...aState.unread, [aRevision]: aResult } };

/** One document of My workspace: its latest version, and the content of the version on screen. `aIsShared`: one shared with this account, at its published version. */
export const useDocument = (aId: string, aSummary: WorkspaceDoc | undefined, aIsShared = false) => {
    const [sState, setState] = useState<DocumentState>(() => blank(aId));
    const sShown = sState.id === aId ? sState : blank(aId);
    const sCurrentId = useRef(aId);
    sCurrentId.current = aId;

    // the view taken last: the list can show its version a render before this hook's own state does
    const sTaken = useRef<WorkspaceDocView>();

    /** Whether the document is still the one on screen: another may be picked while a request is out. */
    const isCurrent = useCallback((aDocId: string) => sCurrentId.current === aDocId, []);

    /** Takes a view of the latest version; `hold` keeps the version on screen there, 'picked' only one that was picked. One of another document is not taken. */
    const accept = useCallback((aView: WorkspaceDocView, aHold: boolean | 'picked' = false) => {
        if (sCurrentId.current !== aView.id) return;
        sTaken.current = aView;
        setState((aState) => {
            const sBase = aState.id === aView.id ? aState : blank(aView.id);
            return {
                id: aView.id,
                view: aView,
                contents: { ...sBase.contents, [aView.version]: aView.content },
                unread: sBase.unread,
                selected: aHold ? sBase.selected || (aHold === 'picked' ? 0 : (sBase.view?.version ?? 0)) : 0,
            };
        });
    }, []);

    const read = useCallback(
        async (aRevision = 0, aHold = false) => {
            if (!aId) return;
            setState((aState) => (aState.id === aId ? { ...aState, failure: undefined } : blank(aId)));
            const fail = (aFailure: WorkspaceFailure) => setState((aState) => (aState.id === aId ? { ...aState, failure: { ...aFailure, revision: aRevision } } : aState));
            if (aRevision) {
                setState((aState) => (aState.id === aId ? withoutUnread(aState, aRevision) : aState));
                const sResult = await getWorkspaceDocContent(aId, aRevision).catch(() => undefined);
                if (!sResult || sCurrentId.current !== aId) return;
                setState((aState) => (aState.id === aId ? withContent(aState, aRevision, sResult) : aState));
                if (!sResult.ok) fail(sResult);
            } else {
                const sResult = await (aIsShared ? getSharedDoc : getWorkspaceDoc)(aId).catch(() => undefined);
                if (!sResult || sCurrentId.current !== aId) return;
                if (!sResult.ok) return fail(sResult);
                accept(sResult.data, aHold);
            }
        },
        [aId, accept, aIsShared],
    );

    // the document itself: when it is picked, and when the list, each time it is read, says it has moved on
    const sKnown = sShown.view;
    const sIsCurrent = !!sKnown && (!aSummary || sKnown.version === aSummary.version);
    useEffect(() => {
        const sIsTaken = !!sKnown && sTaken.current?.id === aId && sTaken.current.version === aSummary?.version;
        if (!sIsCurrent && !sIsTaken) void read(0, !!sKnown && sShown.selected !== 0);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [aId, aSummary]);

    // the other versions' contents, one at a time once the document is on screen: what each changed is worked out from them
    const sContents = useRef(sShown.contents);
    sContents.current = sShown.contents;
    useEffect(() => {
        if (!sKnown) return;
        let sLive = true;
        void (async () => {
            for (const { revision } of sKnown.changes) {
                if (sContents.current[revision] !== undefined) continue;
                const sResult = await getWorkspaceDocContent(sKnown.id, revision).catch(() => undefined);
                // another document was picked, a newer version came, or the session ended
                if (!sLive || !sResult) return;
                setState((aState) => (aState.id === sKnown.id && aState.contents[revision] === undefined ? withContent(aState, revision, sResult) : aState));
            }
        })();
        return () => {
            sLive = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sKnown?.id, sKnown?.version]);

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
        /** Every version read so far, and the ones that could not be. */
        contents: sShown.contents,
        unread: sShown.unread,
        latest: sKnown ? sShown.contents[sKnown.version] : undefined,
        failure: sContent === undefined ? sShown.failure : undefined,
        select,
        /** Reads again the version a comparison needs. */
        load: (aRevision: number) => read(aRevision),
        accept,
        isCurrent,
        retry: () => read(sKnown ? sRevision : 0),
    };
};
