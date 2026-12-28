import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { getTableInfo } from '@/api/repository/api';
import { getTableType } from '@/utils/dashboardUtil';
import { isMountedDatabase } from '@/utils/currentDatabaseState';
import { DefaultChartOption } from '@/utils/eChartHelper';
import { buildPanelOptionForType, type PanelEditorMode } from '@/utils/dashboardPanelTypeChange';
import { getRegistryStore } from '@/dashboardRuntime/registryStores';
import { uniquePanel } from '@/utils/dashboardGridPosition';
import { isSyncController, prunePanelSyncGroups, type DashboardSyncGroup } from '@/utils/dashboardSyncGroups';
import { sameData } from '@/features/tabs/core';
import type { useTabDialog } from '@/features/tabs/runtime';
import { baseTable, bindCatalog, columnRequest, columnSource, emptyRows, findTableRow, metadataTable, mixedAxis, promotedTag, reduceRows, resolved, rowReady, uniqueIndices, validTableColumns } from './Block/model';
import { tableInputsReady } from './validation';
import type { ColumnResult, ColumnUpdate, DraftKey, DraftRows, PanelSetter } from './Block/types';
import { editorFor } from './editorDefinition';

type Dialog = ReturnType<typeof useTabDialog>;
export type Ticket = { dialog: symbol; targetEpoch: number; request: number };
type Catalog = { status: 'loading' | 'ready' | 'failed'; tables: any[] };

const hostFields = ['title', 'theme', 'childBoard'] as const;

function clearedHostFields(draft: any) {
    return hostFields.filter(key => Object.prototype.hasOwnProperty.call(draft, key) && draft[key] === undefined);
}

// Type repair can supply defaults and JSON migration drops undefined. Keep an
// explicit clear in the draft until it can override the saved panel's value.
export function preserveHostClears(draft: any, next: any) {
    for (const key of clearedHostFields(draft)) next[key] = undefined;
    return next;
}

function applyPanelDraft(draft: any, retained?: any) {
    const next = { ...retained, ...draft };
    const isExtension = editorFor(draft.type).editor === 'module';
    // Resolve clears only at commit. Built-in charts require a title and theme
    // on reopen, while an extension can omit all three host fields.
    for (const key of clearedHostFields(draft)) {
        if (isExtension || key === 'childBoard') {
            delete next[key];
        } else {
            next[key] = DefaultChartOption[key];
            if (key === 'title' && next.commonOptions) next.commonOptions = { ...next.commonOptions, title: next.title };
        }
    }
    return next;
}

export function mergeEditedPanel(current: any, draft: any) {
    const retained = { ...current };
    if (editorFor(draft.type).editor === 'module') {
        for (const key of [...Object.keys(DefaultChartOption), 'transformBlockList', 'chartInfo', 'plg']) {
            if (key !== 'title' && key !== 'theme') delete retained[key];
        }
    } else delete retained.extension;
    const next = applyPanelDraft(draft, retained);
    next.id = current.id;
    for (const field of ['x', 'y', 'w', 'h']) {
        if (Object.prototype.hasOwnProperty.call(current, field)) next[field] = current[field];
        else delete next[field];
    }
    return next;
}

type CommitSyncGroups = (groups: unknown, panels: unknown) => DashboardSyncGroup[] | 'conflict' | undefined;

export function commitPanel(dialog: Dialog, panel: any, editId?: string, commitSyncGroups?: CommitSyncGroups) {
    let syncConflict = false;
    const result = dialog.tryCommit(board => {
        const previous = board.dashboard.panels;
        const target = editId !== undefined ? uniquePanel(previous, editId) : undefined;
        if (editId !== undefined ? !target : previous.some((item: any) => item?.id === panel.id)) return;
        const isExtension = editorFor(panel.type).editor === 'module';
        if (isExtension && getRegistryStore('main').isSuspended(panel.extension?.installName)) return;
        const nextPanel = target ? mergeEditedPanel(target, panel) : applyPanelDraft(panel);
        const panels = target ? previous.map((item: any) => item === target ? nextPanel : item) : [...previous, nextPanel];
        // Check the live definition before treating a missing role as a deliberate downgrade.
        let syncGroups = isExtension ? commitSyncGroups?.(board.dashboard.syncGroups, panels) : undefined;
        if (syncGroups === 'conflict') {
            syncConflict = true;
            return;
        }
        if (isSyncController(target) && !isSyncController(nextPanel)) {
            syncGroups = prunePanelSyncGroups(board.dashboard.syncGroups, panels, nextPanel.id);
        }
        return { ...board, dashboard: { ...board.dashboard, panels, ...(syncGroups && { syncGroups }) } };
    }, true);
    return syncConflict ? { status: 'sync-conflict' as const } : result;
}

function target(panel: any) {
    return JSON.stringify([panel.type, panel.extension?.installName, panel.extension?.typeId]);
}

// TQL has no editable series. Park the previous row and key for the transition back.
function seriesIdentity(block: any) {
    return JSON.stringify([block.id, block.table, block.userName, !!block.customTable]);
}

function seriesByIdentity(rows: DraftRows) {
    const saved = new Map<string, { block: any; key: DraftKey }>();
    const blocks = Array.isArray(rows.panel.blockList) ? rows.panel.blockList : [];
    for (const i of uniqueIndices(blocks, block => block.id).values()) {
        if (i < 0) continue;
        const block = blocks[i];
        saved.set(seriesIdentity(block), { block, key: rows.keys[i] });
    }
    return saved;
}

// All producers, including deferred callbacks, reduce against the live sidecar.
// React receives the resulting immutable snapshot, never an intermediate panel.
function createEditorDraftSession(dialog: Dialog, publish: (state: DraftRows) => void) {
    let rows = emptyRows();
    let builtInDraft: DraftRows | undefined;
    let parkedSeries: { approvals: ReturnType<typeof seriesByIdentity>; promoted: ReadonlySet<object> } | undefined;
    let tables: any[] = [];
    let targetEpoch = 0, request = 0;
    const validations = new Map<string, number>();
    const advance = () => { targetEpoch++; validations.clear(); };
    const cancelRequests = () => { request++; };
    const ticket = (): Ticket => ({ dialog: dialog.dialogInstanceId, targetEpoch, request: ++request });
    const currentBoard = (epoch = targetEpoch) => epoch === targetEpoch ? dialog.current() : undefined;
    const alive = (epoch: number) => !!currentBoard(epoch);
    const current = (token: Ticket) => token.dialog === dialog.dialogInstanceId && token.request === request && alive(token.targetEpoch);
    const isResolved = (index: number) => !!rows.keys[index] && rowReady(rows.keys[index]);
    const accept = (draft: DraftRows) => {
        const next = bindCatalog(draft, tables);
        if (next === rows) return;
        rows = next;
        publish(rows);
    };
    const dispatch = (action: Parameters<typeof reduceRows>[1]) => {
        const next = reduceRows(rows, action);
        if (action.type === 'panel' && parkedSeries && editorFor(next.panel.type).editor === 'rows') {
            const saved = parkedSeries.approvals;
            const restored = seriesByIdentity(next);
            const keys = next.keys.map((key, i) => {
                const block = next.panel.blockList[i];
                const id = seriesIdentity(block);
                const previous = restored.get(id) && saved.get(id);
                if (!previous) return { ...key, columns: null };
                return { ...key, columns: previous.key.columns, promotedTag: key.promotedTag || promotedTag(previous.block, previous.key, block) };
            });
            parkedSeries = undefined;
            return accept({ ...next, keys });
        }
        accept(next);
    };
    const setPanel = (update: Parameters<PanelSetter>[0], edit: boolean, promoted?: ReadonlySet<object>) => {
        if (!dialog.current()) return;
        const previous = rows.panel;
        const panel = typeof update === 'function' ? update(previous) : update;
        if (panel === previous || (edit && sameData(panel, previous, 'ignore'))) return;
        if (edit) dialog.markDirty();
        if (target(previous) !== target(panel)) {
            advance();
            if (editorFor(panel.type).editor === 'module') {
                if (previous.type && editorFor(previous.type).editor !== 'module') builtInDraft = rows;
            } else if (builtInDraft) {
                rows = reduceRows(builtInDraft, { type: 'catalog' });
                builtInDraft = undefined;
            }
            if (rows.panel.type && editorFor(panel.type).editor === 'query' && editorFor(rows.panel.type).editor === 'rows') {
                parkedSeries = { approvals: seriesByIdentity(rows), promoted: promoted ?? new Set() };
            }
        }
        dispatch({ type: 'panel', panel, promoted });
    };
    const edit: PanelSetter = update => setPanel(update, true);
    function sync(update: Parameters<PanelSetter>[0]): void;
    function sync(update: (panel: any, key: DraftKey) => any, metadata: ColumnUpdate): ColumnResult;
    function sync(update: Parameters<PanelSetter>[0], metadata?: ColumnUpdate) {
        if (!metadata) return setPanel(update, false);
        // Check the live request before running its updater. A stale response must never repair a different row.
        const { index, request } = metadata;
        const key = rows.keys[index];
        if (!dialog.current() || !key || !resolved(key.conversion) || tables !== metadata.tables) return 'stale';
        const block = rows.panel.blockList[index];
        const table = metadataTable(tables, block);
        const virtual = !!baseTable(block);
        if (!table || columnRequest(key, table, block, virtual) !== request) return 'stale';
        const panel = update(rows.panel, key);
        const next = panel.blockList[index];
        if (next === block || !Array.isArray(next?.tableInfo) || !next.tableInfo.length) return 'stale';
        if (mixedAxis(panel.blockList, index, next, isResolved)) return 'mixed';
        const keys = [...rows.keys];
        keys[index] = { ...key, columns: { source: columnSource(table, virtual), tables } };
        accept({ ...rows, panel, keys });
        return 'applied';
    }
    const selectBuiltIn = (type: string, mode: PanelEditorMode) => {
        const active = rows.panel;
        const fromModule = editorFor(active.type).editor === 'module';
        const prior = fromModule ? builtInDraft : rows;
        const source = prior?.panel;
        const base = source && editorFor(source.type).editor === 'query' && !parkedSeries
            ? { ...source, blockList: [], transformBlockList: [] }
            : source ?? { ...structuredClone(DefaultChartOption), id: active.id };
        const next = source?.type === type ? { ...source } : buildPanelOptionForType(base, type, mode);
        if (fromModule) {
            for (const key of [...hostFields, 'x', 'y', 'w', 'h']) {
                if (Object.prototype.hasOwnProperty.call(active, key)) next[key] = active[key];
            }
            if (next.commonOptions) next.commonOptions = { ...next.commonOptions, title: next.title };
        } else preserveHostClears(active, next);
        // The type builder preserves row order. This is the only point where we
        // can identify generated filters even when IDs are missing or repeated.
        if (source?.type === type) return edit(next);
        const promoted = new Set<object>();
        if (Array.isArray(base.blockList) && Array.isArray(next.blockList)) {
            next.blockList.forEach((block: any, i: number) => {
                const before = base.blockList[i];
                const wasPromoted = prior?.keys[i]?.promotedTag || parkedSeries?.promoted.has(before);
                if (before && promotedTag(before, { promotedTag: wasPromoted }, block)) promoted.add(block);
            });
        }
        setPanel(next, true, promoted);
    };
    const beginValidation = (index: number) => {
        const marker = rows.transforms[index];
        if (!marker) return;
        const epoch = targetEpoch;
        const reqId = (validations.get(marker.key) ?? 0) + 1;
        validations.set(marker.key, reqId);
        return (valid: boolean, warn?: () => void) => {
            const i = rows.transforms.findIndex(entry => entry.key === marker.key && entry.rev === marker.rev);
            if (!alive(epoch) || i < 0 || validations.get(marker.key) !== reqId) return;
            validations.delete(marker.key);
            sync((panel: any) => ({ ...panel, transformBlockList: panel.transformBlockList.map((item: any, j: number) =>
                j === i ? { ...item, valid } : item) }));
            warn?.();
        };
    };
    return {
        get rows() { return rows; },
        get builtInDraft() { return builtInDraft?.panel; },
        get epoch() { return targetEpoch; },
        rowIndex: (key: string, revision?: number) => rows.keys.findIndex(row => row.rowKey === key && (revision === undefined || row.tableRevision === revision)),
        commitTable: ({ rowKey, tableRevision }: DraftKey) => {
            if (dialog.current()) dispatch({ type: 'commit', key: rowKey, revision: tableRevision });
        },
        setCatalog: (catalog: any[]) => {
            tables = catalog;
            dispatch({ type: 'catalog' });
        },
        isResolved,
        ready: () => tableInputsReady(rows.keys),
        markDirty: dialog.markDirty,
        currentBoard,
        advance, cancelRequests, ticket, current, alive, dispatch, edit, sync, selectBuiltIn, beginValidation,
    };
}
export type EditorDraftSession = ReturnType<typeof createEditorDraftSession>;

export function useEditorDraftSession(dialog: Dialog, catalog: Catalog) {
    const [rows, publish] = useState(emptyRows);
    const session = useMemo(() => createEditorDraftSession(dialog, publish), [dialog]);
    useLayoutEffect(() => () => session.advance(), [session]);
    // Invalidate in-flight conversions before a response can reach a replaced catalog.
    useLayoutEffect(() => {
        session.setCatalog(catalog.tables);
    }, [catalog.tables, session]);
    useEffect(() => {
        if (catalog.status === 'loading') return;
        for (const [i, row] of session.rows.keys.entries()) {
            if (row.conversion !== 'awaiting-tables') continue;
            const block = session.rows.panel.blockList[i];
            const table = catalog.status === 'ready' && findTableRow(catalog.tables, baseTable(block) ?? '', block.userName, false);
            const usable = table && getTableType(table[4]) === 'tag' && !isMountedDatabase(table[6]);
            const ref = { key: row.rowKey, revision: row.tableRevision };
            // Free typing retains the old row type. A known log or mount is
            // outside the stat conversion, while missing metadata must block it.
            const excluded = block.customTable && table && !usable;
            session.dispatch({ ...ref, type: 'columns', status: excluded ? undefined : usable ? 'awaiting-columns' : 'failed' });
            if (!usable) continue;
            const epoch = session.epoch;
            const request = columnRequest(row, table);
            const finish = (columns: any[]) => {
                const index = session.rowIndex(ref.key, ref.revision);
                if (!session.alive(epoch) || index < 0) return;
                const live = session.rows.panel.blockList[index];
                const target = findTableRow(catalog.tables, baseTable(live) ?? '', live.userName, false);
                if (!target || columnRequest(session.rows.keys[index], target) !== request) {
                    session.dispatch({ type: 'catalog' });
                    return;
                }
                session.dispatch({ ...ref, type: 'resolve', table, columns, tables: catalog.tables });
            };
            void Promise.resolve().then(() => getTableInfo(table[6], table[2]))
                .then(result => finish(validTableColumns(result) ?? []), () => finish([]));
        }
    }, [catalog, rows, session]);
    return session;
}
