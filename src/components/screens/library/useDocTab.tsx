import { useCallback, useMemo } from 'react';
import { useSetRecoilState } from 'recoil';
import { saveWorkspaceDoc, type WorkspaceDoc, type WorkspaceFailure } from '@/api/repository/workspaceDocs';
import { LiveText, showTranslatedToast } from '@/i18n/LiveText';
import { Toast } from '@/design-system/components';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { useManagementTabs, useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { gLibraryDocId, gLibraryTabDialog, type ClosingTabs } from '@/recoil/library';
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

type SavedDoc = Pick<WorkspaceDoc, 'id' | 'name' | 'version'>;

/**
 * How sending a tab's content went. 'none': it holds no document; 'unchanged': there is nothing to save; 'ended': the
 * session did; 'unread': it was saved, and reading it back failed; 'outdated': a newer version is there, or none at all.
 */
export type SentTab =
    | { end: 'none' }
    | { end: 'ended' }
    | { end: 'unchanged'; doc: SavedDoc }
    | { end: 'saved'; doc: SavedDoc }
    | { end: 'unread' | 'failed' | 'outdated'; doc: SavedDoc; failure: WorkspaceFailure };

/** Tabs whose content is on its way, with what ends once it is answered. */
const sSaving = new Map<string, Promise<unknown>>();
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

        /** Sends the tab's content as its document's next version, and says nothing of it. `aOver` is a newer version to save after. */
        const send = async (aTabId: string, aOver?: WorkspaceDoc): Promise<SentTab> => {
            // what is on its way may be all there is to save
            while (sSaving.has(aTabId)) await sSaving.get(aTabId);
            const sTab = read.getBoards().find((aBoard) => aBoard.id === aTabId);
            const sLink = docLinkOf(sTab);
            if (!sTab || !sLink) return { end: 'none' };
            const sDoc: WorkspaceDoc = aOver ?? { id: sLink.id, name: sTab.name, kind: sTab.type, version: sLink.version, updated: 0 };
            if (!aOver && isBoardSaved(sTab)) return { end: 'unchanged', doc: sDoc };
            const sAnswer = saveWorkspaceDoc(sDoc, tabContent(sTab))
                .catch(() => undefined)
                .finally(() => sSaving.delete(aTabId));
            sSaving.set(aTabId, sAnswer);
            const sResult = await sAnswer;
            if (!sResult) return { end: 'ended' };
            const settle = (aSaved: SavedDoc) =>
                updateBoards((aBoards) =>
                    aBoards.map((aBoard) =>
                        aBoard.id === aTabId && docLinkOf(aBoard)?.id === aSaved.id ? markSaved(linkToDoc(aBoard, aSaved), sTab) : aBoard,
                    ),
                );
            if (sResult.ok) {
                settle(sResult.data);
                put(sResult.data);
                return { end: 'saved', doc: sResult.data };
            }
            if (sResult.cause === 'unread') {
                const sSaved = { ...sDoc, version: sDoc.version + 1 };
                settle(sSaved);
                void reload();
                return { end: 'unread', doc: sSaved, failure: sResult };
            }
            return { end: sResult.cause === 'failed' ? 'failed' : 'outdated', doc: sDoc, failure: sResult };
        };

        /** The message of a save that is in. */
        const tellSaved = (aSent: SentTab) => {
            if (aSent.end === 'saved')
                showTranslatedToast(Toast.success, (t) => t('workspace.library.tab.saved.success', { version: aSent.doc.version }), {
                    id: 'library-save',
                    duration: 8000,
                    action: { label: <LiveText render={(t) => t('workspace.library.tab.see-versions.label')} />, onClick: () => showDocument(aSent.doc.id) },
                });
            if (aSent.end === 'unread')
                showTranslatedToast(
                    Toast.error,
                    (t) => t('workspace.library.save-unread.error', { name: `v${aSent.doc.version}`, reason: workspaceFailureText(aSent.failure, t) }),
                    { id: 'library-save' },
                );
        };

        /**
         * Saves the tab as its document's next version; `aOver` is a newer version to save after. 'none' is a tab that
         * holds no document. Every other end is told here: 'asked' has opened a dialog over the tab.
         */
        const save = async (aTabId: string, aOver?: WorkspaceDoc): Promise<'none' | 'saved' | 'failed' | 'asked'> => {
            if (sSaving.has(aTabId)) {
                sAgain.add(aTabId);
                return 'failed';
            }
            const sSent = await send(aTabId, aOver);
            const sIsAsked = sAgain.delete(aTabId);
            if (sSent.end === 'none') return 'none';
            if (sSent.end === 'ended') return 'failed';
            const { doc: sDoc } = sSent;
            if (sSent.end === 'unchanged') {
                showTranslatedToast(Toast.info, (t) => t('workspace.library.tab.unchanged.message', { version: sDoc.version }), { id: 'library-save' });
                return 'saved';
            }
            if (sSent.end === 'saved' || sSent.end === 'unread') {
                const sNow = read.getBoards().find((aBoard) => aBoard.id === aTabId);
                if (sSent.end === 'saved' && sIsAsked && sNow && !isBoardSaved(sNow)) return save(aTabId);
                tellSaved(sSent);
                return 'saved';
            }
            const { failure: sFailure } = sSent;
            const tellFailed = () => {
                showTranslatedToast(
                    Toast.error,
                    (t) => t('workspace.library.tab.save-failed.error', { name: sDoc.name, reason: workspaceFailureText(sFailure, t) }),
                    {
                        id: 'library-save',
                        duration: 8000,
                        action: { label: <LiveText render={(t) => t('new-board.try-again.label')} />, onClick: () => void save(aTabId, aOver) },
                    },
                );
                return 'failed' as const;
            };
            if (sSent.end === 'failed') return tellFailed();
            return (await askAbout(aTabId, sFailure)) ? 'asked' : tellFailed();
        };

        /** Asks what to do with a tab whose document has a newer version, or none at all: the list says which, and the dialog what can be done. */
        const askAbout = async (aTabId: string, aFailure: WorkspaceFailure, aClosing?: ClosingTabs) => {
            await reload();
            return transact(({ get, set }) => {
                const sOpen = get(gLibraryTabDialog);
                // another tab's stays, with what is typed in it
                if (!aClosing && sOpen && sOpen.tabId !== aTabId) return false;
                set(gLibraryTabDialog, { kind: aFailure.cause === 'conflict' ? 'newer' : 'add', tabId: aTabId, closing: aClosing ?? sOpen?.closing });
                return true;
            });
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

        return { send, save, tellSaved, askAbout, relink, carryOn };
    }, [read, updateBoards, put, reload, showDocument, transact]);
};
