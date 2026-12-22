import { showTranslatedToast } from '@/i18n/LiveText';
import { localizeLoadedBoardError } from '@/components/side/FileExplorer/loadBoardFromFile';
import type { TFunction } from 'i18next';
import { useCallback, useMemo } from 'react';
import { useSetRecoilState } from 'recoil';
import { useOpenFileTab } from '@/components/side/FileExplorer/useOpenFileTab';
import { newBoardFields } from '@/components/newBoard/useNewBoardOpen';
import { localizeOpenFileError, OPENABLE_EXTENSIONS, parseOpenedFile } from '@/components/newBoard/openFileContent';
import { useOpenTemplate } from '@/components/newBoard/useOpenTemplate';
import { NEO_STATZ_DASHBOARD, type StarterTemplate } from '@/components/newBoard/starterTemplates';
import { useManagementTabs, useTabRuntimeCommands, useTabsRuntimeStore } from '@/features/tabs/runtime';
import { SCREEN_TITLES, type ScreenKind } from '@/features/tabs/core/screens';
import { Toast } from '@/design-system/components';
import { gImportFiles } from '@/recoil/importFiles';
import { extractionExtension } from '@/utils';
import type { FavoriteFile } from '@/utils/favoriteFiles';
import { getRecentFiles, recordRecentFile, removeRecentFile, sameFile } from '@/utils/recentFiles';

/** What Import data reads; the other files an editor can hold open in a new tab. */
const DATA_EXTENSIONS = ['csv', 'tsv', 'json', 'jsonl'];
const EDITOR_EXTENSIONS = OPENABLE_EXTENSIONS.filter((aExtension) => !DATA_EXTENSIONS.includes(aExtension));
const extensionOf = (aFile: File) => extractionExtension(aFile.name).toLowerCase();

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
    const setImportFiles = useSetRecoilState(gImportFiles);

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

    const file = useCallback(
        async (aFile: FavoriteFile) => {
            const sResult = await openFile(aFile);
            if (sResult.status === 'stale') return;
            if (sResult.status === 'failed') {
                const sFailure = sResult.failure;
                const file = aFile.path + aFile.name;
                if (sFailure.blocked) showTranslatedToast(Toast.error, t => localizeLoadedBoardError(sFailure, t));
                else if (sFailure.invalid) showTranslatedToast(Toast.error, t => t('workspace.home.damaged.error', { file, reason: localizeLoadedBoardError(sFailure, t) }));
                else {
                    const sWasRecent = getRecentFiles().some((aRecent) => sameFile(aRecent, aFile));
                    showTranslatedToast(Toast.error, (t) => {
                        const reason = localizeLoadedBoardError(sFailure, t);
                        return sWasRecent ? t('workspace.home.missing.error', { file, reason }) : t('workspace.home.open.error', { file, reason });
                    });
                    if (sWasRecent) removeRecentFile(aFile);
                }
                return;
            }
            recordRecentFile(aFile);
        },
        [openFile],
    );

    const screen = useCallback(
        (aKind: ScreenKind) => management.open(aKind, { name: SCREEN_TITLES[aKind], code: undefined, savedCode: false }),
        [management],
    );

    /** Files dropped from the computer: data goes to Import data, a file an editor holds opens in a new tab (as on the New tab). */
    const dropped = useCallback(
        async (aFiles: readonly File[]) => {
            const sData = aFiles.filter((aFile) => DATA_EXTENSIONS.includes(extensionOf(aFile)));
            const sEditable = aFiles.filter((aFile) => EDITOR_EXTENSIONS.includes(extensionOf(aFile)));
            const sRefused = aFiles.length - sData.length - sEditable.length;
            if (sRefused) {
                const sTypes = [...DATA_EXTENSIONS, ...EDITOR_EXTENSIONS].map((aExtension) => `.${aExtension}`).join(' ');
                showTranslatedToast(Toast.error, (t) => t('workspace.home.drop-refused.error', { count: sRefused, types: sTypes }), { id: 'home-drop' });
            }
            if (sData.length) {
                setImportFiles(sData);
                screen('import');
            }
            for (const sFile of sEditable) {
                const refuse = (aReason: (t: TFunction) => string) =>
                    showTranslatedToast(Toast.error, (t) => t('workspace.library.open.error', { name: sFile.name, reason: aReason(t) }));
                try {
                    const sOpened = parseOpenedFile(extensionOf(sFile), await sFile.text(), sFile.name, '');
                    if (sOpened.ok) openNew(sOpened.mode === 'replace' ? sOpened.board : sOpened.fields);
                    else refuse((t) => localizeOpenFileError(sOpened, t));
                } catch (aError) {
                    refuse((t) => (aError instanceof Error ? aError.message : t('workspace.home.unreadable.error')));
                }
            }
        },
        [openNew, screen, setImportFiles],
    );

    return useMemo(
        () => ({
            screen,
            tool: (aTool: HomeTool) => openNew(newBoardFields(aTool)),
            example: (aTemplate: StarterTemplate) =>
                aTemplate.build ? openNew(aTemplate.build()) : openTemplate({ ...NEO_STATZ_DASHBOARD, type: 'dsh' } as Parameters<typeof openTemplate>[0]),
            file,
            dropped,
        }),
        [screen, openNew, openTemplate, file, dropped],
    );
}
