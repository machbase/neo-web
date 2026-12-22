import type { TazDocument, WorksheetDocument } from './documents';
import type { SingletonTabKind } from './rules';
import { allocateTabId, createTabRecord } from './types';
import type { FileTabPayload, PageTabPayload, TabId, TabPayload, TabRecord, TabsState } from './types';
import { isLinkedFile, isUnconfirmedBaseline } from './unions';
import type { SavedBaseline } from './unions';

export enum SessionExitReason {
    Logout = 'logout',
    AuthExpired = 'authExpired',
    TokenCheckFailed = 'tokenCheckFailed',
    LoginCheckFailed = 'loginCheckFailed',
    SocketClosed = 'socketClosed',
    RootErrorLogin = 'root_error_boundary',
}

// A session starts on the home screen (#1610). Closing the last tab still leaves a New tab (reducer closeTab).
export function createInitialTabsState(sessionRevision: number): TabsState {
    const id = allocateTabId(sessionRevision, 1);
    return {
        sessionRevision,
        order: [id],
        activeTabId: id,
        tabById: { [id]: createTabRecord(id, { kind: 'home', page: {} }) },
    };
}

export const matchesSessionRevision = (state: Pick<TabsState, 'sessionRevision'>, sessionRevision: number) =>
    state.sessionRevision === sessionRevision;

export type LatestRequestKey =
    | readonly ['singletonTab', SingletonTabKind]
    | readonly ['templateFile', string]
    | readonly ['focus', 'main' | 'sidePanel']
    | readonly ['linkedFile', string]
    | readonly ['appView', string]
    | readonly ['replaceTab', TabId];

declare const serializedKeyBrand: unique symbol;
export type SerializedLatestRequestKey = string & { readonly [serializedKeyBrand]: true };
export const serializeLatestRequestKey = (key: LatestRequestKey): SerializedLatestRequestKey =>
    JSON.stringify(key) as SerializedLatestRequestKey;
export type RequestTicket = Readonly<{ key: SerializedLatestRequestKey }>;

// Instantiate once per store. An operation and permission to focus its result
// have separate tickets, so a late response can still open a background tab.
export class LatestRequestController {
    private readonly current = new Map<SerializedLatestRequestKey, RequestTicket>();

    issue(key: LatestRequestKey): RequestTicket {
        const ticket = { key: serializeLatestRequestKey(key) };
        this.current.set(ticket.key, ticket);
        return ticket;
    }

    isCurrent(ticket: RequestTicket): boolean {
        return this.current.get(ticket.key) === ticket;
    }

    invalidate(key: LatestRequestKey): void {
        this.current.delete(serializeLatestRequestKey(key));
    }

    release(ticket: RequestTicket): void {
        if (this.isCurrent(ticket)) this.current.delete(ticket.key);
    }

    clear(): void {
        this.current.clear();
    }
}

export interface OwnerSnapshot {
    readonly sessionRevision: number;
    readonly ownerTabId: TabId;
    readonly remountRevision: number;
    readonly fileLinkRevision?: number;
    readonly selectedTableRevision?: number;
    readonly dialogInstanceId?: string;
    readonly userEditRevision?: number;
    readonly externalSyncRevision?: number;
}

export function fileLinkRevision(payload: TabPayload): number | undefined {
    if ('fileLink' in payload) return payload.fileLink.fileLinkRevision;
    if ('fileSource' in payload) return payload.fileSource.fileLinkRevision ?? 0;
    return undefined;
}

export function matchesOwnerSnapshot(state: Pick<TabsState, 'sessionRevision' | 'tabById'>, owner: OwnerSnapshot, currentDialogId?: string): boolean {
    if (!matchesSessionRevision(state, owner.sessionRevision)) return false;
    const tab = state.tabById[owner.ownerTabId];
    if (!tab || tab.meta.remountRevision !== owner.remountRevision) return false;
    const { meta, payload } = tab;
    return (owner.fileLinkRevision === undefined || fileLinkRevision(payload) === owner.fileLinkRevision)
        && (owner.selectedTableRevision === undefined || (payload.kind === 'DataViewer'
            && payload.page.selectedTableRevision === owner.selectedTableRevision))
        && (owner.dialogInstanceId === undefined || owner.dialogInstanceId === currentDialogId)
        && (owner.userEditRevision === undefined || meta.userEditRevision === owner.userEditRevision)
        && (owner.externalSyncRevision === undefined || meta.externalSyncRevision === owner.externalSyncRevision);
}

export interface OverwriteSnapshot {
    readonly tabId: TabId;
    readonly remountRevision: number;
    readonly fileLinkRevision: number;
    readonly userEditRevision: number;
}

export function captureOverwriteSnapshot({ meta, payload }: TabRecord): OverwriteSnapshot | undefined {
    const source = 'fileLink' in payload ? payload.fileLink : 'fileSource' in payload ? payload.fileSource : undefined;
    if (!source || !isLinkedFile(source)) return undefined;
    return {
        tabId: meta.id,
        remountRevision: meta.remountRevision,
        fileLinkRevision: source.fileLinkRevision,
        userEditRevision: meta.userEditRevision,
    };
}

export function canApplyExternalOverwrite(tab: TabRecord, approved: OverwriteSnapshot | undefined): boolean {
    return matchesOverwriteSnapshot(captureOverwriteSnapshot(tab), approved);
}

export function matchesOverwriteSnapshot(current: OverwriteSnapshot | undefined, approved: OverwriteSnapshot | undefined): boolean {
    return !!approved && !!current && current.tabId === approved.tabId
        && current.remountRevision === approved.remountRevision
        && current.fileLinkRevision === approved.fileLinkRevision
        && current.userEditRevision === approved.userEditRevision;
}

export type ExternalOverwriteAction = 'baselineOnly' | 'close' | 'syncText';

// The caller supplies *all* current matches using the existing file identity policy.
// Protect every new/edited match before choosing a representative, even a second tab.
export function planExternalOverwrite(
    matches: readonly TabRecord[],
    approved: ReadonlyMap<TabId, OverwriteSnapshot>,
    writtenText: string | null,
): ReadonlyMap<TabId, ExternalOverwriteAction> {
    return planOverwriteActions(matches.map(tab => ({
        tabId: tab.meta.id,
        unchanged: canApplyExternalOverwrite(tab, approved.get(tab.meta.id)),
        text: writtenText !== null && (tab.payload.kind === 'unknown' || ('document' in tab.payload && typeof tab.payload.document === 'string')),
    })));
}

export function planOverwriteActions<Id extends string>(
    matches: readonly { tabId: Id; unchanged: boolean; text: boolean }[],
): ReadonlyMap<Id, ExternalOverwriteAction> {
    const actions = new Map<Id, ExternalOverwriteAction>();
    const unchanged = matches.filter(tab => {
        if (tab.unchanged) return true;
        actions.set(tab.tabId, 'baselineOnly');
        return false;
    });
    for (const [index, { tabId, text }] of unchanged.entries()) {
        actions.set(tabId, index === 0 && text ? 'syncText' : 'close');
    }
    return actions;
}

// Save As has a writer. A pending destination save keeps its binding and a
// changed destination becomes a draft, unlike a writer-less external update.
export function saveAsDestinationAction(
    destination: TabRecord,
    approved: OverwriteSnapshot | undefined,
    options: Readonly<{ destinationIsSaving: boolean; sourceIsCurrent: boolean; confirmed: boolean }>,
): 'keepLinked' | 'detach' | 'close' {
    if (options.destinationIsSaving || !options.sourceIsCurrent || !options.confirmed) return 'keepLinked';
    return canApplyExternalOverwrite(destination, approved) ? 'close' : 'detach';
}

function pageSaved(payload: PageTabPayload): boolean {
    switch (payload.kind) {
        case 'timer':
        case 'bridge':
        case 'subscriber':
        case 'token':
        case 'key':
        case 'shell-manage':
            return payload.page.isDirty === false;
        case 'backupdb':
            return payload.page.path !== '';
        case 'DataViewer':
            return false; // Legacy DataViewer opens with code and savedCode: false.
        default:
            return true;
    }
}

export type TazSnapshotEncoder = (document: TazDocument) => string;

// The default accepts encoded panels. Runtime panel translation belongs to the
// codec, injected at store construction. Document ids never enter the comparison.
const encodedTazSnapshot: TazSnapshotEncoder = ({ boardTimeRange, boardNumericRange, panels }) =>
    JSON.stringify({ boardTimeRange, boardNumericRange, panels });

export interface DocumentComparisons {
    readonly compareDashboard?: (document: Extract<FileTabPayload, { kind: 'dsh' }>['document'], baseline: string) => boolean;
    readonly compareTaz?: (encoded: string, baseline: string) => boolean;
}

// Match encodeWrk: only the cell's own viewKey is transient. Damaged cells
// and nested fields are part of the file and must compare intact.
function worksheetSnapshot(sheet: WorksheetDocument): string {
    return JSON.stringify(sheet.map(cell => {
        if (!cell || typeof cell !== 'object' || Array.isArray(cell) || !('viewKey' in cell)) return cell;
        const { viewKey, ...stored } = cell;
        return stored;
    }));
}

export function isWorksheetContentEqual(sheet: WorksheetDocument, baseline: unknown): boolean {
    if (!Array.isArray(sheet) || typeof baseline !== 'string') return false;
    const current = worksheetSnapshot(sheet);
    if (current === baseline) return true;
    // A legacy file can still have view keys in its original read snapshot.
    if (!baseline.includes('"viewKey"')) return false;
    try {
        const saved: unknown = JSON.parse(baseline);
        return Array.isArray(saved) && current === worksheetSnapshot(saved);
    } catch {
        return false;
    }
}

function fileSaved(payload: FileTabPayload, encodeTazSnapshot: TazSnapshotEncoder, { compareDashboard, compareTaz }: DocumentComparisons): boolean {
    const baseline = payload.savedBaseline;
    if (!('value' in baseline)) return false;
    try {
        switch (payload.kind) {
            case 'taz': {
                const encoded = encodeTazSnapshot(payload.document);
                return compareTaz ? compareTaz(encoded, baseline.value) : encoded === baseline.value;
            }
            case 'dsh':
                return compareDashboard ? compareDashboard(payload.document, baseline.value) : JSON.stringify(payload.document) === baseline.value;
            case 'wrk':
                return isWorksheetContentEqual(payload.document, baseline.value);
            default:
                return payload.document === baseline.value;
        }
    } catch {
        return false;
    }
}

export function createTabContentSaved(encodeTazSnapshot: TazSnapshotEncoder = encodedTazSnapshot, comparisons: DocumentComparisons = {}) {
    type FileEntry = Pick<FileTabPayload, 'kind' | 'document'> & { saved: boolean };
    const files = new WeakMap<SavedBaseline<string>, FileEntry>();
    const pages = new WeakMap<PageTabPayload['page'], { kind: PageTabPayload['kind']; saved: boolean }>();

    return ({ payload }: TabRecord): boolean => {
        if ('document' in payload) {
            const { savedBaseline, kind, document } = payload;
            const cached = files.get(savedBaseline);
            if (cached?.kind === kind && cached.document === document) return cached.saved;
            const saved = fileSaved(payload, encodeTazSnapshot, comparisons);
            files.set(savedBaseline, { kind, document, saved });
            return saved;
        }
        if (payload.kind === 'unknown' && typeof payload.content === 'string') {
            return 'value' in payload.savedBaseline && payload.content === payload.savedBaseline.value;
        }
        if ('page' in payload) {
            const { kind, page } = payload;
            const cached = pages.get(page);
            if (cached?.kind === kind) return cached.saved;
            const saved = pageSaved(payload);
            pages.set(page, { kind, saved });
            return saved;
        }
        return true;
    };
}

export const isTabContentSaved = createTabContentSaved();

export interface TabSaveStatusInput {
    readonly hasPendingWrite?: boolean;
    readonly isFileSnapshotCurrent?: boolean;
    readonly isUnconfirmed?: boolean;
    readonly contentSaved?: typeof isTabContentSaved;
}

export function resolveTabSaveStatus(tab: TabRecord, input: TabSaveStatusInput = {}) {
    const { payload } = tab;
    const isUnconfirmed = input.isUnconfirmed ?? ('savedBaseline' in payload && isUnconfirmedBaseline(payload.savedBaseline));
    const isSaved = (input.contentSaved ?? isTabContentSaved)(tab)
        && !('fileLink' in payload && (input.hasPendingWrite || input.isFileSnapshotCurrent === false))
        && !(payload.kind === 'taz' && payload.hasUnsavedUiChanges);
    return { isSaved, isUnconfirmed };
}
