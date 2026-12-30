import { useCallback } from 'react';
import type { TFunction } from 'i18next';
import { moveWorkspace, moveWorkspaceDoc, withFolders, type WorkspaceFailure, type WorkspaceList } from '@/api/repository/workspaceDocs';
import { pathOf, useLibrary } from './useLibrary';
import { workspaceFailureText } from './workspaceFailure';

/** Folders one in another, under a workspace. */
export const MAX_FOLDER_DEPTH = 5;

/** What is moved: a document, or a folder with all that is in it. */
export interface Moved {
    kind: 'doc' | 'folder';
    id: string;
}

/** Why it cannot go there: it, or the place, is gone; it would be in itself; its folders would be too deep; its name is taken there. */
export type MoveRefusal = 'gone' | 'place' | 'inside' | 'deep' | 'taken';
export type MoveAnswer = { ok: true } | { ok: false; refusal: MoveRefusal } | { ok: false; failure: WorkspaceFailure };

/** The workspace or folder it is in; undefined when it is not in the list. */
export const placeOf = ({ docs, workspaces }: WorkspaceList, { kind, id }: Moved): string | undefined =>
    kind === 'doc' ? docs.find((aDoc) => aDoc.id === id)?.workspace : workspaces.find((aOne) => aOne.id === id)?.parent;

/** What keeps it from going there, as far as this list tells; nothing where it is already. */
export const moveRefusal = (aList: WorkspaceList, aMoved: Moved, aTo: string): MoveRefusal | undefined => {
    const { docs, workspaces } = aList;
    const sFrom = placeOf(aList, aMoved);
    if (sFrom === undefined) return 'gone';
    if (!workspaces.some(({ id }) => id === aTo)) return 'place';
    if (sFrom === aTo) return;
    if (aMoved.kind === 'doc') {
        const sName = docs.find(({ id }) => id === aMoved.id)?.name;
        return docs.some(({ workspace, name }) => workspace === aTo && name === sName) ? 'taken' : undefined;
    }
    const sInside = withFolders(workspaces, aMoved.id);
    if (sInside.has(aTo)) return 'inside';
    const sName = workspaces.find(({ id }) => id === aMoved.id)?.name;
    if (workspaces.some(({ parent, name }) => parent === aTo && name === sName)) return 'taken';
    const depthOf = (aId: string) => pathOf(workspaces, aId).length;
    const sLevels = Math.max(...[...sInside].map(depthOf)) - depthOf(aMoved.id) + 1;
    // the workspace itself is no folder
    return depthOf(aTo) - 1 + sLevels > MAX_FOLDER_DEPTH ? 'deep' : undefined;
};

export const moveRefusalText = (aRefusal: MoveRefusal, { kind }: Moved, t: TFunction): string => {
    if (aRefusal === 'place') return t('workspace.library.workspace.gone.error');
    if (aRefusal === 'inside') return t('workspace.library.folder.move-inside.error');
    if (aRefusal === 'deep') return t('workspace.library.folder.move-deep.error', { count: MAX_FOLDER_DEPTH });
    if (aRefusal === 'taken') return t(kind === 'doc' ? 'workspace.library.workspace.move-taken.error' : 'workspace.library.folder.move-taken.error');
    return t(kind === 'doc' ? 'workspace.library.missing.body' : 'workspace.library.folder.move-gone.error');
};
export const moveAnswerText = (aAnswer: Exclude<MoveAnswer, { ok: true }>, aMoved: Moved, t: TFunction): string =>
    'refusal' in aAnswer ? moveRefusalText(aAnswer.refusal, aMoved, t) : workspaceFailureText(aAnswer.failure, t);

/**
 * Moves a document or a folder, for the dialog and for a drag alike. The list is read before, as the name may have been taken
 * or the place deleted since, and after, which is what tells whether a move with no clear answer went in. Undefined when
 * it was cancelled with its session.
 */
export const useMove = () => {
    const { reload } = useLibrary();
    return useCallback(
        async (aMoved: Moved, aTo: string): Promise<MoveAnswer | undefined> => {
            const sBefore = await reload();
            if (!sBefore) return;
            if (!sBefore.ok) return { ok: false, failure: sBefore };
            const sRefusal = moveRefusal(sBefore.data, aMoved, aTo);
            if (sRefusal) return { ok: false, refusal: sRefusal };
            if (placeOf(sBefore.data, aMoved) === aTo) return { ok: true };
            const sResult = await (aMoved.kind === 'doc' ? moveWorkspaceDoc : moveWorkspace)(aMoved.id, aTo).catch(() => undefined);
            if (!sResult) return;
            const sAfter = await reload();
            if (sResult.ok || (sAfter?.ok && placeOf(sAfter.data, aMoved) === aTo)) return { ok: true };
            const sSince = sAfter?.ok ? moveRefusal(sAfter.data, aMoved, aTo) : undefined;
            return sSince ? { ok: false, refusal: sSince } : { ok: false, failure: sResult };
        },
        [reload],
    );
};
