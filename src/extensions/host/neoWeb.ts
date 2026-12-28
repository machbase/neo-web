import { useContext } from 'react';
import toast from 'react-hot-toast';
import { PanelTimeIdContext } from '@/dashboardRuntime/boardContext';
import { ExtensionPanelContext } from './panelContext';
import { BoardRangeContext, useBoardPanelTime } from './boardTime';
import type { ExtensionPanelTime, ExtensionTimeRange, ExtensionPanelContext as PanelInfo } from '../types';

export { useBoardActive, useBoardRefresh } from './boardActivity';
export { Dialog, type ExtensionDialogProps } from './Dialog';
export { usePanelMenu } from './panelMenu';
export { usePanelSync } from './panelSync';
export { getLanguage, onLanguageChange, useLanguage } from './language';
export { openBoard } from './openBoard';

export function notify(message: string): void {
    toast(message);
}

export function usePanel(): PanelInfo {
    const binding = useContext(ExtensionPanelContext);
    if (!binding) throw new Error('usePanel() must be called inside an extension panel.');
    return binding.info;
}

export type {
    ExtensionLanguageListener, ExtensionPanelMenuAnchor, ExtensionPanelMenuItem, ExtensionPanelMenuPlacement, ExtensionPanelMenuSurface,
    ExtensionEditorProps, ExtensionPanelContext, ExtensionPanelDefinition, ExtensionPanelProps, ExtensionPanelTime,
    ExtensionPanelSync, ExtensionSyncPanel, ExtensionSeekOptions, ExtensionSettings, ExtensionSettingValidator, ExtensionSurface, ExtensionTimeRange,
} from '../types';

export function useBoardTime(): ExtensionTimeRange | null {
    return useContext(BoardRangeContext);
}

export function usePanelTime(): ExtensionPanelTime | null {
    return useBoardPanelTime(useContext(PanelTimeIdContext));
}
