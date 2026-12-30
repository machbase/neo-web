import type { ExtensionEditorProps, ExtensionPanelMenuPlacement, ExtensionPanelMenuSurface,
    ExtensionPanelProps, ExtensionSettings, ExtensionSettingValidator } from './base/types';
import type { ComponentType, ReactNode } from 'react';

export * from './base/types';
export type { ExtensionLanguageListener } from './host/language';

export interface ExtensionPanelMenuItem {
    readonly id: string;
    readonly label: string;
    readonly onSelect: () => void;
    readonly icon?: ReactNode;
    readonly placement?: ExtensionPanelMenuPlacement;
    readonly surfaces?: readonly ExtensionPanelMenuSurface[];
    readonly disabled?: boolean;
    readonly checked?: boolean;
}

export interface ExtensionPanelDefinition {
    View: ComponentType<ExtensionPanelProps>;
    /** Allows Editor and Options to manage this panel's sync group. Defaults to false. */
    syncController?: boolean;
    defaults?: ExtensionSettings;
    Editor?: ComponentType<ExtensionEditorProps>;
    Options?: ComponentType<ExtensionEditorProps>;
    validateSettings?: Readonly<Record<string, ExtensionSettingValidator>>;
}
