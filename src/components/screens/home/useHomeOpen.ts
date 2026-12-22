import { showTranslatedToast } from '@/i18n/LiveText';
import { localizeLoadedBoardError } from '@/components/side/FileExplorer/loadBoardFromFile';
import { useCallback, useMemo } from 'react';
import { useOpenFileTab } from '@/components/side/FileExplorer/useOpenFileTab';
import { newBoardFields } from '@/components/newBoard/useNewBoardOpen';
import { useOpenTemplate } from '@/components/newBoard/useOpenTemplate';
import { NEO_STATZ_DASHBOARD, type StarterTemplate } from '@/components/newBoard/starterTemplates';
import { useManagementTabs, useTabRuntimeCommands, useTabsRuntimeStore } from '@/features/tabs/runtime';
import { SCREEN_TITLES, type ScreenKind } from '@/features/tabs/core/screens';
import { Toast } from '@/design-system/components';
import { recordRecentFile, removeRecentFile, type RecentFile } from '@/utils/recentFiles';

/** An entry of the tools row: an editor kind, or one of the server's terminal shells (gShellList). */
export interface HomeTool {
    type: string;
    label: string;
    icon?: string;
    theme?: string;
    id?: string;
}

/**
 * What the home screen's links open (#1610). Every target is an existing tab: a workspace screen's
 * singleton tab, a new editor (a New tab turned into the editor, as the New tab's cards do), a file,
 * or an example.
 */
export function useHomeOpen() {
    const { commands: store } = useTabsRuntimeStore();
    const commands = useTabRuntimeCommands();
    const management = useManagementTabs();
    const openFile = useOpenFileTab();
    const openTemplate = useOpenTemplate();

    /** A new tab holding these fields (the New tab's own way of becoming an editor). */
    const openNew = useCallback(
        (aFields: Record<string, unknown>) => {
            const sId = store.openTab({ kind: 'new' });
            commands.updateBoards((aBoards) =>
                aBoards.map((aBoard) => (aBoard.id === sId ? ({ ...aBoard, ...aFields, id: aBoard.id } as typeof aBoard) : aBoard)),
            );
        },
        [store, commands],
    );

    const recent = useCallback(
        async (aFile: RecentFile) => {
            const sResult = await openFile(aFile);
            if (sResult.status === 'stale') return;
            if (sResult.status === 'failed') {
                const sFailure = sResult.failure;
                const file = aFile.path + aFile.name;
                if (sFailure.blocked) showTranslatedToast(Toast.error, t => localizeLoadedBoardError(sFailure, t));
                else if (sFailure.invalid) showTranslatedToast(Toast.error, t => t('workspace.home.damaged.error', { file, reason: localizeLoadedBoardError(sFailure, t) }));
                else {
                    showTranslatedToast(Toast.error, t => t('workspace.home.missing.error', { file, reason: localizeLoadedBoardError(sFailure, t) }));
                    removeRecentFile(aFile);
                }
                return;
            }
            recordRecentFile(aFile);
        },
        [openFile],
    );

    return useMemo(
        () => ({
            screen: (aKind: ScreenKind) => management.open(aKind, { name: SCREEN_TITLES[aKind], code: undefined, savedCode: false }),
            tool: (aTool: HomeTool) => openNew(newBoardFields(aTool)),
            example: (aTemplate: StarterTemplate) =>
                aTemplate.build ? openNew(aTemplate.build()) : openTemplate({ ...NEO_STATZ_DASHBOARD, type: 'dsh' } as Parameters<typeof openTemplate>[0]),
            recent,
        }),
        [management, openNew, openTemplate, recent],
    );
}
