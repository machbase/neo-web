import type { ComponentType, ReactNode } from 'react';

export interface InstallValidationContext {
    installName: string;
    hasPackageFile(relativePath: string): Promise<boolean>;
}

export interface ExtensionPoint<Entry> {
    id: string;
    featurePath: readonly string[];
    readEntries(value: unknown): readonly Entry[];
    getModulePaths?(entries: readonly Entry[]): readonly string[];
    validateForInstall?(entries: readonly Entry[], ctx: InstallValidationContext): Promise<void> | void;
}

// A UUID job ID must also fit in the longest filename (.pkg-staging-<name>-<jobId>).
export const MAX_INSTALL_NAME_LENGTH = 255 - '.pkg-staging--'.length - 36;
export const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
export const PACKAGE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

export function isPackageName(value: unknown): value is string {
    return typeof value === 'string' && value.length <= MAX_INSTALL_NAME_LENGTH && PACKAGE_NAME.test(value) &&
        !value.endsWith('.') && !WINDOWS_DEVICE.test(value) && value.toLowerCase() !== 'cgi-bin';
}

export function isInstallName(value: unknown): value is string {
    return isPackageName(value) && /^[a-z0-9][a-z0-9_-]*$/.test(value);
}

export function isJsonObject(value: unknown): value is Record<string, unknown> {
    if (value === null || typeof value !== 'object') return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === null || prototype === Object.prototype;
}

export function featureValue(features: unknown, path: readonly string[]): unknown {
    let value = features;
    for (const key of path) value = isJsonObject(value) && Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
    return value;
}

export interface PerInstallRegistryRecord {
    apiVersion: 1;
    published: boolean;
    assets: Readonly<Record<string, string>>;
    previousAssets: readonly string[];
    features: Readonly<Record<string, unknown>>;
}

export interface ExtensionLookupItem<Entry> {
    installName: string;
    assets: PerInstallRegistryRecord['assets'];
    entry: Entry;
}

export interface RegistryDiagnostic {
    installName: string;
    message: string;
}

export interface RegistrySnapshot {
    installs: ReadonlyMap<string, PerInstallRegistryRecord>;
    diagnostics: readonly RegistryDiagnostic[];
}

export type RegistryLoadResult =
    | { status: 'ready'; snapshot: RegistrySnapshot }
    | { status: 'error'; snapshot: RegistrySnapshot; message: string }
    | { status: 'idle'; snapshot: RegistrySnapshot };

export type { ExtensionLanguageListener } from './host/language';

export type ExtensionSurface = 'main' | 'standalone' | 'public' | 'preview';

export type ExtensionPanelMenuSurface = Exclude<ExtensionSurface, 'preview'>;
export type ExtensionPanelMenuAnchor = 'setting' | 'child-board' | 'duplicate' | 'delete';
export type ExtensionPanelMenuPlacement = 'top' | 'bottom' | { readonly before: ExtensionPanelMenuAnchor } | { readonly after: ExtensionPanelMenuAnchor };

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

export interface ExtensionPanelContext {
    readonly surface: ExtensionSurface;
    readonly board: { readonly id?: string; readonly name?: string; readonly path?: string };
    readonly panel: { readonly id: string; readonly title?: string; readonly theme?: string; readonly childBoard?: string };
}
export type ExtensionSettings = Readonly<Record<string, unknown>>;

export interface ExtensionTimeRange {
    readonly start: number;
    readonly end: number;
}

export interface ExtensionSeekOptions {
    readonly color?: string;
}

export interface ExtensionPanelTime {
    readonly range: ExtensionTimeRange | null;
    setRange(range: ExtensionTimeRange): void;
    seek(ms: number | null, options?: ExtensionSeekOptions): void;
    onSeek(listener: (ms: number | null, options?: ExtensionSeekOptions) => void): () => void;
}

export interface ExtensionPanelProps {
    settings: ExtensionSettings;
}

export interface ExtensionEditorProps extends ExtensionPanelProps {
    onChange(settings: ExtensionSettings): void;
    errors: Readonly<Record<string, string | undefined>>;
}

export type ExtensionSettingValidator = (value: unknown, settings: ExtensionSettings) => string | undefined;

export interface ExtensionPanelDefinition {
    View: ComponentType<ExtensionPanelProps>;
    defaults?: ExtensionSettings;
    Editor?: ComponentType<ExtensionEditorProps>;
    Options?: ComponentType<ExtensionEditorProps>;
    validateSettings?: Readonly<Record<string, ExtensionSettingValidator>>;
}
