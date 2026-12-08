import { useMemo, type ReactNode } from 'react';
import type { ExtensionPanelContext as PanelInfo } from '../types';
import { BoardRefreshContext } from './boardActivity';
import { ExtensionPanelContext } from './panelContext';

export function ExtensionPanelProvider({ board, panel, surface, timeEnabled = false, children }: PanelInfo & {
    timeEnabled?: boolean;
    children: ReactNode;
}) {
    const { id, name, path } = board;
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
        timeEnabled,
    }), [surface, id, name, path, panelId, title, theme, childBoard, timeEnabled]);
    return <ExtensionPanelContext.Provider value={value}>
        {timeEnabled ? children : <BoardRefreshContext.Provider value={null}>{children}</BoardRefreshContext.Provider>}
    </ExtensionPanelContext.Provider>;
}
