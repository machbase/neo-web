import { useTranslation } from 'react-i18next';
import { createContext, createElement, useRef } from 'react';
import { Toast } from '@/design-system/components';
import { LiveText } from '@/i18n/LiveText';
import { useTabOwner, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { extractionExtension } from '@/utils';
import { TAZ_FORMAT_VERSION } from '@/components/tagAnalyzer/persistence/tazFormat';
import { replacementKey, useBeginOpen, type NewTabOwner } from '@/components/side/FileExplorer/useOpenFileTab';
import { OPENABLE_EXTENSIONS, localizeOpenFileError, parseOpenedFile } from './openFileContent';

/**
 * What a New tab becomes when one of its cards is picked: an empty editor of the card's type (`value` is
 * an entry of the server's list: type, label, and a shell's icon, theme and id). The left menu opens its
 * editors the same way (components/workspaceNav).
 */
export const newBoardFields = (value: { type: string; label: string; icon?: string; theme?: string; id?: string }) => ({
    type: value.type, name: value.label, panels: [], sheet: [], savedCode: false,
    ...(value.type === 'taz' ? { version: TAZ_FORMAT_VERSION, boardTimeRange: { start: '', end: '' }, boardNumericRange: { start: '', end: '' } } : {}),
    shell: { label: value.label, icon: value.icon, theme: value.theme ?? '', id: value.id ?? 'SHELL' },
    dashboard: {
        variables: [], timeRange: { start: 'now-1h', end: 'now', refresh: 'Off' },
        distanceRange: { start: '', end: '' }, title: 'New dashboard', panels: [],
    },
});

export const NewBoardOwner = createContext<NewTabOwner | undefined>(undefined);

export function useNewBoardOpen(ownerTabId: string) {
    const { i18n } = useTranslation();
    const owner = useTabOwner(ownerTabId);
    const commands = useTabRuntimeCommands();
    const begin = useBeginOpen();
    const picker = useRef<ReturnType<typeof begin>>();

    const cancelReplacement = () => commands.getLatestRequestController().invalidate(replacementKey(owner));
    const replaceCurrentTab = (fields: Record<string, unknown>) => {
        const request = begin(owner);
        if (!request) return;
        try {
            owner.update(board => ({ ...board, ...fields, id: board.id }));
        } finally {
            request.release();
        }
    };
    const changeTabOption = (event: React.SyntheticEvent, value: any) => {
        event.preventDefault();
        replaceCurrentTab(newBoardFields(value));
    };

    // Pin the picker before the native dialog opens, not when it returns.
    const openPicker = () => {
        picker.current?.release();
        picker.current = begin(owner);
    };
    const openLocal = async (file?: File, fromPicker = false) => {
        const request = (fromPicker && picker.current) || begin(owner);
        if (fromPicker) picker.current = undefined;
        if (!request) return;
        try {
            if (!file || !request.current()) return;
            const extension = extractionExtension(file.name);
            if (!OPENABLE_EXTENSIONS.includes(extension)) {
                const extensions = OPENABLE_EXTENSIONS.map(ext => '.' + ext).join(' ');
                Toast.error(i18n.t('new-board.file-unsupported.error', { extension, extensions }), {
                    content: createElement(LiveText, {
                        render: (translate) => translate('new-board.file-unsupported.error', { extension, extensions }),
                    }),
                });
                return;
            }
            const text = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = event => resolve(String(event.target?.result ?? ''));
                reader.onerror = () => reject(reader.error);
                reader.readAsText(file);
            });
            if (!request.current()) return;
            const opened = parseOpenedFile(extension, text, file.name, owner.ownerTabId);
            if (!opened.ok) {
                Toast.error(localizeOpenFileError(opened, i18n.t.bind(i18n)), {
                    testId: 'new-board-open-file-error-toast',
                    content: createElement(LiveText, {
                        render: (translate) => localizeOpenFileError(opened, translate),
                    }),
                });
                return;
            }
            owner.update(board => opened.mode === 'replace'
                ? { ...opened.board, id: board.id } as typeof board
                : { ...board, ...opened.fields });
        } catch (error) {
            if (request.current()) {
                const isError = error instanceof Error;
                Toast.error(isError ? error.message : i18n.t('new-board.file-read-error.error'), {
                    testId: 'new-board-open-file-error-toast',
                    ...(!isError ? { content: createElement(LiveText, { render: (translate) => translate('new-board.file-read-error.error') }) } : {}),
                });
            }
        } finally {
            request.release();
        }
    };
    return { owner, cancelReplacement, openPicker, openLocal, replaceCurrentTab, changeTabOption };
}
