import { useMemo, type ReactNode } from 'react';
import type { ExtensionPanelContext as PanelInfo } from '../types';
import { ExtensionPanelContext } from './panelContext';

export function ExtensionPanelProvider({ board, panel, surface, timeEnabled = false, children }: PanelInfo & {
    timeEnabled?: boolean;
    children: ReactNode;
}) {
    const { id, name, path } = board;
    const { id: panelId, title } = panel;
    const value = useMemo(() => ({
        info: Object.freeze({
            surface,
            board: Object.freeze({ id, name, path }),
            panel: Object.freeze({ id: panelId, title }),
        }),
        timeEnabled,
    }), [surface, id, name, path, panelId, title, timeEnabled]);
    return <ExtensionPanelContext.Provider value={value}>{children}</ExtensionPanelContext.Provider>;
}
