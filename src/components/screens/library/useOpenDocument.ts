import { showTranslatedToast } from '@/i18n/LiveText';
import { useCallback } from 'react';
import type { WorkspaceDoc } from '@/api/repository/workspaceDocs';
import { localizeOpenFileError, parseOpenedFile } from '@/components/newBoard/openFileContent';
import { newBoardFields } from '@/components/newBoard/useNewBoardOpen';
import { Toast } from '@/design-system/components';
import { useReadTabsTransaction, useTabRuntimeCommands, type GBoardListType } from '@/features/tabs/runtime';

/**
 * Opens a document's version in its editor: the tab already holding it, or a new one. The tab is not tied to a
 * file, so its first save asks where to; it does not write a new version of the document.
 */
export const useOpenDocument = () => {
    const commands = useTabRuntimeCommands();
    const read = useReadTabsTransaction();
    return useCallback(
        (aDoc: Pick<WorkspaceDoc, 'id' | 'name' | 'kind'>, aVersion: number, aContent: string) => {
            const sKey = `workspace:${aDoc.id}@${aVersion}`;
            const sOpened = read.getBoards().find((aBoard) => !aBoard.path && aBoard.templateKey === sKey);
            if (sOpened) return commands.selectTab(sOpened.id);

            const sId = commands.allocateTabId();
            const sResult = parseOpenedFile(aDoc.kind, aContent, aDoc.name, sId);
            if (!sResult.ok) return showTranslatedToast(Toast.error, t => t('workspace.library.open.error', { name: aDoc.name, reason: localizeOpenFileError(sResult, t) }), { id: 'workspace-open' });
            const sFields = sResult.mode === 'replace' ? sResult.board : { ...newBoardFields({ type: aDoc.kind, label: aDoc.name }), ...sResult.fields };
            const sBoard = { ...sFields, id: sId, path: '', templateKey: sKey } as unknown as GBoardListType;
            commands.updateTabs((aBoards) => ({ boards: [...aBoards, sBoard], selectedTabId: sId }));
        },
        [commands, read],
    );
};
