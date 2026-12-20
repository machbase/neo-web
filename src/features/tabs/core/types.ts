import type { DashboardDocument, PageStateByKind, ShellRef, TazDocument, WorksheetDocument } from './documents';
import type { EditableTextKind, ImageExtension, STRUCTURED_FILE_EXTENSIONS } from './fileCapabilities';
import type { FileLink, ReadonlyFileSource, SavedBaseline } from './unions';

declare const tabIdBrand: unique symbol;
export type TabId = string & { readonly [tabIdBrand]: true };

function validCounter(value: number): boolean {
    return Number.isSafeInteger(value) && value >= 0;
}

// Sequence numbers are reserved by the calling store, including last-tab fallbacks.
// Deleted ids cannot be reconstructed from the remaining dictionary's maximum.
export function allocateTabId(sessionRevision: number, seq: number): TabId {
    if (!validCounter(sessionRevision) || !validCounter(seq)) {
        throw new RangeError('Invalid tab id counter');
    }
    return `s${sessionRevision}-t${seq}` as TabId;
}

export function parseTabId(id: string): Readonly<{ sessionRevision: number; seq: number }> | null {
    const parts = /^s(0|[1-9]\d*)-t(0|[1-9]\d*)$/.exec(id);
    if (!parts) return null;
    const sessionRevision = Number(parts[1]);
    const seq = Number(parts[2]);
    return validCounter(sessionRevision) && validCounter(seq) ? { sessionRevision, seq } : null;
}

export interface TabMeta {
    readonly id: TabId;
    readonly remountRevision: number;
    readonly externalSyncRevision: number;
    readonly userEditRevision: number;
}

export type TextFileKind = EditableTextKind;
export type StructuredFileKind = (typeof STRUCTURED_FILE_EXTENSIONS)[number];
export type FileTabKind = TextFileKind | StructuredFileKind;
export type PageTabKind = keyof PageStateByKind;
export type ReadonlyFileKind = 'image' | 'unknown';

interface FileContent<K extends FileTabKind, D> {
    readonly kind: K;
    readonly fileLink: FileLink;
    readonly document: D;
    readonly savedBaseline: SavedBaseline<string>;
}
export type TextFilePayload = {
    [K in TextFileKind]: FileContent<K, string> & { readonly autoRun?: boolean };
}[TextFileKind];

export type FileTabPayload =
    | TextFilePayload
    | FileContent<'wrk', WorksheetDocument>
    | FileContent<'dsh', DashboardDocument>
    | (FileContent<'taz', TazDocument> & { readonly hasUnsavedUiChanges?: boolean });

export type PageTabPayload = {
    [K in PageTabKind]: { readonly kind: K; readonly page: PageStateByKind[K] };
}[PageTabKind];

export type TabPayload =
    | { readonly kind: 'new' }
    | { readonly kind: 'term'; readonly shell: ShellRef }
    | {
        readonly kind: 'image';
        readonly fileSource: ReadonlyFileSource;
        readonly extension: ImageExtension;
        readonly base64: string;
        readonly savedBaseline: SavedBaseline<string>;
    }
    | {
        readonly kind: 'unknown';
        readonly fileSource: ReadonlyFileSource;
        readonly extension: string;
        readonly content: unknown;
        readonly savedBaseline: SavedBaseline<unknown>;
    }
    | FileTabPayload
    | PageTabPayload;

export type TabKind = TabPayload['kind'];
export type PayloadByKind = { [P in TabPayload as P['kind']]: P };
export type TabRecord<K extends TabKind = TabKind> = {
    [P in K]: { readonly meta: TabMeta; readonly payload: PayloadByKind[P] & { readonly kind: P } };
}[K];

export function createTabRecord<K extends TabKind>(id: TabId, payload: PayloadByKind[K] & { readonly kind: K }): TabRecord<K> {
    const meta = { id, remountRevision: 0, externalSyncRevision: 0, userEditRevision: 0 };
    return { meta, payload };
}

export function dispatchTabKind<
    K extends TabKind,
    H extends { readonly [P in TabKind]: (tab: TabRecord<P>) => unknown },
>(tab: TabRecord<K>, handlers: H): ReturnType<H[K]> {
    const fn = handlers[tab.payload.kind] as (tab: TabRecord<K>) => ReturnType<H[K]>;
    return fn(tab);
}

export interface TabsState {
    readonly sessionRevision: number;
    readonly order: readonly TabId[];
    readonly activeTabId: TabId;
    readonly tabById: Readonly<Partial<Record<TabId, TabRecord>>>;
}
