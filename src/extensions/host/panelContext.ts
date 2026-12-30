import { createContext } from 'react';
import type { ExtensionPanelContext as PanelInfo } from '../types';

export const ExtensionPanelContext = createContext<{ info: PanelInfo; timeEnabled: boolean; isSuspended?: () => boolean } | null>(null);
