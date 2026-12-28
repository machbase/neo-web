import { showTranslatedToast } from '@/i18n/LiveText';
import type { TFunction } from 'i18next';
import { useCallback } from 'react';
import type { WorkspaceDoc } from '@/api/repository/workspaceDocs';
import { localizeOpenFileError, parseOpenedFile } from '@/components/newBoard/openFileContent';
import { newBoardFields } from '@/components/newBoard/useNewBoardOpen';
import { Toast } from '@/design-system/components';
import { EDITABLE_TEXT_EXTENSIONS } from '@/features/tabs/core/fileCapabilities';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { useManagementTabs, useReadTabsTransaction, useTabRuntimeCommands, type GBoardListType } from '@/features/tabs/runtime';
import { openStudio } from '../studio/studioStore';
import { docLinkOf, linkToDoc, markSaved } from './docTab';
import { partsErrorText } from './documentParts';
import { recordDocument } from './recentDocument';

/** Opens a document's version in its editor: the tab already holding it, or a new one. Saving the tab makes the document's next version. Without `aFocus`, one asked for later is on screen: it opens behind it. */
export const useOpenDocument = () => {
    const commands = useTabRuntimeCommands();
    const read = useReadTabsTransaction();
    const { open: openScreen } = useManagementTabs();
    return useCallback(
        (aDoc: Pick<WorkspaceDoc, 'id' | 'name' | 'kind'>, aVersion: number, aContent: string, aFocus = true) => {
            const fail = (aReason: (t: TFunction) => string) =>
                showTranslatedToast(Toast.error, (t) => t('workspace.library.open.error', { name: aDoc.name, reason: aReason(t) }), { id: 'workspace-open' });
            // Analysis studio is one tab: it takes the document in, or asks first
            if (aDoc.kind === 'analysis') {
                if (!aFocus) return;
                try {
                    openStudio({ id: aDoc.id, name: aDoc.name, version: aVersion }, aContent);
                } catch (aError) {
                    return fail((t) => partsErrorText(aError, t));
                }
                recordDocument(aDoc);
                return openScreen('studio', { name: SCREEN_TITLES.studio, code: undefined, savedCode: false });
            }
            const sOpened = read.getBoards().find((aBoard) => {
                const sLink = docLinkOf(aBoard);
                return sLink?.id === aDoc.id && sLink.version === aVersion;
            });
            if (sOpened) {
                recordDocument(aDoc);
                return aFocus ? commands.selectTab(sOpened.id) : undefined;
            }

            const sId = commands.allocateTabId();
            // a text of any kind the editor holds; parseOpenedFile takes fewer, those picked from the computer
            const sResult = EDITABLE_TEXT_EXTENSIONS.some((aKind) => aKind === aDoc.kind)
                ? { ok: true as const, mode: 'merge' as const, fields: { name: aDoc.name, code: aContent, type: aDoc.kind } }
                : parseOpenedFile(aDoc.kind, aContent, aDoc.name, sId);
            if (!sResult.ok) return fail((t) => localizeOpenFileError(sResult, t));
            const sFields = sResult.mode === 'replace' ? sResult.board : { ...newBoardFields({ type: aDoc.kind, label: aDoc.name }), ...sResult.fields };
            const sTab = linkToDoc({ ...sFields, id: sId } as unknown as GBoardListType, { id: aDoc.id, name: aDoc.name, version: aVersion });
            const sBoard = markSaved(sTab, sTab);
            commands.updateTabs((aBoards) => ({ boards: [...aBoards, sBoard], selectedTabId: aFocus ? sId : undefined }));
            recordDocument(aDoc);
        },
        [commands, read, openScreen],
    );
};
