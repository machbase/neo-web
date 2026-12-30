import { useContext } from 'react';
import { BoardVariableCommit } from '@/dashboardRuntime/boardClockStore';
import { useTabOwner } from '@/features/tabs/runtime';
import { useBoardFileSave, type UseBoardFileSaveOptions } from '@/hooks/useBoardFileSave';
import type { VARIABLE_TYPE } from './defaultVariables';

export function useDashboardVariables(ownerTabId: string, options?: UseBoardFileSaveOptions) {
    const commit = useContext(BoardVariableCommit);
    const owner = useTabOwner(ownerTabId);
    const saveBoard = useBoardFileSave(options);

    return (edit: (variables: VARIABLE_TYPE[]) => VARIABLE_TYPE[], autoSave = true) => {
        const updated = owner.update(board => ({
            ...board,
            dashboard: { ...board.dashboard, variables: edit(board.dashboard.variables ?? []) },
        }), true);
        if (updated) commit?.(updated.dashboard.variables ?? []);
        if (autoSave && updated?.path && owner.read()) void saveBoard(updated);
        return updated;
    };
}
