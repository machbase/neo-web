import { useCallback } from 'react';
import { newBoardFields } from '@/components/newBoard/useNewBoardOpen';
import { Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';
import { useTabRuntimeCommands, type GBoardListType } from '@/features/tabs/runtime';
import type { WorksheetSource } from '../catalog/analysisWorksheet';
import { TOOL_LABELS, toolFields, type OpenTool } from './openInTool';

const TAB_NAMES: Readonly<Record<OpenTool, string>> = { sql: 'SQL', taz: 'TAZ', wrk: 'WORKSHEET', dsh: 'DASHBOARD' };

/** Opens a new tab of an editor holding `aFields`. */
export const useOpenEditor = () => {
    const commands = useTabRuntimeCommands();
    return useCallback(
        (aTool: OpenTool, aFields: Record<string, unknown>) =>
            commands.appendAndSelectTab({
                ...newBoardFields({ type: aTool, label: TAB_NAMES[aTool] }),
                code: '',
                path: '',
                ...aFields,
                id: commands.allocateTabId(),
            } as unknown as GBoardListType),
        [commands],
    );
};

/** Opens some tags over a range in another tool. */
export const useOpenInTool = () => {
    const openEditor = useOpenEditor();
    return useCallback(
        (aTool: OpenTool, aSource: WorksheetSource) => {
            const sFields = toolFields(aTool, aSource);
            if (sFields) openEditor(aTool, sFields);
            else showTranslatedToast(Toast.error, (t) => t('workspace.shared.open-in.failed.error', { tool: t(TOOL_LABELS[aTool]) }), { id: 'open-in-tool' });
        },
        [openEditor],
    );
};
