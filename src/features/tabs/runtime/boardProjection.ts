import {
    createLinkedFile, createNoBaseline, createTabRecord, createTemplateBaseline, createTemplateSource,
    createUnlinkedSource, createUnsavedFile, fileLinkRevision, formatTabTitleForDisplay, kindFromFileName,
    resolveTabTitle, sameData, TAB_KIND_RULES,
    type ImageExtension, type PageTabKind, type PageTabPayload, type SavedBaseline, type ShellRef,
    type TabId, type TabKind, type TabPayload, type TabRecord, type TabsState, type TazDocument, type TemplateRef,
} from '../core';
import { clearLinkedTemplate } from '@/utils/boardSaveResult';
import { isBoardContentSaved } from '@/utils/boardSaveStatus';
import type { GBoardListType as Board } from './types';

// These are projections only. Keys disappear with the immutable record or snapshot.
const views = new WeakMap<TabRecord, Board>();
const lists = new WeakMap<TabsState, Board[]>();

export { sameData };

export function editorContent({ payload }: TabRecord) {
    if (payload.kind === 'unknown') return payload.content;
    if (payload.kind === 'taz') {
        const { panels, boardTimeRange, boardNumericRange, unreadablePanels } = payload.document;
        return { panels, boardTimeRange, boardNumericRange, unreadablePanels };
    }
    if ('document' in payload) return payload.document;
}

export function boardKind(board: Pick<Board, 'name' | 'path' | 'type'>): TabKind {
    if (board.path || !board.type) return kindFromFileName(board.name ?? '');
    return Object.prototype.hasOwnProperty.call(TAB_KIND_RULES, board.type)
        ? board.type as TabKind : kindFromFileName('.' + board.type);
}

type PageFields = Pick<Board, 'name' | 'mode' | 'code' | 'savedCode'>;

export function pagePayload(kind: PageTabKind, fields: PageFields, selectedTableRevision = 0): PageTabPayload {
    const { code, mode, savedCode: savedDetail } = fields;
    switch (kind) {
        case 'timer':
        case 'bridge':
        case 'key':
        case 'token':
        case 'subscriber':
        case 'shell-manage': {
            const isDirty = !isBoardContentSaved({ ...fields, type: kind });
            if (mode === 'create' || (!mode && !code)) {
                const page = { mode: 'create', draft: code, isDirty, savedDetail } as const;
                return kind === 'subscriber' ? { kind, page: { ...page, bridge: code?.bridge } } : { kind, page };
            }
            const shared = { mode: 'detail', isDirty, savedDetail } as const;
            if (kind === 'subscriber') return { kind, page: { ...code?.subr, bridgeName: code?.subr?.bridge, bridge: code?.bridge, ...shared } };
            if (kind === 'shell-manage') return { kind, page: { shell: code, command: code?.command, ...shared } };
            return { kind, page: { ...code, ...shared } };
        }
        case 'camera':
            return { kind, page: {
                mode: mode ?? 'readonly', alias: code?.alias ?? '', cameraId: code?.camera_id ?? '',
                ip: code?.ip, port: code?.port, detailLoaded: code?.detailLoaded, detail: code, savedDetail,
            } };
        case 'backupdb': {
            const path = code?.path ?? '';
            const requested = code?.mode ?? mode;
            const backupMode = requested === 'VIEW' || requested === 'CREATE' ? requested : path ? 'VIEW' : 'CREATE';
            return { kind, page: { ...code, path, mode: backupMode } };
        }
        case 'DataViewer': return { kind, page: { ...code, selectedTableRevision } };
        case 'DBTable': return { kind, page: code ?? { tableInfo: [] } };
        case 'language':
        case 'ssh-key': return { kind, page: {} };
        case 'appStore': return { kind, page: code ?? { app: { name: fields.name } } };
        default: return { kind, page: code || {} };
    }
}

function pageFields(payload: PageTabPayload): Omit<PageFields, 'name'> {
    switch (payload.kind) {
        case 'timer':
        case 'bridge':
        case 'key':
        case 'token':
        case 'subscriber':
        case 'shell-manage': {
            const { mode, isDirty, savedDetail, ...detail } = payload.page;
            let code: unknown = detail;
            if (payload.page.mode === 'create') {
                const { draft } = payload.page;
                code = payload.kind === 'subscriber' && payload.page.bridge ? { ...draft, bridge: payload.page.bridge } : draft;
            } else if (payload.kind === 'shell-manage') {
                const { shell, command } = payload.page;
                code = command === undefined ? shell : { ...shell, command };
            } else if (payload.kind === 'subscriber') {
                const { bridge, bridgeName, mode, isDirty, savedDetail, ...subr } = payload.page;
                code = { bridge, subr: bridgeName === undefined ? subr : { ...subr, bridge: bridgeName } };
            }
            return { mode, code, savedCode: isDirty === false ? code : 'savedDetail' in payload.page ? savedDetail : false };
        }
        case 'camera': {
            const { mode, cameraId, alias, ip, port, detailLoaded, detail, savedDetail } = payload.page;
            const code = {
                ...detail, alias, camera_id: cameraId,
                ...(ip !== undefined && { ip }), ...(port !== undefined && { port }),
                ...(detailLoaded !== undefined && { detailLoaded }),
            };
            return { mode, code, savedCode: savedDetail === detail || !('savedDetail' in payload.page) ? code : savedDetail };
        }
        case 'DataViewer': {
            const { selectedTableRevision, ...code } = payload.page;
            return { code, savedCode: false };
        }
        case 'language':
        case 'ssh-key': return { code: '', savedCode: '' };
        case 'DBTable': return { code: payload.page, savedCode: false };
        case 'backupdb': return { code: payload.page, savedCode: undefined };
        default: return { code: payload.page, savedCode: payload.page };
    }
}

function tazDocument(board: Board): TazDocument {
    return {
        documentId: board.documentId ?? '', version: board.version, versionFloor: board.versionFloor ?? '2.1.0',
        boardTimeRange: board.boardTimeRange ?? { start: '', end: '' },
        boardNumericRange: board.boardNumericRange ?? { start: '', end: '' },
        panels: board.panels ?? [], unreadablePanels: board.unreadablePanels, loadWarning: board.loadWarning,
    };
}

function templateOf(board: Board): TemplateRef | undefined {
    if (board.template) return board.template;
    if (board.templateKey || board._CHEAT_SHEET) {
        return { canonicalKey: board.templateKey ?? board.name, origin: 'reference' };
    }
}

function baselineOf(board: Board, previous?: TabPayload): SavedBaseline<string> {
    if (board.savedBaseline) return board.savedBaseline as SavedBaseline<string>;
    const old = previous && 'savedBaseline' in previous && previous.savedBaseline;
    if (old && 'value' in old && old.value === board.savedCode) return old as SavedBaseline<string>;
    return board.savedCode === false || board.savedCode === undefined ? createNoBaseline() : createTemplateBaseline(board.savedCode);
}

function payloadOf(board: Board, previous?: TabRecord): TabPayload {
    const kind = boardKind(board);
    if (kind === 'new') return { kind };
    if (kind === 'term') {
        const shell = board.shell as Partial<ShellRef> | undefined;
        return { kind, shell: { id: '', icon: 'term', label: board.name, ...shell } };
    }
    const old = previous?.payload;
    const rule = TAB_KIND_RULES[kind];
    if (rule.openPolicy !== 'multiple') {
        return pagePayload(rule.kind, board, old?.kind === 'DataViewer' ? old.page.selectedTableRevision : 0);
    }
    const prior = previous && toBoardView(previous);
    const changed = prior && (prior.path !== board.path || prior.name !== board.name);
    const revision = (old && fileLinkRevision(old) || 0) + Number(!!changed);
    const { name = '', path, type = kind, code } = board;
    const template = templateOf(board);
    const linked = path ? createLinkedFile({ path, name }, revision) : undefined;
    const savedBaseline = baselineOf(board, old);
    if (rule.kind === 'image' || rule.kind === 'unknown') {
        const kind = rule.kind;
        const fileSource = linked ?? {
            ...(template ? createTemplateSource(template, name) : createUnlinkedSource(name)), fileLinkRevision: revision,
        };
        const dot = name.lastIndexOf('.');
        const extension = (dot !== -1 && (path || type === kind) ? name.slice(dot + 1) : type === kind ? '' : type).toLowerCase();
        return kind === 'image'
            ? { kind, extension: extension as ImageExtension, base64: code, fileSource, savedBaseline }
            : { kind, extension, content: code, fileSource, savedBaseline };
    }
    const fileLink = linked ?? createUnsavedFile(name, revision, template);
    switch (rule.kind) {
        case 'wrk': return { kind: rule.kind, fileLink, savedBaseline, document: board.sheet ?? [] };
        case 'dsh': return { kind: rule.kind, fileLink, savedBaseline, document: board.dashboard ?? { panels: [] } };
        case 'taz': {
            const document = tazDocument(board);
            return { kind: rule.kind, fileLink, savedBaseline, hasUnsavedUiChanges: board.hasUnsavedTazChanges,
                document: old?.kind === 'taz' && sameData(old.document, document) ? old.document : document };
        }
        default: return { kind: rule.kind, fileLink, savedBaseline, document: code, autoRun: board.autoRun };
    }
}

// A file extension must never impersonate a tool page, including after a detach.
function unknownType(extension: string) {
    return extension && !Object.prototype.hasOwnProperty.call(TAB_KIND_RULES, extension) ? extension : 'unknown';
}

// Incoming editor objects may have additional component fields. Reuse the exact immutable input when possible.
export function cacheBoardView(tab: TabRecord, board: Board) {
    if (views.has(tab)) return;
    const type = tab.payload.kind === 'unknown' ? unknownType(board.type) : board.type;
    views.set(tab, clearLinkedTemplate(type === board.type ? board : { ...board, type }));
}

export function fromBoardDraft(board: Board, previous?: TabRecord): TabRecord {
    const before = previous && toBoardView(previous);
    if (previous && sameData(before, board)) return previous;
    if (before && before.type === board.type && before.code !== board.code && sameData(before.code, board.code)) {
        board = { ...board, code: before.code };
    }
    const payload = payloadOf(board, previous);
    const created = createTabRecord(board.id as TabId, payload);
    const tab = previous ? { ...created, meta: previous.meta } : created;
    cacheBoardView(tab, board);
    return tab;
}

function project(tab: TabRecord): Board {
    const { meta: { id }, payload } = tab;
    const base = {
        id, type: payload.kind, name: formatTabTitleForDisplay(resolveTabTitle(tab)), path: '',
        code: '', savedCode: false, panels: [], range_bgn: '', range_end: '',
    };
    if ('page' in payload) return { ...base, ...pageFields(payload) };
    if (payload.kind === 'new') return { ...base, sheet: [] };
    if (payload.kind === 'term') return { ...base, shell: payload.shell };
    const source = 'fileLink' in payload ? payload.fileLink : payload.fileSource;
    const template = source.status !== 'linked' && 'template' in source && source.template;
    const { savedBaseline } = payload;
    const file = {
        ...base, path: source.status === 'linked' ? source.file.path : '',
        ...(template && { template, templateKey: template.canonicalKey, _CHEAT_SHEET: true }),
        savedCode: 'value' in savedBaseline ? savedBaseline.value : false, savedBaseline,
    };
    switch (payload.kind) {
        case 'image': return { ...file, type: payload.extension, code: payload.base64 };
        case 'unknown': return { ...file, type: unknownType(payload.extension), code: payload.content };
        case 'dsh': return { ...file, dashboard: payload.document };
        case 'wrk': return { ...file, sheet: payload.document as Board['sheet'] };
        case 'taz': return {
            ...file, ...payload.document, hasUnsavedTazChanges: payload.hasUnsavedUiChanges,
            panels: payload.document.panels as Board['panels'], unreadablePanels: payload.document.unreadablePanels as Board['unreadablePanels'],
        };
        default: return { ...file, code: payload.document, autoRun: payload.autoRun };
    }
}

export function toBoardView(tab: TabRecord): Board {
    const cached = views.get(tab);
    if (cached) return cached;
    const board = project(tab);
    views.set(tab, board);
    return board;
}

export function toBoardList(state: TabsState): Board[] {
    const cached = lists.get(state);
    if (cached) return cached;
    const boards = state.order.map(id => toBoardView(state.tabById[id]!));
    lists.set(state, boards);
    return boards;
}
