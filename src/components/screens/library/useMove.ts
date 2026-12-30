import { useCallback } from 'react';
import type { TFunction } from 'i18next';
import { arrangeWorkspaces, moveToWorkspace, withFolders, type WorkspaceFailure, type WorkspaceList } from '@/api/repository/workspaceDocs';
import { formatCount } from '@/components/screens/history/historyModel';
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
export type MoveRefused = { one: Moved; name: string } & ({ refusal: MoveRefusal } | { failure: WorkspaceFailure });
export interface MoveAnswer {
    /** Of those given, without the ones that were there already: what is in a folder that moved has moved. */
    moved: Moved[];
    total: number;
    /** What stayed. A folder stands for what was given with it. */
    refused: MoveRefused[];
}

/** The workspace or folder it is in; undefined when it is not in the list. */
export const placeOf = ({ docs, workspaces }: WorkspaceList, { kind, id }: Moved): string | undefined =>
    kind === 'doc' ? docs.find((aDoc) => aDoc.id === id)?.workspace : workspaces.find((aOne) => aOne.id === id)?.parent;

export const nameOf = ({ docs, workspaces }: WorkspaceList, { kind, id }: Moved): string => (kind === 'doc' ? docs : workspaces).find((aOne) => aOne.id === id)?.name ?? '';

const isSame = (a: Moved, b: Moved) => a.kind === b.kind && a.id === b.id;
/** Of these, the one it goes with: the outermost folder it is in, or itself. */
const carrierOf = (aList: WorkspaceList, aOnes: readonly Moved[], aOne: Moved): Moved => {
    const sPath = pathOf(aList.workspaces, placeOf(aList, aOne)).map(({ id }) => id);
    const sOuter = sPath.find((aId) => aOnes.some(({ kind, id }) => kind === 'folder' && id === aId));
    return sOuter ? { kind: 'folder', id: sOuter } : aOne;
};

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

/** Which of these go there, one after another: two of one name cannot both. */
export const judgeMove = (aList: WorkspaceList, aOnes: readonly Moved[], aTo: string) => {
    let sList = aList;
    const going: Moved[] = [];
    const refused: MoveRefused[] = [];
    for (const one of aOnes.filter((aOne) => isSame(carrierOf(aList, aOnes, aOne), aOne))) {
        const refusal = moveRefusal(sList, one, aTo);
        if (refusal) refused.push({ one, name: nameOf(aList, one), refusal });
        else if (placeOf(sList, one) !== aTo) {
            going.push(one);
            const { docs, workspaces } = sList;
            sList =
                one.kind === 'doc'
                    ? { docs: docs.map((aDoc) => (aDoc.id === one.id ? { ...aDoc, workspace: aTo } : aDoc)), workspaces }
                    : arrangeWorkspaces({ docs, workspaces: workspaces.map((aFolder) => (aFolder.id === one.id ? { ...aFolder, parent: aTo } : aFolder)) });
        }
    }
    return { going, refused };
};

/** The first few names, and how many more. */
const NAMES_SHOWN = 3;
export const someNames = (aNames: readonly string[], t: TFunction): string => {
    const names = aNames.slice(0, NAMES_SHOWN).join(', ');
    const count = aNames.length - NAMES_SHOWN;
    return count > 0 ? t('workspace.library.move-many.more.message', { names, count, countText: formatCount(count) }) : names;
};
export const refusedText = (aRefused: MoveRefused, t: TFunction): string =>
    'refusal' in aRefused ? moveRefusalText(aRefused.refusal, aRefused.one, t) : workspaceFailureText(aRefused.failure, t);
/** What stayed, a line for each reason. */
export const refusedLines = (aRefused: readonly MoveRefused[], t: TFunction): string[] => {
    const sNames = new Map<string, string[]>();
    for (const aOne of aRefused) {
        const sReason = refusedText(aOne, t);
        sNames.set(sReason, [...(sNames.get(sReason) ?? []), aOne.name]);
    }
    return [...sNames].map(([reason, aNames]) => t('workspace.library.move-many.reason.message', { names: someNames(aNames, t), reason }));
};
/** What came of a move to the place of this name. */
export const moveAnswerText = ({ moved, total, refused }: MoveAnswer, aPlace: string, t: TFunction): string => {
    if (!refused.length)
        return total > 1
            ? t('workspace.library.move-many.success', { count: total, countText: formatCount(total), name: aPlace })
            : t('workspace.library.workspace.move.success', { name: aPlace });
    if (total === 1) return `${t(refused[0].one.kind === 'doc' ? 'workspace.library.workspace.move.error' : 'workspace.library.folder.move.error')} ${refusedText(refused[0], t)}`;
    const sCounts = { count: total, totalText: formatCount(total), countText: formatCount(moved.length) };
    return [t(moved.length ? 'workspace.library.move-many.part.message' : 'workspace.library.move-many.error', sCounts), ...refusedLines(refused, t)].join('\n');
};

/**
 * Moves documents and folders, for the dialog and for a drag alike: those that can go do, in one statement. The list is read
 * before, as a name may have been taken or the place deleted since, and after, which is what tells whether a move with no clear
 * answer went in. Undefined when it was cancelled with its session.
 */
export const useMove = () => {
    const { docs, workspaces, reload } = useLibrary();
    return useCallback(
        async (aOnes: readonly Moved[], aTo: string): Promise<MoveAnswer | undefined> => {
            const sBefore = await reload();
            if (!sBefore) return;
            const sKnown = { docs, workspaces };
            if (!sBefore.ok) return { moved: [], total: aOnes.length, refused: aOnes.map((one) => ({ one, name: nameOf(sKnown, one), failure: sBefore })) };
            const sList = sBefore.data;
            const { going, refused } = judgeMove(sList, aOnes, aTo);
            const sRefused = refused.map((aOne) => ({ ...aOne, name: aOne.name || nameOf(sKnown, aOne.one) }));
            if (going.length) {
                const sResult = await moveToWorkspace(
                    going.map(({ id }) => id),
                    aTo,
                ).catch(() => undefined);
                if (!sResult) return;
                const sAfter = await reload();
                for (const one of going) {
                    if (sAfter?.ok && placeOf(sAfter.data, one) === aTo) continue;
                    const refusal = sAfter?.ok ? moveRefusal(sAfter.data, one, aTo) : undefined;
                    if (refusal) sRefused.push({ one, name: nameOf(sList, one), refusal });
                    else if (!sResult.ok) sRefused.push({ one, name: nameOf(sList, one), failure: sResult });
                }
            }
            const sWith = aOnes.map((aOne) => ({ one: aOne, carrier: carrierOf(sList, aOnes, aOne) }));
            const sStayed = sWith.filter(({ carrier }) => sRefused.some(({ one }) => isSame(one, carrier)));
            const sMoved = sWith.filter(({ carrier }) => going.some((aOne) => isSame(aOne, carrier)) && !sRefused.some(({ one }) => isSame(one, carrier)));
            // another window may have put them all there
            const moved = (sMoved.length || sStayed.length ? sMoved : sWith).map(({ one }) => one);
            return { moved, total: moved.length + sStayed.length, refused: sRefused };
        },
        [docs, workspaces, reload],
    );
};
