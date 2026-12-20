import { createContext, useRef } from 'react';
import { Toast } from '@/design-system/components';
import { useTabOwner, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { extractionExtension } from '@/utils';
import { TAZ_FORMAT_VERSION } from '@/components/tagAnalyzer/persistence/tazFormat';
import { replacementKey, useBeginOpen, type NewTabOwner } from '@/components/side/FileExplorer/useOpenFileTab';
import { OPENABLE_EXTENSIONS, parseOpenedFile } from './openFileContent';

export const NewBoardOwner = createContext<NewTabOwner | undefined>(undefined);

export function useNewBoardOpen(ownerTabId: string) {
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
        replaceCurrentTab({
            type: value.type, name: value.label, panels: [], sheet: [], savedCode: false,
            ...(value.type === 'taz' ? { version: TAZ_FORMAT_VERSION, boardTimeRange: { start: '', end: '' }, boardNumericRange: { start: '', end: '' } } : {}),
            shell: { label: value.label, icon: value.icon, theme: value.theme ?? '', id: value.id ?? 'SHELL' },
            dashboard: {
                variables: [], timeRange: { start: 'now-1h', end: 'now', refresh: 'Off' },
                distanceRange: { start: '', end: '' }, title: 'New dashboard', panels: [],
            },
        });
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
                Toast.error(`Cannot open .${extension} files here. Use ${OPENABLE_EXTENSIONS.map(ext => '.' + ext).join(' ')}.`);
                return;
            }
            const text = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = event => resolve(String(event.target?.result ?? ''));
                reader.onerror = () => reject(reader.error ?? new Error('Failed to read the file.'));
                reader.readAsText(file);
            });
            if (!request.current()) return;
            const opened = parseOpenedFile(extension, text, file.name, owner.ownerTabId);
            if (!opened.ok) throw new Error(opened.error);
            owner.update(board => opened.mode === 'replace'
                ? { ...opened.board, id: board.id } as typeof board
                : { ...board, ...opened.fields });
        } catch (error) {
            if (request.current()) Toast.error(error instanceof Error ? error.message : 'Failed to read the file.', { testId: 'new-board-open-file-error-toast' });
        } finally {
            request.release();
        }
    };
    return { owner, cancelReplacement, openPicker, openLocal, replaceCurrentTab, changeTabOption };
}
