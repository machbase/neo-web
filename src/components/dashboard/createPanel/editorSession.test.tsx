import { act, renderHook, waitFor } from '@testing-library/react';
import { decodeDsh, encodeDsh } from '@/features/tabs/codecs/dshCodec';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useTabDialog, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { getRegistryStore } from '@/dashboardRuntime/registryStores';
import { getTableInfo } from '@/api/repository/api';
import { DefaultTagTableOption } from '@/utils/eChartHelper';
import { expandedTagFilters } from '@/utils/dashboardConditions';
import { parseDashboardSeries } from '@/utils/DashboardQueryParser';
import { setDatabases, resetCurrentDatabase } from '@/utils/currentDatabaseState';
import { deleteQueryRow } from '@/utils/helpers/Dashboard/BlockHelper';
import { commitPanel, mergeEditedPanel, useEditorDraftSession } from './editorSession';
import { baseTable, columnRequest, columnSource, emptyRows, reduceRows, validTableColumns } from './Block/model';
import type { Conversion } from './Block/types';
import { getPanelEditorIssue } from './validation';

jest.mock('@/api/repository/api', () => ({ getTableInfo: jest.fn() }));
const table = ['F', 'SYS', 18, 'F.SYS.X_STATION', 6, 0, 5];
const columns = (name: string) => [[name, 5, 80, 0, 134217728], ['TIME', 6, 8, 1, 16777216], ['VALUE', 20, 8, 2, 33554432]];
const source = (useCustom = false) => ({ ...structuredClone(DefaultTagTableOption), id: 'same', table: 'F.SYS.V$X_STATION_STAT', userName: 'SYS',
    type: 'tag', isVisible: true, tag: 'TAG1', name: 'NAME', useCustom, aggregator: 'avg', values: [{ alias: '', value: '', aggregator: 'avg' }],
    filter: [{ id: 'tag', column: 'NAME', operator: 'in', value: 'TAG1', useFilter: true }] });
const original = { id: 'p', type: 'Line', childBoard: 'child', future: 7, y: 0 };
const board = { id: 'd', type: 'dsh', name: 'test.dsh', path: '/', dashboard: { panels: [original] } };
const wrapper = ({ children }: any) => <TabsTestRoot initialBoards={[board] as any}>{children}</TabsTestRoot>;
function setup(tables = [table]) {
    return renderHook(({ status }: { status: 'loading' | 'ready' | 'failed' }) => {
        const dialog = useTabDialog('d', false, true);
        const session = useEditorDraftSession(dialog, { status, tables });
        return { dialog, session, commands: useTabRuntimeCommands() };
    }, { wrapper, initialProps: { status: 'loading' as 'loading' | 'ready' | 'failed' } });
}
afterEach(() => { jest.restoreAllMocks(); jest.clearAllMocks(); resetCurrentDatabase(); });

test.each(['Line', 'Extension'])('merging %s distinguishes an omitted board link from an explicit clear', type => {
    expect(mergeEditedPanel(original, { type })).toStrictEqual({ ...original, type });
    const draft = { type, childBoard: undefined };
    const merged = mergeEditedPanel(original, draft);
    expect(merged).not.toHaveProperty('childBoard');
    expect(merged).toStrictEqual({ id: 'p', type, future: 7, y: 0 });
    expect(original.childBoard).toBe('child');
    expect(draft).toHaveProperty('childBoard', undefined);
});

test.each(['Line', 'Tql chart'])('merging a %s draft resets only explicitly cleared required fields', type => {
    const current = { ...original, type: 'Extension', title: 'Note', theme: 'chalk' };
    const commonOptions = Object.freeze({ title: 'Note', isLegend: false });
    const draft = { type, title: undefined, theme: undefined, commonOptions };
    expect(mergeEditedPanel(current, draft)).toStrictEqual({
        ...original, type, title: 'New chart', theme: 'dark', commonOptions: { title: 'New chart', isLegend: false },
    });
    expect(mergeEditedPanel(current, { type, title: '' })).toStrictEqual({ ...current, type, title: '' });
    expect(draft).toHaveProperty('title', undefined);
    expect(draft).toHaveProperty('theme', undefined);
    expect(current).toMatchObject({ title: 'Note', theme: 'chalk' });
});

test('creating an extension omits cleared host options without changing the draft or package settings', () => {
    const { result } = setup();
    const { dialog } = result.current;
    const extension = { installName: 'note', typeId: 'note', settings: { childBoard: 'package.dsh' } };
    const draft = { id: 'new', type: 'Extension', extension, title: undefined, theme: undefined, childBoard: undefined };
    act(() => { expect(commitPanel(dialog, draft).status).toBe('committed'); });
    expect(dialog.current()?.dashboard.panels[1]).toStrictEqual({ id: 'new', type: 'Extension', extension });
    for (const key of ['title', 'theme', 'childBoard']) expect(draft).toHaveProperty(key, undefined);
});

test('tryCommit reads the live row, retains unknown settings and stops on suspension, duplicate, disappearance and dismissal', () => {
    const { result } = setup();
    const { dialog, commands } = result.current;
    const draft = { id: 'p', type: 'Extension', x: 0, y: 0, w: 7, h: 7,
        extension: { installName: 'note', typeId: 'note', settings: [{ text: 'keep', rowKey: 'owned by extension' }] } };
    const replace = (panels: any[]) => act(() => { commands.updateBoards(items => items.map(item => ({ ...item, dashboard: { panels } }))); });
    const suspended = jest.spyOn(getRegistryStore('main'), 'isSuspended').mockReturnValue(true);
    expect(commitPanel(dialog, draft, 'p')).toEqual({ status: 'conflict' });
    suspended.mockReturnValue(false);
    for (const panels of [[], [original, original]]) {
        replace(panels);
        const before = dialog.current();
        expect(commitPanel(dialog, draft, 'p')).toEqual({ status: 'conflict' });
        expect(dialog.current()).toBe(before);
    }
    replace([{ ...original, y: 7 }]);
    act(() => { expect(commitPanel(dialog, draft, 'p').status).toBe('committed'); });
    expect(dialog.current()?.dashboard.panels).toEqual([{ ...original, y: 7, type: 'Extension', extension: draft.extension }]);
    dialog.dismiss();
    const edit = jest.fn();
    expect(dialog.tryCommit(edit)).toEqual({ status: 'stale' });
    expect(edit).not.toHaveBeenCalled();
});

test.each(['NAME', 'DEVICE'])('qualified conversion keeps TAG1 with the real %s column in every query', name => {
    for (const useCustom of [false, true]) for (const type of ['Line', 'Bar', 'Scatter', 'Text']) {
        const panel = { type: 'Pie', blockList: [source(useCustom)] };
        const loaded = reduceRows(emptyRows(), { type: 'panel', panel });
        const pending = reduceRows(loaded, { type: 'panel', panel: { ...panel, type } });
        expect(pending.keys[0].conversion).toBe('awaiting-tables');
        const ref = { key: pending.keys[0].rowKey, revision: pending.keys[0].tableRevision };
        const fetching = reduceRows(pending, { type: 'columns', ...ref, status: 'awaiting-columns' });
        const done = reduceRows(fetching, { type: 'resolve', ...ref, table, columns: columns(name) });
        expect(done.keys[0].conversion).toBe('ready');
        expect(done.panel.blockList[0]).toMatchObject({ table: 'F.SYS.X_STATION', name, tag: 'TAG1', useCustom });
        const { slots } = parseDashboardSeries(type.toLowerCase(), 'TIME_VALUE' as any, done.panel.blockList, [], [], [],
            { start: 1, end: 2, interval: { IntervalType: 'min', IntervalValue: 1 } } as any);
        expect(slots[0].query.sql).toContain(name);
        expect(slots[0].query.sql).toContain("'TAG1'");
        expect(JSON.stringify(done.panel)).not.toMatch(/rowKey|tableRevision|conversion/);
    }
});

test('copy during lookup has its own request and key, a failed row stays blocked, late replies cannot rewrite another row', async () => {
    const { result, rerender } = setup();
    const { session } = result.current;
    const release: ((result: any) => void)[] = [];
    jest.mocked(getTableInfo).mockImplementation(() => new Promise(resolve => release.push(resolve)));
    act(() => { session.sync({ type: 'Gauge', blockList: [source()] }); session.selectBuiltIn('Line', 'edit'); });
    expect(session.rows.keys[0].conversion).toBe('awaiting-tables');
    expect(session.ready()).toBe(false);
    rerender({ status: 'ready' });
    await waitFor(() => expect(release).toHaveLength(1));
    expect(session.rows.keys[0].conversion).toBe('awaiting-columns');
    act(() => session.edit((panel: any) => ({ ...panel, blockList: [...panel.blockList, { ...panel.blockList[0] }] })));
    const key = session.rows.keys[1].rowKey;
    expect(key).not.toBe(session.rows.keys[0].rowKey);
    expect(session.ready()).toBe(false);
    await waitFor(() => expect(release).toHaveLength(2));
    await act(async () => release[1]({ success: true, data: { rows: [...columns('NAME'), ...columns('DEVICE')] } }));
    expect(session.rows.keys[1].conversion).toBe('failed');
    act(() => session.edit((panel: any) => deleteQueryRow(panel, 0)));
    await act(async () => release[0]({ success: true, data: { rows: columns('NAME') } }));
    expect(session.rows.keys).toHaveLength(1);
    expect(session.rows.keys[0]).toMatchObject({ rowKey: key, conversion: 'failed' });
    expect(session.ready()).toBe(false);
});

test('a catalog failure stays blocked until a retry, system views, logs and mounts are excluded', () => {
    setDatabases([{ id: '9', name: 'BACKUP', kind: 'MOUNTED', accessMode: 'READ_ONLY', isDefault: false }]);
    expect(baseTable({ table: 'V$TABLES' })).toBeUndefined();
    expect(baseTable({ ...source(), type: 'log' })).toBeUndefined();
    expect(baseTable({ ...source(), table: 'BACKUP.SYS.V$X_STATION_STAT' })).toBeUndefined();
    const { result, rerender } = setup();
    const { session } = result.current;
    act(() => { session.sync({ type: 'Pie', blockList: [source()] }); session.selectBuiltIn('Line', 'edit'); });
    rerender({ status: 'failed' });
    expect(session.rows.keys[0].conversion).toBe('failed');
    expect(session.ready()).toBe(false);
    expect(getTableInfo).not.toHaveBeenCalled();
});

test('late transform checks and their toasts expire together on edits, newer requests and target changes', () => {
    const { result } = setup();
    const { session } = result.current;
    const warn = jest.fn();
    act(() => session.sync({ type: 'Line', transformBlockList: [{ id: 't', value: 'A' }], blockList: [source(), { ...source(), tag: '' }] }));
    const a = session.beginValidation(0)!;
    act(() => session.edit((panel: any) => ({ ...panel, transformBlockList: [{ ...panel.transformBlockList[0], value: 'B' }] })));
    a(false, warn);
    const b = session.beginValidation(0)!;
    const c = session.beginValidation(0)!;
    b(false, warn);
    act(() => c(true));
    expect(session.rows.panel.transformBlockList).toEqual([{ id: 't', value: 'B', valid: true }]);
    expect(getPanelEditorIssue(session.rows.panel, session.rows.keys)).toEqual({ code: 'tag-required', params: { blockId: session.rows.keys[1].rowKey } });
    const late = session.beginValidation(0)!;
    const ticket = session.ticket();
    act(() => session.edit({ type: 'Extension', extension: { installName: 'note', typeId: 'note' } }));
    late(false, warn);
    expect(session.current(ticket)).toBe(false);
    expect(warn).not.toHaveBeenCalled();
    expect(session.rows.keys).toHaveLength(0);
});

test('the editing sidecar adds zero codec changes, including an extension-owned rowKey', () => {
    const extension = { id: 'note', type: 'Extension', extension: { installName: 'notes', typeId: 'text', settings: {
        rowKey: 'keep', tableRevision: 123, conversion: 'private', custom: [{ rowKey: 'nested' }],
    } } };
    const { document } = decodeDsh({ dashboard: { panels: [
        { id: 'bar', type: 'Bar', blockList: [source(false), source(true)] }, extension,
    ] } });
    const before = encodeDsh(document);
    const panels = document.panels.map(panel => {
        const rows = reduceRows(emptyRows(), { type: 'panel', panel });
        expect(rows.keys).toHaveLength(rows.panel.blockList?.length ?? 0);
        return rows.panel;
    });
    const after = encodeDsh({ ...document, panels });
    expect(after).toBe(before);
    expect(JSON.parse(after).dashboard.panels[1]).toEqual(extension);
});

test('opening, syncing metadata and echoing unchanged options leave the document closable', () => {
    const { result } = setup();
    const { session, commands, dialog } = result.current;
    act(() => {
        session.sync({ type: 'Line', blockList: [source()] });
        const panel = session.rows.panel;
        session.edit({ ...panel, blockList: panel.blockList.map((row: any) => ({ ...row, values: row.values.map((value: any) => ({ ...value })) })) });
        commands.closeTab('d');
    });
    expect(dialog.current()).toBeUndefined();
});

test.each([false, true])('typed stat view and its copy convert to real tag columns (expanded %s)', async useCustom => {
    const { result, rerender } = setup();
    const { session } = result.current;
    const typed = { ...source(useCustom), customTable: true, userName: '' };
    jest.mocked(getTableInfo).mockResolvedValue({ data: { rows: columns('DEVICE') } } as any);
    act(() => {
        session.sync({ type: 'Gauge', blockList: [typed] });
        session.selectBuiltIn('Line', 'edit');
        session.edit((panel: any) => ({ ...panel, blockList: [...panel.blockList, { ...typed, id: 'copy' }] }));
    });
    expect(session.rows.keys.map(key => key.conversion)).toEqual(['awaiting-tables', 'awaiting-tables']);
    expect(session.ready()).toBe(false);
    rerender({ status: 'ready' });
    expect(session.rows.keys.map(key => key.conversion)).toEqual(['awaiting-columns', 'awaiting-columns']);
    await waitFor(() => expect(session.ready()).toBe(true));
    expect(getTableInfo).toHaveBeenCalledTimes(2);
    for (const block of session.rows.panel.blockList) {
        expect(block).toMatchObject({ table: 'F.SYS.X_STATION', userName: 'SYS', name: 'DEVICE', tag: 'TAG1', useCustom });
        expect(block.customTable).toBeFalsy();
        expect(block.filter[0]).toMatchObject({ column: 'DEVICE', value: 'TAG1' });
    }
    expect(typed.table).toBe('F.SYS.V$X_STATION_STAT');
});

test('variables, unrelated views, log and mounted rows never queue a stat conversion', () => {
    setDatabases([{ id: '9', name: 'BACKUP', kind: 'MOUNTED', accessMode: 'READ_ONLY', isDefault: false }]);
    const typed = { ...source(), customTable: true };
    const blockList = ['{{var}}', 'F.SYS.V${{var}}_STAT', '{{db}}.SYS.V$X_STATION_STAT', 'V$TABLES', 'BACKUP.SYS.V$X_STATION_STAT']
        .map(table => ({ ...typed, table }));
    blockList.push({ ...typed, type: 'log', customTable: false });
    const gauge = reduceRows(emptyRows(), { type: 'panel', panel: { type: 'Gauge', blockList } });
    const line = reduceRows(gauge, { type: 'panel', panel: { type: 'Line', blockList } });
    expect(line.keys.every(key => key.conversion === undefined)).toBe(true);
    expect(line.panel.blockList).toEqual(blockList);
});

test('copying a fixed typed stat row already on Line starts its own lookup without touching the source', () => {
    const typed = { ...source(), customTable: true, userName: '' };
    const loaded = reduceRows(emptyRows(), { type: 'panel', panel: { type: 'Line', blockList: [typed] } });
    const copy = reduceRows(loaded, { type: 'panel', panel: { ...loaded.panel, blockList: [typed, { ...typed, id: 'copy' }] } });
    expect(copy.keys.map(key => key.conversion)).toEqual([undefined, 'awaiting-tables']);
    expect(copy.panel.blockList[0]).toBe(typed);
});

test.each(['Gauge', 'Pie', 'Liquid fill'])('%s retains the legacy file repair for ordinary tags', type => {
    const block = { ...source(), table: 'F.SYS.X_STATION', aggregator: 'value' };
    const raw = { dashboard: { panels: [{ id: 'legacy', type, blockList: [block] }] } };
    const { document, rawDashboardJson } = decodeDsh(raw);
    expect(rawDashboardJson).toBe(JSON.stringify(raw.dashboard));
    expect(document.panels[0]).toMatchObject({ blockList: [{ aggregator: 'last value' }] });
    expect(block.aggregator).toBe('value');
});

test('a typed name inherited from a tag block does not convert a catalog LOG table', () => {
    const log = ['F', 'SYS', 18, 'F.SYS.X_STATION', 0, 0, 5];
    const { result, rerender } = setup([log]);
    const { session } = result.current;
    rerender({ status: 'ready' });
    act(() => {
        session.sync({ type: 'Gauge', blockList: [{ ...source(), customTable: true, userName: '' }] });
        session.selectBuiltIn('Line', 'edit');
    });
    expect(session.ready()).toBe(true);
    expect(session.rows.keys[0].conversion).toBeUndefined();
    expect(session.rows.panel.blockList[0].table).toBe('F.SYS.V$X_STATION_STAT');
    expect(getTableInfo).not.toHaveBeenCalled();
});

test.each(['fresh', 'awaiting-tables', 'awaiting-columns', 'failed'])('editing and retyping the final T blocks a %s row until that revision commits', async stage => {
    const { result, rerender } = setup();
    const { session } = result.current;
    const typed = { ...source(), customTable: true };
    let reply!: () => void;
    jest.mocked(getTableInfo).mockImplementation(() => new Promise(resolve => {
        reply = () => resolve({ data: { rows: columns('LATE') } } as any);
    }));
    act(() => {
        session.sync({ type: stage === 'fresh' ? 'Line' : 'Gauge', blockList: [typed] });
        if (stage !== 'fresh') session.selectBuiltIn('Line', 'edit');
    });
    if (stage === 'failed') rerender({ status: 'failed' });
    if (stage === 'awaiting-columns') {
        rerender({ status: 'ready' });
        await waitFor(() => expect(reply).toBeDefined());
    }
    const change = (value: string) => act(() => session.edit({ type: 'Line', blockList: [{ ...typed, table: value }] }));
    const original = session.rows.keys[0];
    change(typed.table.slice(0, -1));
    const deleted = session.rows.keys[0];
    expect(session.ready()).toBe(false);
    expect(deleted.tableRevision).toBeGreaterThan(original.tableRevision);
    change(typed.table);
    if (reply) await act(async () => reply());
    act(() => session.commitTable(deleted));
    const current = session.rows.keys[0];
    expect(current).toMatchObject({ rowKey: original.rowKey, conversion: 'editing' });
    expect(session.ready()).toBe(false);
    expect(session.rows.panel.blockList[0]).toEqual(typed);
    expect(getTableInfo).toHaveBeenCalledTimes(stage === 'awaiting-columns' ? 1 : 0);
    act(() => session.commitTable(current));
    expect(session.rows.keys[0].conversion).toBe(stage === 'failed' ? 'failed' : stage === 'awaiting-columns' ? 'awaiting-columns' : 'awaiting-tables');
});

test.each(['  "f" . "sys" . "v$x_station_stat"  ', 'f.sys.v$x_station_stat'])('only the lookup normalizes %s and ignores a stale LOG hint', async raw => {
    const { result, rerender } = setup();
    const { session } = result.current;
    const typed = { ...source(), type: 'log', customTable: true, table: raw };
    jest.mocked(getTableInfo).mockResolvedValue({ data: { rows: columns('DEVICE') } } as any);
    act(() => { session.sync({ type: 'Gauge', blockList: [typed] }); session.selectBuiltIn('Line', 'edit'); });
    expect(session.rows.panel.blockList[0].table).toBe(raw);
    expect(session.ready()).toBe(false);
    rerender({ status: 'ready' });
    await waitFor(() => expect(session.ready()).toBe(true));
    expect(session.rows.panel.blockList[0]).toMatchObject({ type: 'tag', table: table[3], name: 'DEVICE' });
    expect(getTableInfo).toHaveBeenCalledTimes(1);
});

test('conversion looks up the real catalog name exactly once, never a second stat alias', () => {
    const { result, rerender } = setup([['F', 'SYS', 18, 'F.SYS.TAG', 6, 0, 5]]);
    const { session } = result.current;
    const typed = { ...source(), customTable: true, table: 'F.SYS.V$V$TAG_STAT_STAT' };
    act(() => { session.sync({ type: 'Gauge', blockList: [typed] }); session.selectBuiltIn('Line', 'edit'); });
    rerender({ status: 'ready' });
    expect(session.rows.keys[0].conversion).toBe('failed');
    expect(session.rows.panel.blockList[0].table).toBe(typed.table);
    expect(getTableInfo).not.toHaveBeenCalled();
});

test('a plain name releases on commit and a selected stat view uses the same catalog step as a copy', () => {
    const { result } = setup();
    const { session } = result.current;
    act(() => session.sync({ type: 'Line', blockList: [source()] }));
    expect(session.ready()).toBe(true);
    const literal = { ...source(), customTable: true, table: '  F.SYS.X  ', userName: '' };
    act(() => session.edit({ type: 'Line', blockList: [literal] }));
    expect(session.ready()).toBe(false);
    const key = session.rows.keys[0];
    act(() => session.commitTable(key));
    expect(session.ready()).toBe(true);
    expect(session.rows.panel.blockList[0].table).toBe(literal.table);
    const selected = { ...source(), customTable: false };
    act(() => session.edit({ type: 'Line', blockList: [selected] }));
    act(() => session.edit({ type: 'Line', blockList: [selected, { ...selected, id: 'copy' }] }));
    expect(session.rows.keys.map(row => row.conversion)).toEqual(['awaiting-tables', 'awaiting-tables']);
    expect(session.rowIndex(key.rowKey, key.tableRevision)).toBe(-1);
    expect(getTableInfo).not.toHaveBeenCalled();
});

test('table selection invalidates the row until live metadata arrives, including after a Tql and extension detour', () => {
    const other = ['F', 'SYS', 57, 'F.SYS.OTHER', 6, 0, 5];
    const { result, rerender } = setup([table, other]);
    rerender({ status: 'ready' });
    const { session } = result.current;
    const active = { ...source(), table: table[3], tableInfo: columns('NAME') };
    act(() => session.sync({ id: 'p', type: 'Line', blockList: [active] }));
    expect(session.ready()).toBe(true);
    act(() => session.edit((panel: any) => ({ ...panel, blockList: [{ ...active, table: other[3] }] })));
    expect(session.isResolved(0)).toBe(false);
    const key = session.rows.keys[0].rowKey;
    act(() => {
        session.selectBuiltIn('Tql chart', 'edit');
        session.edit({ type: 'Extension', extension: { installName: 'note', typeId: 'note' } });
        session.selectBuiltIn('Line', 'edit');
    });
    expect(session.rows.keys[0].rowKey).not.toBe(key);
    expect(session.ready()).toBe(false);
    expect(JSON.stringify(session.rows.panel)).not.toMatch(/rowKey|tableRevision|"columns"/);
    expect(active.table).toBe(table[3]);
});

test('column responses distinguish empty successes from failed and malformed payloads', () => {
    const data = { rows: columns('DEVICE') };
    for (const result of [{ data }, { success: true, data }, { status: 200, data }]) {
        expect(validTableColumns(result)).toBe(data.rows);
    }
    expect(validTableColumns({ data: { rows: [] } })).toEqual([]);
    for (const result of [undefined, new Error('offline'), { success: false, data }, { status: 400, data }, { status: 500, data }, { data: { rows: {} } }]) {
        expect(validTableColumns(result)).toBeUndefined();
    }
});

test('catalog reset restarts only rows awaiting columns, preserving every other revision and source', () => {
    const stages: (Conversion | undefined)[] = [undefined, 'editing', 'awaiting-tables', 'awaiting-columns', 'failed', 'ready'];
    for (const a of stages) for (const b of stages) {
        const keys = [a, b].map((conversion, i) => Object.freeze({ rowKey: String(i), tableRevision: i, conversion, columns: null }));
        const before = { ...emptyRows(), keys };
        const next = reduceRows(before, { type: 'catalog' });
        keys.forEach((key, i) => {
            if (key.conversion === 'awaiting-columns') expect(next.keys[i]).toEqual({ ...key, conversion: 'awaiting-tables', tableRevision: i + 1 });
            else expect(next.keys[i]).toBe(key);
        });
    }
});

test('confirmation requires the live request, row, catalog and compatible axis', () => {
    const other = ['F', 'SYS', 57, 'F.SYS.OTHER', 6, 0, 5];
    const tables = [table, other];
    const { result, rerender } = setup(tables);
    rerender({ status: 'ready' });
    const { session } = result.current;
    const block = { ...source(), table: table[3], time: 'TIME', tableInfo: columns('NAME') };
    act(() => session.sync({ type: 'Line', blockList: [block, { ...block, id: 'b' }] }));
    const first = session.rows.keys[0];
    const select = () => session.edit((panel: any) => ({ ...panel, blockList: [{ ...block, table: other[3] }, panel.blockList[1]] }));
    act(select);
    const current = session.rows;
    const request = columnRequest(current.keys[0], other, current.panel.blockList[0]);
    const meta = { index: 0, tables, request };
    const apply = (rows: any[], time = 'TIME') => (panel: any) => ({ ...panel,
        blockList: [{ ...panel.blockList[0], tableInfo: rows, time }, panel.blockList[1]] });
    for (const stale of [{ ...meta, index: 1 }, { ...meta, tables: [...tables] },
        { ...meta, request: columnRequest(first, other, current.panel.blockList[0]) }]) {
        act(() => { session.sync(apply(columns('STALE')), stale); });
    }
    act(() => { session.sync(apply([]), meta); });
    expect(session.rows).toBe(current);
    act(() => { session.sync(apply([['DIST', 20, 8, 1, 16777216]], 'DIST'), meta); });
    expect(session.rows).toBe(current);
    expect(session.ready()).toBe(false);
    act(() => { session.sync(apply(columns('NEW')), meta); });
    expect(session.ready()).toBe(true);
    expect(session.rows.keys[0].columns?.tables).toBe(tables);
    expect(session.rows.keys[0].columns?.source).toBe(columnSource(['F', 'SYS', '57', other[3], 6, 0, '5']));
    expect(session.rows.panel.blockList[0].tableInfo).toEqual(columns('NEW'));
});

test.each(['Tql chart', 'Extension'])('an external %s cannot supply hidden series or column proof', type => {
    const { result } = setup();
    const { session } = result.current;
    const external = { type, id: 'p', blockList: [{ ...source(), table: 'F.SYS.X_STATION' }] };
    act(() => { session.sync(external); session.selectBuiltIn('Line', 'edit'); });
    expect(session.rows.panel.blockList).toEqual([]);
    expect(session.rows.keys).toEqual([]);
    expect(external.blockList).toHaveLength(1);
});

test('an empty success cannot replace a confirmed row even when the response matches the catalog', () => {
    const tables = [table];
    const { result, rerender } = setup(tables);
    rerender({ status: 'ready' });
    const { session } = result.current;
    const block = { ...source(), table: table[3], tableInfo: columns('NAME') };
    act(() => session.sync({ type: 'Line', blockList: [block] }));
    const before = session.rows;
    const request = columnRequest(before.keys[0], table, block);
    act(() => {
        const status = session.sync((panel: any) => ({ ...panel, blockList: [{ ...block, tableInfo: [] }] }), { index: 0, request, tables });
        expect(status).toBe('stale');
    });
    expect(session.rows).toBe(before);
    expect(session.ready()).toBe(true);
    expect(block.tableInfo).toEqual(columns('NAME'));
});

test.each([
    ['filter ID', { id: 'replacement' }], ['column', { column: 'OTHER' }], ['operator', { operator: '=' }],
    ['value', { value: 'changed' }], ['disabled', { useFilter: false }], ['SQL', { typingValue: "NAME = 'changed'" }],
] as const)('restoring a manually changed %s cannot recreate automatic tag provenance', (_, change) => {
    const original = { ...source(), table: table[3] };
    const expanded = { ...original, useCustom: true, tag: '', filter: expandedTagFilters(original) };
    const edit = (block: any) => ({ type: 'panel' as const, panel: { type: 'Line', blockList: [block] } });
    const start = reduceRows(emptyRows(), edit(original));
    const promoted = reduceRows(start, edit(expanded));
    expect(promoted.keys[0].promotedTag).toBe(true);
    const changed = reduceRows(promoted, edit({ ...expanded, filter: [{ ...expanded.filter[0], ...change }] }));
    expect(changed.keys[0].promotedTag).toBe(false);
    expect(reduceRows(changed, edit(expanded)).keys[0].promotedTag).toBe(false);
    expect(reduceRows(emptyRows(), edit(expanded)).keys[0].promotedTag).toBe(false);
    expect(expanded).not.toHaveProperty('promotedTag');
});

test.each([
    ['alias', { alias: 'changed' }, true], ['collapse', { useCustom: false }, false],
    ['whole SQL', { customFullTyping: { use: true, text: 'select 1' } }, false],
    ['table', { table: 'F.SYS.OTHER' }, false], ['owner', { userName: 'OTHER' }, false],
    ['typed table', { customTable: true }, false],
] as const)('a pending column update reads the latest key after changing the %s', (_, change, preserve) => {
    const tables = [table];
    const { result, rerender } = setup(tables);
    rerender({ status: 'ready' });
    const { session } = result.current;
    const original = { ...source(), table: table[3] };
    const expanded = { ...original, useCustom: true, tag: '', filter: expandedTagFilters(original) };
    act(() => session.sync({ type: 'Line', blockList: [original] }));
    const request = columnRequest(session.rows.keys[0], table, original);
    act(() => {
        session.edit({ type: 'Line', blockList: [expanded] });
        session.edit({ type: 'Line', blockList: [{ ...expanded, ...change }] });
    });
    const latest = session.rows.keys[0];
    expect(latest.promotedTag).toBe(preserve);
    const update = jest.fn((panel: any) => panel);
    act(() => { session.sync(update, { index: 0, request, tables }); });
    if (latest.tableRevision) expect(update).not.toHaveBeenCalled();
    else expect(update).toHaveBeenCalledWith(session.rows.panel, latest);
});

test.each(['Tql chart', 'Extension', 'Tql and Extension'])('a promoted row survives a %s detour without persisting its key', mode => {
    const { result } = setup();
    const { session } = result.current;
    const original = { ...source(), table: table[3] };
    act(() => {
        session.sync({ type: 'Pie', blockList: [original] });
        session.selectBuiltIn('Geomap', 'edit');
    });
    const [key] = session.rows.keys;
    expect(key.promotedTag).toBe(true);
    act(() => {
        if (mode !== 'Extension') session.selectBuiltIn('Tql chart', 'edit');
        if (mode !== 'Tql chart') session.edit({ id: 'p', type: 'Extension', extension: { installName: 'x', typeId: 't' } });
        session.selectBuiltIn('Geomap', 'edit');
    });
    expect(session.rows.keys[0].promotedTag).toBe(true);
    if (mode !== 'Extension') expect(session.rowIndex(key.rowKey)).toBe(-1);
    expect(JSON.stringify(session.rows.panel)).not.toContain('promotedTag');
});

test.each(['unchanged', 'swap', 'cloned swap', 'duplicate IDs'])('only the confirmed row stays ready through a %s and a Tql detour', mode => {
    const other = ['F', 'SYS', 77, 'F.SYS.OTHER', 6, 0, 5];
    const tables = [table, other];
    const { result, rerender } = setup(tables);
    rerender({ status: 'ready' });
    const { session } = result.current;
    const a = { ...source(), id: 'a', table: table[3], time: 'TIME', value: 'VALUE', tableInfo: columns('NAME') };
    const b = { ...a, id: 'b', table: other[3] };
    act(() => session.sync({ id: 'p', type: 'Line', blockList: [a, b] }));
    function confirm(index: number) {
        const request = columnRequest(session.rows.keys[index], table, session.rows.panel.blockList[index]);
        act(() => {
            expect(session.sync((panel: any) => ({ ...panel, blockList: panel.blockList.map((block: any, i: number) =>
                i === index ? { ...block, tableInfo: columns('NAME') } : block) }), { index, tables, request })).toBe('applied');
        });
    }
    confirm(0);
    const [first] = session.rows.panel.blockList;
    const second = { ...a, id: mode === 'duplicate IDs' ? 'a' : 'picked', tableInfo: undefined, value: '' };
    act(() => session.edit({ ...session.rows.panel, blockList: [first, second] }));
    expect([session.isResolved(0), session.isResolved(1)]).toEqual([true, false]);
    const keys = session.rows.keys.map(key => key.rowKey);
    const swap = mode !== 'unchanged';
    if (swap) act(() => session.edit({ ...session.rows.panel, blockList: mode === 'cloned swap' ? structuredClone([second, first]) : [second, first] }));
    expect(session.rows.keys.map(key => key.rowKey)).toEqual(swap ? keys.reverse() : keys);
    expect(session.isResolved(swap ? 0 : 1)).toBe(false);
    act(() => {
        session.selectBuiltIn('Pie', 'edit');
        session.selectBuiltIn('Tql chart', 'edit');
        session.edit({ type: 'Extension', id: 'p', extension: { installName: 'x', typeId: 't' } });
        for (const type of ['Tql chart', 'Pie', 'Line']) session.selectBuiltIn(type, 'edit');
    });
    confirm(swap ? 1 : 0);
    expect(session.ready()).toBe(false);
    confirm(swap ? 0 : 1);
    expect(session.ready()).toBe(true);
});

test.each(['same ID', 'missing ID', 'changed ID'])('a single edit with %s keeps its key without borrowing another slot', mode => {
    const first = { ...source(), table: table[3], id: mode === 'missing ID' ? undefined : 'a' };
    const second = { ...first, id: 'b' };
    const start = reduceRows(emptyRows(), { type: 'panel', panel: { type: 'Line', blockList: [first, second] } });
    const changed = { ...first, id: mode === 'changed ID' ? 'new' : first.id, alias: 'new' };
    const next = reduceRows(start, { type: 'panel', panel: { type: 'Line', blockList: [changed, second] } });
    expect(next.keys.map(key => key.rowKey)).toEqual(start.keys.map(key => key.rowKey));
    expect(next.keys.map(key => key.tableRevision)).toEqual([Number(mode === 'changed ID'), 0]);
});

test('an unmatched row before a moved reference cannot take that reference’s key', () => {
    const first = { ...source(), table: table[3], id: 'a' };
    const second = { ...first, id: 'b' };
    const start = reduceRows(emptyRows(), { type: 'panel', panel: { type: 'Line', blockList: [first, second] } });
    const next = reduceRows(start, { type: 'panel', panel: { type: 'Line', blockList: [{ ...first, alias: 'copy' }, first] } });
    expect(next.keys[1].rowKey).toBe(start.keys[0].rowKey);
    expect(next.keys[0].columns).toBeNull();
    expect(start.keys.map(key => key.rowKey)).not.toContain(next.keys[0].rowKey);
});

test.each(['duplicate', 'missing', 'shared reference', 'replacement'])('ambiguous %s rows cannot reuse a catalog approval', mode => {
    const { result, rerender } = setup();
    rerender({ status: 'ready' });
    const { session } = result.current;
    const row = { ...source(), id: mode === 'missing' ? undefined : 'a', table: table[3], tableInfo: columns('NAME') };
    const other = mode === 'shared reference' ? row : { ...row, alias: 'other' };
    act(() => session.sync({ type: 'Line', blockList: [row, other] }));
    const keys = session.rows.keys;
    const blocks = mode === 'replacement' ? [{ ...row, id: 'x' }, { ...other, id: 'y' }] : [{ ...other }, { ...row }];
    act(() => session.edit({ ...session.rows.panel, blockList: mode === 'shared reference' ? [row, row, row] : blocks }));
    expect(session.ready()).toBe(false);
    for (const key of session.rows.keys) expect(key.columns).toBeNull();
    for (const key of keys) expect(session.rowIndex(key.rowKey)).toBe(-1);
});

test.each(['single missing', 'single missing via Tql', 'duplicate split', 'duplicate split via Tql', 'missing pair',
    'duplicate', 'duplicate via Tql', 'missing split', 'expanded via Tql', 'expanded via Line'])(
    'the generated tag survives without transferring column approval for %s', mode => {
        const other = ['F', 'SYS', 19, 'F.SYS.OTHER', 6, 0, 5];
        const { result, rerender } = setup([table, other]);
        rerender({ status: 'ready' });
        const { session } = result.current;
        const blocks = (mode.startsWith('single') ? [0] : [0, 1]).map(i => ({
            ...source(), id: mode.includes('missing') ? undefined : 'dup', tag: 'T' + i,
            table: i && mode.includes('split') ? other[3] : table[3], tableInfo: columns('NAME'),
        }));
        act(() => session.sync({ type: 'Pie', blockList: blocks }));
        expect(session.ready()).toBe(true);
        const old = session.rows.keys;
        act(() => {
            if (mode.startsWith('expanded')) session.selectBuiltIn('Geomap', 'edit');
            if (mode.endsWith('Tql')) session.selectBuiltIn('Tql chart', 'edit');
            if (mode.endsWith('Line')) session.selectBuiltIn('Line', 'edit');
            session.selectBuiltIn('Geomap', 'edit');
        });
        expect(session.rows.keys.map(key => key.promotedTag)).toEqual(blocks.map(() => true));
        expect(session.ready()).toBe(false);
        expect(session.rows.keys.map(key => key.columns)).toEqual(blocks.map(() => null));
        for (const key of old) expect(session.rowIndex(key.rowKey)).toBe(-1);
        expect(session.rows.panel.blockList.map((row: any) => row.filter[0].value)).toEqual(blocks.map(row => row.tag));
        expect(JSON.stringify(session.rows.panel)).not.toMatch(/rowKey|tableRevision|promotedTag/);
    }
);

test('ambiguous series after Tql require confirmation and never inherit an older request', () => {
    const { result, rerender } = setup();
    rerender({ status: 'ready' });
    const { session } = result.current;
    const block = { ...source(), table: table[3], tableInfo: columns('NAME') };
    act(() => session.sync({ type: 'Line', blockList: [block, { ...block }] }));
    const old = session.rows.keys;
    act(() => { session.selectBuiltIn('Tql chart', 'edit'); session.selectBuiltIn('Line', 'edit'); });
    expect(session.ready()).toBe(false);
    expect(session.rows.keys.map(key => key.columns)).toEqual([null, null]);
    for (const key of old) expect(session.rowIndex(key.rowKey)).toBe(-1);
});
