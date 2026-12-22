import { useCallback, useMemo } from 'react';
import { useSetRecoilState } from 'recoil';
import { saveWorkspaceDoc, type WorkspaceDoc } from '@/api/repository/workspaceDocs';
import { LiveText, showTranslatedToast } from '@/i18n/LiveText';
import { Toast } from '@/design-system/components';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { useManagementTabs, useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { gLibraryDocId, gLibraryTabDialog } from '@/recoil/library';
import { isBoardSaved } from '@/utils/boardSaveStatus';
import { docLinkOf, linkToDoc, markSaved } from './docTab';
import { tabContent } from './documentKinds';
import { useLibrary } from './useLibrary';
import { workspaceFailureText } from './workspaceFailure';
import { renameStudio } from '../studio/studioStore';

/** Opens My workspace on a document. */
export const useShowDocument = () => {
    const { open } = useManagementTabs();
    const pick = useSetRecoilState(gLibraryDocId);
    return useCallback(
        (aId: string) => {
            pick(aId);
            open('library', { name: SCREEN_TITLES.library, code: undefined, savedCode: false });
        },
        [open, pick],
    );
};

/** Tabs whose content is on its way: a second save of one waits for its answer. */
const sSaving = new Set<string>();

/** What the editors do with a tab that holds a document of My workspace. */
export const useDocTab = () => {
    const read = useReadTabsTransaction();
    const { updateBoards } = useTabRuntimeCommands();
    const { put, reload } = useLibrary();
    const showDocument = useShowDocument();
    const setDialog = useSetRecoilState(gLibraryTabDialog);

    return useMemo(() => {
        /** Puts the tab on that version, its content as it is. */
        const relink = (aTabId: string, aDoc: Pick<WorkspaceDoc, 'id' | 'name' | 'version'>) =>
            updateBoards((aBoards) => aBoards.map((aBoard) => (aBoard.id === aTabId && docLinkOf(aBoard)?.id === aDoc.id ? linkToDoc(aBoard, aDoc) : aBoard)));

        /**
         * Saves the tab as its document's next version; `aOver` is a newer version to save after. 'none' is a tab that
         * holds no document. Every other end is told here: 'asked' has opened a dialog over the tab.
         */
        const save = async (aTabId: string, aOver?: WorkspaceDoc): Promise<'none' | 'saved' | 'failed' | 'asked'> => {
            const sTab = read.getBoards().find((aBoard) => aBoard.id === aTabId);
            const sLink = docLinkOf(sTab);
            if (!sTab || !sLink) return 'none';
            if (sSaving.has(aTabId)) return 'failed';
            if (!aOver && isBoardSaved(sTab)) {
                showTranslatedToast(Toast.info, (t) => t('workspace.library.tab.unchanged.message', { version: sLink.version }), { id: 'library-save' });
                return 'saved';
            }
            const sDoc: WorkspaceDoc = aOver ?? { id: sLink.id, name: sTab.name, kind: sTab.type, version: sLink.version, updated: 0 };
            sSaving.add(aTabId);
            const sResult = await saveWorkspaceDoc(sDoc, tabContent(sTab))
                .catch(() => undefined)
                .finally(() => sSaving.delete(aTabId));
            // the session ended
            if (!sResult) return 'failed';
            const settle = (aSaved: Pick<WorkspaceDoc, 'id' | 'name' | 'version'>) =>
                updateBoards((aBoards) =>
                    aBoards.map((aBoard) =>
                        aBoard.id === aTabId && docLinkOf(aBoard)?.id === aSaved.id ? markSaved(linkToDoc(aBoard, aSaved), sTab) : aBoard,
                    ),
                );
            if (sResult.ok) {
                settle(sResult.data);
                put(sResult.data);
                showTranslatedToast(Toast.success, (t) => t('workspace.library.tab.saved.success', { version: sResult.data.version }), {
                    id: 'library-save',
                    duration: 8000,
                    action: { label: <LiveText render={(t) => t('workspace.library.tab.see-versions.label')} />, onClick: () => showDocument(sDoc.id) },
                });
                return 'saved';
            }
            if (sResult.cause === 'unread') {
                settle({ ...sDoc, version: sDoc.version + 1 });
                void reload();
                showTranslatedToast(
                    Toast.error,
                    (t) => t('workspace.library.save-unread.error', { name: `v${sDoc.version + 1}`, reason: workspaceFailureText(sResult, t) }),
                    { id: 'library-save' },
                );
                return 'saved';
            }
            if (sResult.cause === 'failed') {
                showTranslatedToast(
                    Toast.error,
                    (t) => t('workspace.library.tab.save-failed.error', { name: sDoc.name, reason: workspaceFailureText(sResult, t) }),
                    {
                        id: 'library-save',
                        duration: 8000,
                        action: { label: <LiveText render={(t) => t('new-board.try-again.label')} />, onClick: () => void save(aTabId, aOver) },
                    },
                );
                return 'failed';
            }
            // a newer version, or none at all: the list says which, and the dialog what can be done
            await reload();
            setDialog({ kind: sResult.cause === 'conflict' ? 'newer' : 'add', tabId: aTabId });
            return 'asked';
        };

        /** The document has another name at `aDoc.version`: its tabs take it, and the ones at the version before move on with it. */
        const carryName = (aDoc: Pick<WorkspaceDoc, 'id' | 'name' | 'version'>) => {
            // an analysis is not in a tab of its own
            renameStudio({ id: aDoc.id, name: aDoc.name, version: aDoc.version });
            updateBoards((aBoards) =>
                aBoards.map((aBoard) => {
                    const sLink = docLinkOf(aBoard);
                    if (sLink?.id !== aDoc.id) return aBoard;
                    return linkToDoc(aBoard, { ...aDoc, version: sLink.version === aDoc.version - 1 ? aDoc.version : sLink.version });
                }),
            );
        };

        return { save, relink, carryName };
    }, [read, updateBoards, put, reload, showDocument, setDialog]);
};
