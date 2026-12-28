import { useMemo, type ReactNode } from 'react';
import { PanelTimeIdContext } from '@/dashboardRuntime/boardContext';
import type { ExtensionPanelContext as PanelInfo } from '../types';
import { BoardRefreshContext } from './boardActivity';
import { ExtensionPanelContext } from './panelContext';

export function ExtensionPanelProvider({ board, panel, surface, timeEnabled = false, isSuspended, children }: PanelInfo & {
    timeEnabled?: boolean;
    isSuspended?: () => boolean;
    children: ReactNode;
}) {
    const { name, path } = board;
    // The viewers also need a stable runtime ID for charts in files without a saved ID.
    const boardId = (surface === 'standalone' || surface === 'public') && 'savedBoardId' in board ? board.savedBoardId : board.id;
    const id = typeof boardId === 'string' ? boardId : undefined;
    const { id: panelId } = panel;
    const title = typeof panel.title === 'string' ? panel.title : undefined;
    const theme = typeof panel.theme === 'string' ? panel.theme : undefined;
    const childBoard = typeof panel.childBoard === 'string' ? panel.childBoard : undefined;
    const value = useMemo(() => ({
        info: Object.freeze({
            surface,
            board: Object.freeze({ id, name, path }),
            panel: Object.freeze({ id: panelId, title,
                ...(typeof theme === 'string' && { theme }),
                ...(typeof childBoard === 'string' && { childBoard }),
            }),
        }),
        timeEnabled, isSuspended,
    }), [surface, id, name, path, panelId, title, theme, childBoard, timeEnabled, isSuspended]);
    return <ExtensionPanelContext.Provider value={value}>
        <PanelTimeIdContext.Provider value={timeEnabled ? panelId : undefined}>
            {timeEnabled ? children : <BoardRefreshContext.Provider value={null}>{children}</BoardRefreshContext.Provider>}
        </PanelTimeIdContext.Provider>
    </ExtensionPanelContext.Provider>;
}
