import type { ScreenKind, ScreenPageState } from './screens';

declare const worksheetEditorDocumentBrand: unique symbol;
export type WorksheetEditorDocumentBrand = { readonly [worksheetEditorDocumentBrand]: true };

// A worksheet can contain damaged cells. Preserve each raw entry until the editor
// has checked the shape of the specific cell it wants to change.
export type WorksheetDocument = readonly unknown[] & { readonly [worksheetEditorDocumentBrand]?: never };

export interface DashboardDocument {
    readonly panels: readonly unknown[];
    readonly variables?: readonly unknown[];
    readonly timeRange?: unknown;
    readonly [field: string]: unknown;
}

export type TazRange = Readonly<{ start: string; end: string }>;
export type TazLoadWarning =
    | Readonly<{ code: 'outdated-format'; params: Readonly<{ version: string }> }>
    | Readonly<{ kind: 'external'; message: string }>;
export interface TazDocument {
    readonly documentId: string;
    readonly versionFloor: '2.1.0' | '2.2.0';
    readonly boardTimeRange: TazRange;
    readonly boardNumericRange: TazRange;
    readonly panels: readonly unknown[];
    readonly unreadablePanels?: readonly Readonly<{ index: number; raw: unknown; error: string }>[];
    readonly version?: string;
    readonly loadWarning?: TazLoadWarning;
}

export interface ShellRef {
    readonly id: string;
    readonly label: string;
    readonly icon: string;
    readonly theme?: string;
}

// Loaded details start clean, regardless of whether a sidebar click or deletion
// of a sibling selected them. Form commands may subsequently mark them dirty.
type ManagementPage<T> = (
    | Readonly<{ mode: 'create'; isDirty?: boolean; draft?: Readonly<Record<string, unknown>> }>
    | Readonly<{ mode: 'detail'; isDirty: boolean } & T>
) & { readonly savedDetail?: unknown };

export function createManagementDetail<T extends object>(item: T) {
    return { ...item, mode: 'detail', isDirty: false } as const;
}

type NamedItem = Readonly<{ id: number; name: string }>;
type Bridge = Readonly<{ name: string; type?: string; path?: string }>;
export type TimerPageState = ManagementPage<NamedItem & {
    schedule?: string; state?: string; task?: string; type?: string;
    autoStart?: boolean; continueOnError?: boolean; lastError?: string; lastErrorAt?: string;
}>;
export type BridgePageState = ManagementPage<Bridge>;
export type SubscriberPageState = ManagementPage<NamedItem & {
    bridgeName?: string; state?: string; autoStart?: boolean; task?: string; topic?: string;
    type?: string; QoS?: string; queue?: string; stream?: string;
}> & { readonly bridge?: Bridge };
export type TokenPageState = ManagementPage<NamedItem & {
    user?: string; hint?: string; createdAt?: number; notAfter?: number; lastUsedAt?: number;
}>;
export type CertificatePageState = ManagementPage<NamedItem & {
    idx?: number; notBefore?: number; notAfter?: number;
}>;
export type ShellManagePageState = ManagementPage<{ shell: ShellRef; command?: string }>;
export type SshKeyPageState = Readonly<Record<string, never>>;
export interface BackupDbPageState {
    readonly mode: 'CREATE' | 'VIEW';
    readonly path: string;
    readonly database?: string | null;
    readonly type?: 'database' | 'table';
    readonly tableName?: string;
    readonly duration?: Readonly<{ type: string; after: string; from: string; to: string }>;
}
export interface AppStoreDetailState {
    readonly app: Readonly<{ name: string }>;
    readonly status: 'EXACT' | 'POSSIBLE' | 'BROKEN';
}
type TableField = number | string;
export interface DbTablePageState {
    readonly curUserNm: string;
    readonly tableInfo: readonly [TableField, TableField, TableField, string, ...TableField[]];
}
export interface DataViewerPageState {
    readonly tableName: string;
    readonly selectedTableRevision: number;
    readonly dbName?: string;
    readonly userName?: string;
    readonly tableType?: string;
    readonly databaseId?: string;
    readonly timeColumn?: string;
    readonly tagColumn?: string;
    readonly metaTagColumn?: string;
    readonly valueColumn?: string;
}

export interface BlackboxServerPageState {
    readonly alias: string;
    readonly ip?: string;
    readonly port?: number;
}
export type EventPageState = BlackboxServerPageState;
export type CameraPageMode = 'create' | 'readonly' | 'edit';
export interface CameraPageState extends BlackboxServerPageState {
    readonly mode: CameraPageMode;
    readonly cameraId: string;
    readonly savedDetail?: unknown;
    readonly detailLoaded?: boolean;
    readonly detail?: Readonly<Record<string, unknown>>;
}

// The workspace screens (screens.ts) are page tabs too, each with its own kind.
export interface PageStateByKind extends Record<ScreenKind, ScreenPageState> {
    timer: TimerPageState;
    bridge: BridgePageState;
    subscriber: SubscriberPageState;
    token: TokenPageState;
    key: CertificatePageState;
    'shell-manage': ShellManagePageState;
    'ssh-key': SshKeyPageState;
    language: Readonly<Record<string, never>>;
    backupdb: BackupDbPageState;
    appStore: AppStoreDetailState;
    appView: { readonly appName: string };
    DBTable: DbTablePageState;
    DataViewer: DataViewerPageState;
    camera: CameraPageState;
    event: EventPageState;
    blackboxsvr: BlackboxServerPageState;
}
