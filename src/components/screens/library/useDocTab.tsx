import { useCallback, useMemo } from 'react';
import { useSetRecoilState } from 'recoil';
import { saveWorkspaceDoc, type WorkspaceDoc } from '@/api/repository/workspaceDocs';
import { LiveText, showTranslatedToast } from '@/i18n/LiveText';
import { Toast } from '@/design-system/components';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { useManagementTabs, useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { gLibraryDocId, gLibraryTabDialog } from '@/recoil/library';
import { useAtomTransaction } from '@/recoil/useAtomTransaction';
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

/** Tabs whose content is on its way. */
const sSaving = new Set<string>();
/** The ones asked to be saved again meanwhile: what was changed since goes after the answer. */
const sAgain = new Set<string>();

/** What the editors do with a tab that holds a document of My workspace. */
export const useDocTab = () => {
    const read = useReadTabsTransaction();
    const { updateBoards } = useTabRuntimeCommands();
    const { put, reload } = useLibrary();
    const showDocument = useShowDocument();
    const transact = useAtomTransaction();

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
            if (sSaving.has(aTabId)) {
                sAgain.add(aTabId);
                return 'failed';
            }
            if (!aOver && isBoardSaved(sTab)) {
                showTranslatedToast(Toast.info, (t) => t('workspace.library.tab.unchanged.message', { version: sLink.version }), { id: 'library-save' });
                return 'saved';
            }
            const sDoc: WorkspaceDoc = aOver ?? { id: sLink.id, name: sTab.name, kind: sTab.type, version: sLink.version, updated: 0 };
            sSaving.add(aTabId);
            const sResult = await saveWorkspaceDoc(sDoc, tabContent(sTab))
                .catch(() => undefined)
                .finally(() => sSaving.delete(aTabId));
            const sIsAsked = sAgain.delete(aTabId);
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
                const sNow = read.getBoards().find((aBoard) => aBoard.id === aTabId);
                if (sIsAsked && sNow && !isBoardSaved(sNow)) return save(aTabId);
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
            const tellFailed = () => {
                showTranslatedToast(
                    Toast.error,
                    (t) => t('workspace.library.tab.save-failed.error', { name: sDoc.name, reason: workspaceFailureText(sResult, t) }),
                    {
                        id: 'library-save',
                        duration: 8000,
                        action: { label: <LiveText render={(t) => t('new-board.try-again.label')} />, onClick: () => void save(aTabId, aOver) },
                    },
                );
                return 'failed' as const;
            };
            if (sResult.cause === 'failed') return tellFailed();
            // a newer version, or none at all: the list says which, and the dialog what can be done
            await reload();
            const sIsShown = transact(({ get, set }) => {
                const sOpen = get(gLibraryTabDialog);
                // another tab's stays, with what is typed in it
                if (sOpen && sOpen.tabId !== aTabId) return false;
                set(gLibraryTabDialog, { kind: sResult.cause === 'conflict' ? 'newer' : 'add', tabId: aTabId });
                return true;
            });
            return sIsShown ? 'asked' : tellFailed();
        };

        /** `aDoc.version` holds what the version before it did, being its new name or its publication: tabs at that one move on to it, and all take the name. */
        const carryOn = (aDoc: Pick<WorkspaceDoc, 'id' | 'name' | 'version'>) => {
            // an analysis is not in a tab of its own
            renameStudio({ id: aDoc.id, name: aDoc.name, version: aDoc.version });
            updateBoards((aBoards) =>
                aBoards.map((aBoard) => {
                    const sLink = docLinkOf(aBoard);
                    if (sLink?.id !== aDoc.id) return aBoard;
                    const version = sLink.version === aDoc.version - 1 ? aDoc.version : sLink.version;
                    return version === sLink.version && aBoard.name === aDoc.name ? aBoard : linkToDoc(aBoard, { ...aDoc, version });
                }),
            );
        };

        return { save, relink, carryOn };
    }, [read, updateBoards, put, reload, showDocument, transact]);
};
