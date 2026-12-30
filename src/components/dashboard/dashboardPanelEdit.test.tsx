import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import Dashboard from './index';
import useMoveTab from '@/hooks/useMoveTab';
import { REGISTRY_COMPLETION } from '@/extensions/registry';
import { requestRegistry } from '@/extensions/registryQuery';
import { loadExtensionModule } from '@/extensions/moduleLoader';
import type { ExtensionPanelProps } from '@/extensions/types';
import { useBoardActive, useBoardRefresh, useBoardTime, usePanel, usePanelSync } from '@machbase/neo-web';

jest.mock('@/extensions/moduleLoader', () => ({ loadExtensionModule: jest.fn() }));
import { useTabBoards, useTabRuntimeCommands, useSelectedTabId } from '@/features/tabs/runtime';
import { CheckDataCompatibility } from '@/utils/CheckDataCompatibility';
import { buildFullTypingQuery } from '@/utils/fullTypingDateBin';
import request from '@/api/core';
jest.mock('@/api/core', () => jest.fn());
import { fetchBlockTimeMinMax, getRollupTableList, getTqlChart, getTqlScripts } from '@/api/repository/machiot';
import { sqlOriginDataDownloader } from '@/utils/sqlOriginDataDownloader';
import { getTableInfo, getTableList, postFileList } from '@/api/repository/api';
import { showFormulaError } from './createPanel/formulaError';
jest.mock('./createPanel/formulaError', () => ({ showFormulaError: jest.fn() }));
import toast from 'react-hot-toast';
import type { RenderAttempt } from './panelTypes/chartPipeline/attempt';

jest.mock('@/components/worksheet/Markdown', () => ({ Markdown: () => null }));
// Mirror the generated script's start and first paint. A config without a script
// cannot be used as proof of a completed draw or move the export range.
jest.mock('@/assets/ts/ScriptRegister', () => ({
    ...jest.requireActual('@/assets/ts/ScriptRegister'),
    appendScriptAlways: async (url: string) => {
        const element = globalThis.document.getElementById(url.slice('/assets/'.length, -3))!;
        const attempt: RenderAttempt = Reflect.get(element, 'chartAttempt');
        if (!attempt.run(Number(element.dataset.chartRequest))) throw new Error('stale chart');
        element.dataset.chartSeriesResult = 'painted';
        attempt.record(['painted']);
        element.dispatchEvent(new globalThis.Event('chart-series-result'));
    },
}));
jest.mock('@/plugin/echartsRuntime', () => ({ ...jest.requireActual('@/plugin/echartsRuntime'), getEcharts: () => undefined, loadEcharts: async () => undefined }));
jest.mock('@/utils/sqlOriginDataDownloader', () => ({ ...jest.requireActual('@/utils/sqlOriginDataDownloader'), sqlOriginDataDownloader: jest.fn() }));
jest.mock('@/api/repository/machiot', () => ({
    fetchRollupVersion: async () => 'RECENT', getRollupTableList: jest.fn(async () => ({ tables: [], version: 'RECENT', db: 'MACHBASEDB' })),
    fetchBlockTimeMinMax: jest.fn(async (block: any) => [[0, (block.tag === 'first' ? 10 : 14) * 3600e9]]),
    getTqlChart: jest.fn(async (query: string) => ({ status: 200, data: {
        chartID: query.match(/chartID\('([^']+)'/)?.[1], style: { width: '300px', height: '130px' },
        jsCodeAssets: ['/assets/' + query.match(/chartID\('([^']+)'/)?.[1] + '.js'],
    } })),
    getTqlScripts: jest.fn(async () => ({ status: 200, headers: { 'content-type': 'text/plain' }, data: 'data' })),
}));
jest.mock('@/api/repository/fileTree', () => ({ ...jest.requireActual('@/api/repository/fileTree'),
    getFiles: jest.fn(async () => ({ data: { isDir: true, children: [] } })) }));
jest.mock('@/api/repository/api', () => ({
    postFileList: jest.fn(async () => ({ success: true })),
    getTableList: jest.fn(async () => ({ success: false })),
    getTableInfo: jest.fn(async () => ({ data: { rows: [['NAME', 5, 0, 1, 0], ['TIME', 6, 0, 2, 16777216], ['VALUE', 20, 0, 3, 0]] } })),
    getFileList: jest.fn(async () => ({ data: { children: [] } })),
}));
jest.mock('@/hooks/useShareAvailability', () => ({ useShareAvailability: () => false }));
jest.mock('@/extensions/registryQuery', () => ({ requestRegistry: jest.fn(async () => ({})) }));
jest.mock('@/hooks/useBoardFileSave', () => ({ useBoardFileSave: () => jest.fn() }));

// A failed edit may leave a one-shot slow response unused. Do not let it
// block the initial board read of the next test.
const defaultBounds = jest.mocked(fetchBlockTimeMinMax).getMockImplementation()!;
const originalFetch = global.fetch;
beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => '' });
});
afterEach(() => {
    global.fetch = originalFetch;
    jest.mocked(fetchBlockTimeMinMax).mockReset().mockImplementation(defaultBounds);
    jest.mocked(sqlOriginDataDownloader).mockClear();
    jest.mocked(postFileList).mockClear();
    jest.mocked(request).mockReset();
});

function dashboard() {
    const panel = (id: string) => ({ id, type: 'Tql chart', title: id, tqlInfo: { path: id + '.tql', params: [] } });
    const board = CheckDataCompatibility(JSON.stringify({ id: 'board', path: '/', type: 'dsh', name: 'board.dsh', dashboard: {
        title: 'Board', panels: [panel('chart'), panel('sibling')], syncGroups: [{ id: 'A', name: 'A', panelIds: ['chart', 'broken'] }],
    } }), 'dsh');
    board.dashboard.panels.push({ id: 'broken', title: 'Broken', type: 'Unknown' });
    function Board() {
        const current = useTabBoards()[0];
        return <><output data-testid="board-state">{JSON.stringify(current.dashboard)}</output>
            <Dashboard pInfo={current} pWidth={900} pDragStat={false} pSetIsSaveModal={() => {}} /></>;
    }
    render(<TabsTestRoot initialBoards={[board] as any}><Board /></TabsTestRoot>);
    return () => JSON.parse(screen.getByTestId('board-state').textContent!);
}

test('an edit save re-queries only the changed chart with its new settings, retaining ID and group', async () => {
    const data = dashboard();
    const panel = await screen.findByTestId('panel-chart');
    await waitFor(() => expect(getTqlScripts).toHaveBeenCalledWith('sibling.tql?', expect.any(AbortSignal)));
    const count = (path: string) => jest.mocked(getTqlScripts).mock.calls.filter(([request]) => request === path).length;
    const siblings = count('sibling.tql?');
    fireEvent.click(within(panel).getByTestId('menu-trigger'));
    fireEvent.click(await screen.findByTestId('setting'));
    const editor = await screen.findByTestId('dashboard-panel-editor');
    fireEvent.change(await within(editor).findByTestId('tql-path'), { target: { value: 'edited.tql' } });
    expect(count('edited.tql?')).toBe(0);
    fireEvent.click(within(editor).getByTestId('save'));
    await waitFor(() => expect(count('edited.tql?')).toBe(1));
    expect(count('sibling.tql?')).toBe(siblings);
    expect(data().panels[0]).toMatchObject({ id: 'chart', tqlInfo: { path: 'edited.tql' } });
    expect(data().syncGroups[0].panelIds).toContain('chart');
    toast.remove();
});

function mockChartTables() {
    jest.mocked(getTableList).mockResolvedValueOnce({ success: true, data: {
        columns: ['DB_NAME', 'USER_NAME', 'TABLE_ID', 'TABLE_NAME', 'TYPE', 'FLAG', 'DB_ID'],
        rows: [['MACHBASEDB', 'SYS', 1, 'T', 6, 0, -1], ['MACHBASEDB', 'SYS', 2, 'ORDERS', 8, 0, -1]],
    } } as any);
}

async function openFirstChartSettings(customTime = false, refresh = 'Off', firstBlock = {}) {
    mockChartTables();
    const read = renderTimeBoard(timePanels(customTime, refresh, firstBlock));
    await act(async () => {});
    const second = read().panels[1];
    fireEvent.click(within(await screen.findByTestId('panel-first')).getByTestId('menu-trigger'));
    return { read, second, settings: await screen.findByTestId('setting') };
}

function timePanels(customTime = false, refresh = 'Off', firstBlock = {}) {
    return ['first', 'second'].map(id => ({ id, type: 'Line', title: id,
        ...(id === 'first' && refresh !== 'Off' && { timeRange: { refresh } }),
        ...(customTime && id === 'first' && { useCustomTime: true, timeRange: { start: 3600000, end: 7200000, refresh: 'Off' } }),
        blockList: [{ id, type: 'tag', table: 'MACHBASEDB.SYS.T', userName: 'SYS', tag: id, name: 'NAME', time: 'TIME', timeType: 6, value: 'VALUE',
            tableInfo: [['NAME', 5, 0, 1, 0], ['TIME', 6, 0, 2, 16777216], ['VALUE', 20, 0, 3, 0]], ...(id === 'first' && firstBlock) }] }));
}

function renderTimeBoard(panels: object[], refresh = 'Off', variables: object[] = [], distanceRange?: { start: string; end: string },
    time: { start: number | string; end: number | string } = { start: 'last-1h', end: 'last' }) {
    const board = CheckDataCompatibility(JSON.stringify({ id: 'times', type: 'dsh', name: 'times.dsh', path: '/',
        dashboard: { panels, variables, distanceRange, syncGroups: [{ id: 'G', name: 'G', panelIds: ['first'] }], timeRange: { ...time, refresh } } }), 'dsh');
    function Board() {
        const current = useTabBoards()[0];
        const active = useSelectedTabId();
        const { selectTabAt } = useTabRuntimeCommands();
        useMoveTab(index => selectTabAt(index - 1));
        return <><output data-testid="board-state">{JSON.stringify(current.dashboard)}</output>
            <output data-testid="selected-tab">{active}</output>
            <div hidden={active !== current.id}>
                <Dashboard pInfo={current} pWidth={900} pDragStat={false} pSetIsSaveModal={() => {}} />
            </div></>;
    }
    render(<TabsTestRoot initialBoards={[board, { ...board, id: 'other', name: 'other.dsh' }]}><Board /></TabsTestRoot>);
    return () => JSON.parse(screen.getByTestId('board-state').textContent!);
}

test.each(['empty', 'existing', 'delayed last'])('a new panel waits for a valid Apply and queries once (%s)', async mode => {
    const time = mode === 'delayed last' ? { start: 'last-1h', end: 'last' } : { start: 'now-1h', end: 'now' };
    const read = renderTimeBoard(mode === 'existing' ? [timePanels()[0]] : [], 'Off', [], undefined, time);
    await act(async () => {});
    const before = read();
    const charts = jest.mocked(getTqlChart).mockClear();
    const rollups = jest.mocked(getRollupTableList).mockClear();
    mockChartTables();
    await act(async () => { fireEvent.click(screen.getByTestId('new-panel')); });
    const editor = within(screen.getByTestId('dashboard-panel-editor'));
    const apply = () => act(async () => { fireEvent.click(editor.getByTestId('apply')); });
    const expectDraft = () => {
        expect(charts).not.toHaveBeenCalled();
        expect(rollups).not.toHaveBeenCalled();
        expect(editor.getByTestId('chart-message')).toHaveTextContent('Please set up a Query.');
    };
    expectDraft();
    await apply();
    expectDraft();
    await act(async () => { fireEvent.change(editor.getByTestId('tag'), { target: { value: 'SENSOR_A' } }); });
    expectDraft();
    let finish!: () => void;
    if (mode === 'delayed last') {
        jest.mocked(fetchBlockTimeMinMax).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve([[0, 10 * 3600e9]]); }));
    }
    await apply();
    if (mode === 'delayed last') {
        expectDraft();
        await act(async () => { finish(); });
    }
    expect(charts).toHaveBeenCalledTimes(1);
    if (mode === 'delayed last') expect(charts.mock.calls[0][0]).toContain(`TIME BETWEEN ${9 * 3600e9} AND ${10 * 3600e9}`);
    expect(charts.mock.calls[0][0]).toContain("NAME in ('SENSOR_A')");
    expect(charts.mock.calls[0][0]).toContain('sum(VALUE)');
    if (mode !== 'existing') expect(rollups).toHaveBeenCalledTimes(1);
    expect(read()).toEqual(before);
    await act(async () => { fireEvent.click(editor.getByTestId('discard')); });
    expect(read()).toEqual(before);
    toast.remove();
});

test.each(['HTTP 500', 'exception', 'pending'])('repeated Apply on the same custom time retries after %s', async mode => {
    const panel = { id: 'text', type: 'Tql chart', title: 'text', useCustomTime: true,
        timeRange: { start: 3600000, end: 7200000, refresh: 'Off' }, tqlInfo: { path: 'text.tql', params: [] } };
    const read = renderTimeBoard([panel]);
    await act(async () => {});
    const before = read();
    mockChartTables();
    fireEvent.click(within(screen.getByTestId('panel-text')).getByTestId('menu-trigger'));
    await act(async () => { fireEvent.click(screen.getByTestId('setting')); });
    const editor = within(screen.getByTestId('dashboard-panel-editor'));
    expect(editor.getByTestId('tql-sink')).toHaveTextContent('data');
    const apply = () => act(async () => { fireEvent.click(editor.getByTestId('apply')); });
    const scripts = jest.mocked(getTqlScripts).mockClear();
    const original = scripts.getMockImplementation()!;
    const offline = { status: 500, headers: {}, data: { success: false, reason: 'offline' } };
    let finish!: () => void;
    try {
        if (mode === 'pending') scripts.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(offline as any); }));
        else if (mode === 'exception') scripts.mockRejectedValueOnce(new Error('offline'));
        else scripts.mockResolvedValueOnce(offline as any).mockResolvedValueOnce(offline as any);
        scripts.mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'text/plain' }, data: 'updated' } as any);
        await apply();
        expect(scripts).toHaveBeenCalledTimes(1);
        if (mode === 'pending') expect(editor.getByTestId('chart-loading')).toBeInTheDocument();
        else expect(editor.getByTestId('chart-error')).toHaveTextContent('offline');
        if (mode === 'HTTP 500') {
            await apply();
            expect(scripts).toHaveBeenCalledTimes(2);
            expect(editor.getByTestId('chart-error')).toHaveTextContent('offline');
        }
        await apply();
        expect(scripts).toHaveBeenCalledTimes(mode === 'HTTP 500' ? 3 : 2);
        expect(editor.getByTestId('tql-sink')).toHaveTextContent('updated');
        if (mode === 'pending') {
            await act(async () => { finish(); });
            expect(editor.getByTestId('tql-sink')).toHaveTextContent('updated');
            expect(editor.queryByTestId('chart-error')).toBeNull();
        }
        expect(read()).toEqual(before);
    } finally {
        scripts.mockReset().mockImplementation(original);
    }
});

test.each([
    { initial: 'OD', axis: 'RECORDED', label: 'Time', chip: 'TIME' },
    { initial: 'RECORDED', axis: 'OD', label: 'Distance', chip: 'DIST' },
])('the editor header, modal and range tab follow {{axis}} from $initial to $axis', async ({ initial, axis, label, chip }) => {
    mockChartTables();
    const tableInfo = [['NAME', 5, 0, 1, 0], ['OD', 20, 0, 2, 16777216], ['VALUE', 20, 0, 3, 0], ['RECORDED', 6, 0, 4, 0]];
    jest.mocked(getTableInfo).mockResolvedValueOnce({ success: true, data: { rows: tableInfo } } as any);
    const extent = jest.mocked(fetchBlockTimeMinMax).mockImplementation(async block =>
        block.time === 'OD' ? [[7, 92]] : [[1700000000000e6, 1700000060000e6]]);
    const use = { id: 'choice', type: 'CSV', value: axis };
    const vars = [{ id: 'axis', type: 'SELECT', label: 'Axis', key: '{{axis}}', use, valueList: [use] }];
    const panels = timePanels(false, 'Off', { tableInfo, time: initial, timeType: initial === 'OD' ? 20 : 6, timeBaseTime: initial === 'OD' });
    const read = renderTimeBoard(panels, 'Off', vars, { start: 'last-10', end: 'last' }, { start: 'now-1h', end: 'now' });
    fireEvent.click(within(await screen.findByTestId('panel-first')).getByTestId('menu-trigger'));
    const button = await screen.findByTestId('setting');
    await act(async () => { fireEvent.click(button); });
    const editor = within(await screen.findByTestId('dashboard-panel-editor'));
    const field = await editor.findByTestId('time-field');
    expect(field).toHaveValue(initial);
    fireEvent.change(field, { target: { value: '{{axis}}' } });
    expect(editor.getByTestId('tab-range')).toHaveTextContent(label);
    expect(editor.getByTestId('range-chips')).toHaveTextContent(chip);
    const before = read();
    extent.mockClear();
    await act(async () => { fireEvent.click(editor.getByTestId(label.toLowerCase() + '-edit')); });
    if (axis === 'RECORDED') {
        expect(screen.queryByTestId('distance-range-slider')).toBeNull();
        expect(extent).not.toHaveBeenCalled();
        fireEvent.change(screen.getByTestId('from-input'), { target: { value: '1700000000000ms' } });
        fireEvent.change(screen.getByTestId('to-input'), { target: { value: '1700000060000ms' } });
        await act(async () => { fireEvent.click(screen.getByTestId('apply-button')); });
        expect(read().timeRange).toMatchObject({ start: 1700000000000, end: 1700000060000 });
    } else {
        expect(extent).toHaveBeenCalledWith(expect.objectContaining({ time: 'OD' }), undefined);
        expect(screen.getByTestId('distance-readout-value')).toHaveTextContent('82–92');
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    }
    expect(read().distanceRange).toEqual(before.distanceRange);
    expect(read().panels).toEqual(before.panels);
});

test.each([31000, 34000])('a %i ms data-relative time selection reaches the text panel exactly once, whichever response arrives first', async delay => {
    jest.useFakeTimers();
    try {
        const read = renderTimeBoard([
            timePanels()[0],
            { id: 'text', type: 'Tql chart', tqlInfo: { path: 'text.tql', params: [{ name: '$from_ms', value: 'from' }, { name: '$to_ms', value: 'to' }] } },
        ], '5 seconds');
        await act(async () => {});
        const scripts = jest.mocked(getTqlScripts);
        await screen.findByTestId('panel-text');
        await act(async () => { await jest.advanceTimersByTimeAsync(2000); });
        expect(scripts).toHaveBeenLastCalledWith('text.tql?from=32400000&to=36000000', expect.any(AbortSignal));
        const before = read();
        scripts.mockClear();
        fireEvent.click(screen.getByTestId('time-edit'));
        fireEvent.change(screen.getByTestId('from-input'), { target: { value: 'last-90m' } });
        fireEvent.change(screen.getByTestId('to-input'), { target: { value: 'last-30m' } });
        const extent = jest.mocked(fetchBlockTimeMinMax).mockClear();
        extent.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve([[0, 10 * 3600e9]]), delay)));
        fireEvent.click(screen.getByTestId('apply-button'));
        // The first eligible timer fires 33 seconds after clicking.
        await act(async () => { await jest.advanceTimersByTimeAsync(31000); });
        expect(extent).toHaveBeenCalledTimes(1);
        expect(scripts).toHaveBeenCalledTimes(delay === 31000 ? 1 : 0);
        await act(async () => { await jest.advanceTimersByTimeAsync(2000); });
        expect(scripts).toHaveBeenCalledWith('text.tql?from=30600000&to=34200000', expect.any(AbortSignal));
        await act(async () => { await jest.advanceTimersByTimeAsync(6000); });
        expect(scripts).toHaveBeenCalledTimes(1);
        expect(read()).toEqual({ ...before, timeRange: { start: 'last-90m', end: 'last-30m', refresh: '5 seconds' } });
    } finally { jest.useRealTimers(); }
});

test('a fixed time shift reaches the text panel immediately, without reading an extent on shift or subsequent ticks', async () => {
    jest.useFakeTimers();
    try {
        const read = renderTimeBoard([timePanels()[0], { id: 'text', type: 'Tql chart',
            tqlInfo: { path: 'text.tql', params: [{ name: '$from_ms', value: 'from' }, { name: '$to_ms', value: 'to' }] } }], '5 seconds');
        await act(async () => {});
        const before = read();
        const scripts = jest.mocked(getTqlScripts).mockClear();
        const extent = jest.mocked(fetchBlockTimeMinMax).mockClear();
        await act(async () => { fireEvent.click(screen.getByTestId('shift-backward')); });
        expect(scripts).toHaveBeenCalledWith('text.tql?from=30600000&to=34200000', expect.any(AbortSignal));
        await act(async () => { await jest.advanceTimersByTimeAsync(39000); });
        expect(scripts).toHaveBeenCalledTimes(1);
        expect(extent).not.toHaveBeenCalled();
        expect(read()).toEqual({ ...before, timeRange: { start: 30600000, end: 34200000, refresh: '5 seconds' } });
    } finally { jest.useRealTimers(); }
});

test('an expanded LOG without a NAME filter uses its last data hour for the board', async () => {
    jest.mocked(getTqlChart).mockClear();
    jest.mocked(fetchBlockTimeMinMax).mockResolvedValueOnce([[0, 10 * 3600e9]]);
    const read = renderTimeBoard(timePanels(false, 'Off', {
        type: 'log', tag: '', useCustom: true, filter: [], duration: { from: '', to: '' }, time: '_ARRIVAL_TIME',
        values: [{ id: 'value', value: 'VALUE', aggregator: 'avg' }],
        tableInfo: [['NAME', 5, 0, 1, 0], ['_ARRIVAL_TIME', 6, 0, 2, 16777216], ['VALUE', 20, 0, 3, 0]],
    }));
    await screen.findByTestId('panel-first');
    const before = read();
    expect(fetchBlockTimeMinMax).toHaveBeenCalledWith(expect.objectContaining({ type: 'log', useCustom: true }), undefined, 'board');
    const log = jest.mocked(getTqlChart).mock.calls.find(([query]) => query.includes('_ARRIVAL_TIME'));
    expect(log?.[0]).toContain('DURATION FROM FROM_TIMESTAMP(32400000000000) TO FROM_TIMESTAMP(36000000000000)');
    const sibling = jest.mocked(getTqlChart).mock.calls.find(([query]) => query.includes("NAME in ('second')"));
    expect(sibling?.[0]).toContain('TIME BETWEEN 32400000000000 AND 36000000000000');
    await act(async () => { fireEvent.click(screen.getByTestId('shift-forward')); });
    expect(read()).toEqual({ ...before, timeRange: { start: 9.5 * 3600e3, end: 10.5 * 3600e3, refresh: 'Off' } });
});

test.each([false, true])('hidden SQL does not send a pending check or show a late error (sent %s)', async sent => {
    jest.useFakeTimers();
    const chart = jest.mocked(getTqlChart);
    const previous = chart.getMockImplementation()!;
    try {
        const { settings } = await openFirstChartSettings();
        await act(async () => { fireEvent.click(settings); });
        fireEvent.click(await screen.findByTestId('full-typing-toggle'));
        const sql = await screen.findByTestId('full-typing-sql');
        let finish!: () => void;
        chart.mockClear().mockImplementation((query, ...args) => query.includes('unfinished')
            ? new Promise(resolve => { finish = () => resolve({ status: 500, data: { reason: 'invalid', success: false } } as any); })
            : previous(query, ...args));
        jest.mocked(showFormulaError).mockClear();
        fireEvent.change(sql, { target: { value: 'select unfinished from' } });
        if (sent) await act(async () => { await jest.advanceTimersByTimeAsync(1200); });
        fireEvent.click(within(screen.getByTestId('dashboard-panel-editor')).getByTestId(sent ? 'tab-transform' : 'tab-range'));
        expect(screen.queryByTestId('full-typing-sql')).toBeNull();
        await act(async () => { await jest.advanceTimersByTimeAsync(1200); if (sent) finish(); });
        expect(chart.mock.calls.filter(([q]) => q.includes('unfinished'))).toHaveLength(sent ? 1 : 0);
        expect(showFormulaError).not.toHaveBeenCalled();
    } finally {
        chart.mockImplementation(previous);
        jest.useRealTimers();
    }
});

test.each(['tab-range', 'tab-transform'])('a new table keeps its columns when the lookup finishes on %s', async tab => {
    const { settings, read, second } = await openFirstChartSettings();
    await act(async () => { fireEvent.click(settings); });
    const editor = within(await screen.findByTestId('dashboard-panel-editor'));
    const table = await editor.findByTestId('table');
    let finish!: (data: any) => void;
    jest.mocked(getTableInfo).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    fireEvent.keyDown(table, { key: 'ArrowDown' });
    fireEvent.click(await screen.findByText('ORDERS'));
    await waitFor(() => expect(finish).toBeDefined());
    fireEvent.click(editor.getByTestId(tab));
    await act(async () => finish({ success: true, data: { rows: [['TS', 6, 0, 2, 0], ['PRICE', 20, 0, 3, 0]] } }));
    await act(async () => { fireEvent.click(editor.getByTestId('save')); });
    expect(read().panels[0].blockList[0]).toMatchObject({ table: expect.stringContaining('ORDERS'), time: 'TS', value: 'PRICE' });
    expect(read().panels[1]).toEqual(second);
});

test('the editor opens with board time and the series and time tabs stay available during a slow preview', async () => {
    const { settings } = await openFirstChartSettings();
    const lookup = jest.mocked(fetchBlockTimeMinMax);
    lookup.mockClear();
    let finish!: (rows: number[][]) => void;
    lookup.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    try {
        await act(async () => { fireEvent.click(settings); });
        const editor = within(await screen.findByTestId('dashboard-panel-editor'));
        expect(editor.queryByTestId('tab-range')).toBeInTheDocument();
        expect(lookup).not.toHaveBeenCalled();
        fireEvent.click(editor.getByTestId('apply'));
        expect(finish).toBeDefined();
        expect(editor.queryByTestId('tab-range')).toBeInTheDocument();
        expect(editor.queryByTestId('full-typing-toggle')).toBeInTheDocument();
    } finally {
        await act(async () => { finish?.([[0, 10 * 3600e9]]); });
    }
});

async function exportPanel(id = 'first') {
    const menu = () => fireEvent.click(within(screen.getByTestId(`panel-${id}`)).getByTestId('menu-trigger'));
    menu();
    const button = await screen.findByTestId('download-data');
    await act(async () => { fireEvent.click(button); });
    const csv = new URL(jest.mocked(sqlOriginDataDownloader).mock.calls[0][0]).searchParams.get('$');
    menu();
    await act(async () => { fireEvent.click(await screen.findByTestId('save-to-tql')); });
    const modal = within(await screen.findByTestId('dashboard-save-tql-modal'));
    fireEvent.change(modal.getByTestId('file-name'), { target: { value: 'updated.tql' } });
    await act(async () => { fireEvent.click(modal.getByTestId('ok')); });
    expect(postFileList).toHaveBeenCalledTimes(1);
    return [csv, jest.mocked(postFileList).mock.calls[0][0]];
}

test.each([1, 2])('both exports use the selected bounds immediately after %i shifts with a slow extent', async count => {
    const hour = 3600000;
    const read = renderTimeBoard(timePanels(), 'Off', [], undefined, { start: hour, end: 2 * hour });
    await screen.findByTestId('panel-second');
    const before = read();
    const pending: ((rows: number[][]) => void)[] = [];
    jest.mocked(fetchBlockTimeMinMax).mockImplementation(() => new Promise(resolve => pending.push(resolve)));
    try {
        for (let i = 0; i < count; i++) fireEvent.click(screen.getByTestId('shift-forward'));
        const start = (1 + count / 2) * hour;
        const end = start + hour;
        expect(read()).toEqual({ ...before, timeRange: { start, end, refresh: 'Off' } });
        for (const query of await exportPanel('second')) expect(query).toContain(`TIME BETWEEN ${start * 1e6} AND ${end * 1e6}`);
        await act(async () => { pending.splice(0).reverse().forEach(resolve => resolve([[0, 14 * 3600e9]])); });
        expect(read().timeRange).toMatchObject({ start, end });
    } finally {
        await act(async () => { pending.forEach(resolve => resolve([[0, 14 * 3600e9]])); });
    }
});

test.each(['shift', 'export', 'export after a distance shift'])('a new six-hour selection reaches %s while the board still shows one hour', async action => {
    const hour = 3_600_000;
    jest.useFakeTimers({ now: 14 * hour });
    let finish!: (rows: number[][]) => void;
    try {
        const chart = jest.mocked(getTqlChart).mockClear();
        jest.mocked(fetchBlockTimeMinMax).mockResolvedValueOnce([[0, 14 * 3600e9]]);
        const read = renderTimeBoard(timePanels(), 'Off', [], { start: '10', end: '20' }, { start: 'last-1h', end: 'now' });
        await act(async () => {});
        const before = read();
        const original = `TIME BETWEEN ${13 * 3600e9} AND ${14 * 3600e9}`;
        expect(chart.mock.calls.at(-1)?.[0]).toContain(original);
        fireEvent.click(screen.getByTestId('time-edit'));
        fireEvent.change(screen.getByTestId('from-input'), { target: { value: 'last-6h' } });
        jest.mocked(fetchBlockTimeMinMax).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        await act(async () => { fireEvent.click(screen.getByTestId('apply-button')); });
        const selected = { ...before, timeRange: { start: 'last-6h', end: 'now', refresh: 'Off' } };
        expect(read()).toEqual(selected);
        expect(finish).toBeDefined();
        expect(chart.mock.calls.at(-1)?.[0]).toContain(original);
        jest.setSystemTime(14 * hour + 1000);
        if (action === 'shift') {
            await act(async () => { fireEvent.click(within(screen.getByTestId('time-edit')).getByTestId('shift-forward')); });
            expect(read()).toEqual({ ...before, timeRange: { start: 11 * hour, end: 17 * hour, refresh: 'Off' } });
            return;
        }
        if (action === 'export after a distance shift') {
            // A pending choice must not redraw the old board window on an unrelated distance change.
            chart.mockClear();
            await act(async () => { fireEvent.click(within(screen.getByTestId('distance-edit')).getByTestId('shift-forward')); });
            expect(chart).not.toHaveBeenCalled();
            selected.distanceRange = { start: 15, end: 25 };
        }
        const expected = `TIME BETWEEN ${8 * 3600e9} AND ${14 * 3600e9}`;
        const ranges = (await exportPanel('second')).map(query => query?.match(/TIME BETWEEN \d+ AND \d+/)?.[0]);
        expect(ranges).toEqual([expected, expected]);
        await act(async () => { finish([[0, 14 * 3600e9]]); });
        // The preview used the selection time. The measured window ends when the read completes.
        expect(chart.mock.calls.at(-1)?.[0]).toContain(`TIME BETWEEN ${8 * 3600e9} AND ${(14 * hour + 1000) * 1e6}`);
        expect(read()).toEqual(selected);
    } finally {
        await act(async () => { finish?.([[0, 10 * 3600e9]]); });
        jest.useRealTimers();
    }
});

test.each([
    { single: true, previousEnd: 'last', last: 14 },
    { single: false, previousEnd: 'last-30m', last: 10 },
])('both exports use the new data-relative selection before the next read (single source $single)', async ({ single, previousEnd, last }) => {
    jest.useFakeTimers({ now: 18 * 3600e3 });
    let finish!: (rows: number[][]) => void;
    try {
        const chart = jest.mocked(getTqlChart).mockClear();
        const read = renderTimeBoard(single ? [timePanels()[1]] : timePanels(), 'Off', [], undefined, { start: 'last-1h', end: previousEnd });
        await act(async () => {});
        await screen.findByTestId('panel-second');
        const before = read();
        const initialQuery = chart.mock.calls.at(-1)?.[0];
        fireEvent.click(screen.getByTestId('time-edit'));
        fireEvent.change(screen.getByTestId('from-input'), { target: { value: 'last-6h' } });
        fireEvent.change(screen.getByTestId('to-input'), { target: { value: 'last' } });
        jest.mocked(fetchBlockTimeMinMax).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        await act(async () => { fireEvent.click(screen.getByTestId('apply-button')); });
        expect(finish).toBeDefined();
        const selected = { ...before, timeRange: { start: 'last-6h', end: 'last', refresh: 'Off' } };
        expect(read()).toEqual(selected);
        const ranges = (await exportPanel('second')).map(query => query?.match(/TIME BETWEEN \d+ AND \d+/)?.[0]);
        const expected = `TIME BETWEEN ${(last - 6) * 3600e9} AND ${last * 3600e9}`;
        expect(ranges).toEqual([expected, expected]);
        expect(chart.mock.calls.at(-1)?.[0]).toEqual(initialQuery);
        await act(async () => { finish([[0, (last + 1) * 3600e9]]); });
        expect(chart.mock.calls.at(-1)?.[0]).toContain(`TIME BETWEEN ${(last - 5) * 3600e9} AND ${(last + 1) * 3600e9}`);
        expect(read()).toEqual(selected);
    } finally {
        await act(async () => { finish?.([[0, last * 3600e9]]); });
        jest.useRealTimers();
    }
});

test('without a confirmed data time, a new last selection cannot export the old wall-clock hour', async () => {
    const fixed = jest.mocked(fetchBlockTimeMinMax).mockClear();
    const read = renderTimeBoard([timePanels()[1]], 'Off', [], undefined, { start: 'now-1h', end: 'now' });
    await screen.findByTestId('panel-second');
    expect(fixed).not.toHaveBeenCalled();
    const before = read();
    fireEvent.click(screen.getByTestId('time-edit'));
    fireEvent.change(screen.getByTestId('from-input'), { target: { value: 'last-6h' } });
    fireEvent.change(screen.getByTestId('to-input'), { target: { value: 'last' } });
    let finish!: (rows: number[][]) => void;
    jest.mocked(fetchBlockTimeMinMax).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await act(async () => { fireEvent.click(screen.getByTestId('apply-button')); });
    fireEvent.click(within(screen.getByTestId('panel-second')).getByTestId('menu-trigger'));
    const csv = await screen.findByTestId('download-data');
    const tql = screen.getByTestId('save-to-tql');
    try {
        expect(csv).toBeDisabled();
        expect(tql).toBeDisabled();
        expect(screen.getByTestId('shift-forward')).toBeDisabled();
    } finally { await act(async () => { finish([[0, 14 * 3600e9]]); }); }
    expect(csv).toBeEnabled();
    expect(tql).toBeEnabled();
    expect(read()).toEqual({ ...before, timeRange: { start: 'last-6h', end: 'last', refresh: 'Off' } });
});

test('a retry resolving a new selection must not export the previous hour if the chart fails', async () => {
    const chart = jest.mocked(getTqlChart);
    const original = chart.getMockImplementation()!;
    jest.useFakeTimers({ now: 18 * 3600e3 });
    try {
        const fixed = jest.mocked(fetchBlockTimeMinMax).mockClear();
        const read = renderTimeBoard([timePanels()[1]], 'Off', [], undefined, { start: 'now-1h', end: 'now' });
        await screen.findByTestId('panel-second');
        expect(fixed).not.toHaveBeenCalled();
        const before = read();
        fireEvent.click(screen.getByTestId('time-edit'));
        fireEvent.change(screen.getByTestId('from-input'), { target: { value: 'last-6h' } });
        jest.mocked(fetchBlockTimeMinMax).mockRejectedValueOnce(new Error('offline'));
        jest.setSystemTime(18 * 3600e3);
        await act(async () => { fireEvent.click(screen.getByTestId('apply-button')); });
        expect(screen.getByTestId('shift-forward')).toBeDisabled();
        jest.setSystemTime(19 * 3600e3);
        failSecondChart(original);
        await act(async () => { fireEvent.click(screen.getByTestId('refresh')); });
        expect(screen.getByTestId('shift-forward')).toBeEnabled();
        expect(screen.getByTestId('chart-error')).toHaveTextContent('failed');
        const expected = `TIME BETWEEN ${8 * 3600e9} AND ${19 * 3600e9}`;
        for (const query of await exportPanel('second')) expect(query).toContain(expected);
        expect(read()).toEqual({ ...before, timeRange: { start: 'last-6h', end: 'now', refresh: 'Off' } });
    } finally {
        chart.mockImplementation(original);
        jest.useRealTimers();
    }
});

function mockTagExtent(reply: (sql: string) => unknown) {
    const actual = jest.requireActual<typeof import('@/api/repository/machiot')>('@/api/repository/machiot');
    jest.mocked(fetchBlockTimeMinMax).mockImplementation(actual.fetchBlockTimeMinMax);
    (request as unknown as jest.Mock).mockImplementation(async ({ url }) => {
        const sql = decodeURIComponent(url);
        return sql.includes('V$DATABASES') ? { success: true, data: { rows: [] } } : reply(sql);
    });
}

test('manual refresh with an empty first tag reaches custom time and text panels exactly once', async () => {
    mockTagExtent(sql => ({ success: true, data: { rows: sql.includes("'first'") ? [[null, null]] : [[0, 14 * 3600e9]] } }));
    const [first, second] = timePanels();
    const timeRange = { start: 3600000, end: 7200000, refresh: 'Off' };
    const text = { id: 'text', type: 'Tql chart', useCustomTime: true, timeRange,
        tqlInfo: { path: 'text.tql', params: [{ name: '$from_ms', value: 'from' }, { name: '$to_ms', value: 'to' }] } };
    const read = renderTimeBoard([first, { ...second, useCustomTime: true, timeRange }, text]);
    await screen.findByTestId('panel-second');
    await act(async () => {});
    const before = read();
    const charts = jest.mocked(getTqlChart).mockClear();
    const scripts = jest.mocked(getTqlScripts).mockClear();
    await act(async () => { fireEvent.click(screen.getByTestId('refresh')); });
    const sibling = charts.mock.calls.filter(([query]) => query.includes("'second'"));
    expect(sibling).toHaveLength(1);
    expect(sibling[0][0]).toContain('TIME BETWEEN 3600000000000 AND 7200000000000');
    expect(scripts).toHaveBeenCalledTimes(1);
    expect(scripts).toHaveBeenCalledWith('text.tql?from=3600000&to=7200000', expect.any(AbortSignal));
    expect(read()).toEqual(before);
});

test.each([false, true])('switching to a confirmed empty tag releases shifts and exports only the new default hour (retry %s)', async retry => {
    jest.useFakeTimers({ now: 18 * 3600e3 });
    try {
        let fail = retry;
        mockTagExtent(sql => {
            if (!sql.includes("'B'")) return { success: true, data: { rows: [[0, 10 * 3600e9]] } };
            if (fail) return { status: 500, data: { success: false, reason: 'Failed' } };
            return { success: true, data: { rows: retry ? [] : [[null, null]] } };
        });
        const { settings, read, second } = await openFirstChartSettings();
        await act(async () => { fireEvent.click(settings); });
        const editor = within(await screen.findByTestId('dashboard-panel-editor'));
        fireEvent.change(await editor.findByTestId('tag'), { target: { value: 'B' } });
        jest.setSystemTime(18 * 3600e3);
        await act(async () => { fireEvent.click(editor.getByTestId('save')); });
        if (retry) {
            const menu = within(screen.getByTestId('panel-second')).getByTestId('menu-trigger');
            fireEvent.click(menu);
            expect(await screen.findByTestId('download-data')).toBeDisabled();
            expect(screen.getByTestId('save-to-tql')).toBeDisabled();
            expect(screen.getByTestId('shift-forward')).toBeDisabled();
            fireEvent.click(menu);
            fail = false;
            await act(async () => { fireEvent.click(screen.getByTestId('refresh')); });
        }
        expect(screen.getByTestId('shift-forward')).toBeEnabled();
        for (const query of await exportPanel('second')) expect(query).toContain(`TIME BETWEEN ${17 * 3600e9} AND ${18 * 3600e9}`);
        expect(read().panels[0].blockList[0].tag).toBe('B');
        expect(read().panels[1]).toEqual(second);
        expect(read().syncGroups[0].panelIds).toEqual(['first']);
    } finally {
        toast.remove();
        jest.useRealTimers();
    }
});

test.each(['tag', 'log'])('a failed %s refresh leaves the last good window and the slow earlier read intact', async type => {
    jest.useFakeTimers({ now: 18 * 3600e3 });
    try {
        const actual = jest.requireActual<typeof import('@/api/repository/machiot')>('@/api/repository/machiot');
        jest.mocked(fetchBlockTimeMinMax).mockImplementation(actual.fetchBlockTimeMinMax);
        const queries: string[] = [];
        (request as unknown as jest.Mock).mockImplementation(async ({ url }) => {
            const sql = decodeURIComponent(url);
            if (sql.includes('V$DATABASES')) return { success: true, data: { rows: [] } };
            const n = queries.push(sql);
            if (n === 2) await new Promise(resolve => setTimeout(resolve, 8000));
            if (n > 2) return { status: 500, data: { success: false, reason: 'Failed' } };
            return { success: true, data: { rows: [[0, (n === 1 ? 10 : 14) * 3600e9]] } };
        });
        const chart = jest.mocked(getTqlChart).mockClear();
        const latest = () => chart.mock.calls.filter(([q]) => q.includes("NAME in ('second')")).at(-1)?.[0];
        const read = renderTimeBoard(timePanels(false, 'Off', { type }), '5 seconds');
        await act(async () => { await jest.advanceTimersByTimeAsync(100); });
        const before = read();
        expect(latest()).toContain('TIME BETWEEN 32400000000000 AND 36000000000000');
        await act(async () => { await jest.advanceTimersByTimeAsync(10000); });
        expect(queries).toHaveLength(type === 'tag' ? 4 : 3);
        expect(queries.at(-1)).toContain('min(TIME)');
        const afterFailure = latest();
        await act(async () => { await jest.advanceTimersByTimeAsync(3100); });
        expect(latest()).toContain('TIME BETWEEN 46800000000000 AND 50400000000000');
        expect(afterFailure).toContain('TIME BETWEEN 32400000000000 AND 36000000000000');
        expect(read()).toEqual(before);
    } finally {
        toast.remove();
        jest.useRealTimers();
    }
});

test('moving a mixed clock range shifts the visible window, including after the wall clock advances', async () => {
    const hour = 3600000;
    jest.useFakeTimers({ now: 14 * hour });
    try {
        const read = renderTimeBoard(timePanels(), 'Off', [], undefined, { start: 'last-1h', end: 'now' });
        await act(async () => {});
        const before = read();
        await act(async () => { await jest.advanceTimersByTimeAsync(1000); });
        await act(async () => { fireEvent.click(screen.getByTestId('shift-forward')); });
        const start = 11.5 * hour;
        const end = 16.5 * hour;
        expect(read()).toEqual({ ...before, timeRange: { start, end, refresh: 'Off' } });
        for (const query of await exportPanel('second')) expect(query).toContain(`TIME BETWEEN ${start * 1e6} AND ${end * 1e6}`);
        await act(async () => { fireEvent.click(screen.getByTestId('shift-backward')); });
        expect(read().timeRange).toMatchObject({ start: 9 * hour, end: 14 * hour });
    } finally { jest.useRealTimers(); }
});

test('a failed replacement script keeps CSV and saved TQL on the displayed series', async () => {
    const originalFetch = global.fetch;
    const chart = jest.mocked(getTqlChart);
    const original = chart.getMockImplementation()!;
    jest.useFakeTimers();
    try {
        const second = timePanels()[1];
        jest.mocked(fetchBlockTimeMinMax).mockResolvedValue([[0, 10 * 3600e9]]);
        chart.mockClear();
        renderTimeBoard([{ ...second, timeRange: { refresh: '5 seconds' } }]);
        await act(async () => {});
        const host = screen.getByTestId('chart-host');
        const originalChart = host.firstElementChild;
        const panel = host.querySelector<HTMLElement>('[data-chart-request]')!;
        // The first series has arrived. The generated script is still waiting for the second.
        panel.dataset.chartSeriesPending = panel.dataset.chartRequest;
        await act(async () => { await jest.advanceTimersByTimeAsync(1000); });
        panel.dataset.chartSeriesPartialAt = String(performance.now());
        jest.mocked(fetchBlockTimeMinMax).mockResolvedValueOnce([[0, 14 * 3600e9]]);
        chart.mockImplementationOnce(async query => ({
            status: 200, headers: {}, data: { chartID: query.match(/chartID\('([^']+)'\)/)?.[1],
                style: { width: '300px', height: '130px' }, jsCodeAssets: ['/retry.js'] },
        } as any));
        global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 404 });
        await act(async () => { await jest.advanceTimersByTimeAsync(19_000); });
        expect(global.fetch).toHaveBeenCalledWith('/retry.js', expect.anything());
        expect(chart.mock.calls.at(-1)?.[0]).toContain(`TIME BETWEEN ${13 * 3600e9} AND ${14 * 3600e9}`);
        expect(originalChart).toBeInTheDocument();
        for (const query of await exportPanel('second')) expect(query).toContain(`TIME BETWEEN ${9 * 3600e9} AND ${10 * 3600e9}`);
    } finally {
        chart.mockImplementation(original);
        global.fetch = originalFetch;
        jest.useRealTimers();
    }
});

test('expanding the first tag keeps its data hour in the chart and both exports', async () => {
    const { settings, read, second } = await openFirstChartSettings();
    await act(async () => { fireEvent.click(settings); });
    const editor = within(await screen.findByTestId('dashboard-panel-editor'));
    await act(async () => { fireEvent.click(await editor.findByTestId('fold-toggle')); });
    await act(async () => { fireEvent.click(editor.getByTestId('apply')); });
    jest.mocked(getTqlChart).mockClear();
    await act(async () => { fireEvent.click(editor.getByTestId('save')); });
    expect(read().panels[0].blockList[0]).toMatchObject({ useCustom: true, filter: [{ value: 'first', useFilter: true }] });
    expect(read().panels[1]).toEqual(second);
    const chart = jest.mocked(getTqlChart).mock.calls.find(([q]) => q.includes("NAME in ('first')"))?.[0];
    for (const query of [chart, ...await exportPanel()]) {
        expect(query).toContain(`TIME BETWEEN ${9 * 3600e9} AND ${10 * 3600e9}`);
    }
    toast.remove();
});

test.each([false, true])('exports after stopping the timer follow the last hour until the board moves (failed shift %s)', async shift => {
    jest.useFakeTimers();
    try {
        const { read } = await openFirstChartSettings(false, '5 seconds');
        fireEvent.click(within(screen.getByTestId('panel-first')).getByTestId('menu-trigger'));
        await act(async () => {});
        jest.mocked(fetchBlockTimeMinMax).mockResolvedValue([[0, 14 * 3600e9]]);
        jest.mocked(getTqlChart).mockClear();
        await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
        const panel = within(screen.getByTestId('panel-first'));
        await act(async () => { fireEvent.click(panel.getByTestId('auto-refresh')); });
        await act(async () => { fireEvent.click(screen.getByTestId('option-Off')); });
        await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
        expect(read().panels[0].timeRange.refresh).toBe('Off');
        expect(getTqlChart).toHaveBeenCalledTimes(1);
        jest.mocked(fetchBlockTimeMinMax).mockResolvedValue([[0, 18 * 3600e9]]);
        if (shift) {
            jest.mocked(getTqlChart).mockResolvedValueOnce({ status: 500, data: { reason: 'failed', success: false } } as any);
            await act(async () => { fireEvent.click(within(screen.getByTestId('time-edit')).getByTestId('shift-forward')); });
            const { start, end } = read().timeRange;
            expect(panel.getByText(/failed/)).toBeInTheDocument();
            for (const query of await exportPanel()) expect(query).toContain(`TIME BETWEEN ${start * 1e6} AND ${end * 1e6}`);
            return;
        }
        const chart = jest.mocked(getTqlChart).mock.calls[0][0];
        for (const query of [chart, ...await exportPanel()]) {
            expect(query).toContain(`TIME BETWEEN ${13 * 3600e9} AND ${14 * 3600e9}`);
        }
        toast.remove();
    } finally { jest.useRealTimers(); }
});

function failSecondChart(original: typeof getTqlChart) {
    jest.mocked(getTqlChart).mockImplementation((query, ...args) => query.includes("NAME in ('second')")
        ? Promise.resolve({ status: 500, data: { reason: 'failed', success: false } } as any)
        : original(query, ...args));
}

test.each(['stopped', 'failed', 'succeeded'])('a board tick skipped by a panel leaves its exports on the displayed hour until a successful query (%s)', async next => {
    jest.useFakeTimers();
    const chart = jest.mocked(getTqlChart);
    const original = chart.getMockImplementation()!;
    try {
        const [first, second] = timePanels();
        const read = renderTimeBoard([first, { ...second, timeRange: { refresh: '3 seconds' } }], '5 seconds');
        await act(async () => {});
        const panel = within(await screen.findByTestId('panel-second'));
        await act(async () => {});
        const before = read();
        chart.mockClear();
        await act(async () => { await jest.advanceTimersByTimeAsync(3100); });
        await act(async () => { await jest.advanceTimersByTimeAsync(2000); });
        const panelHour = `TIME BETWEEN ${13 * 3600e9} AND ${14 * 3600e9}`;
        const boardHour = `TIME BETWEEN ${9 * 3600e9} AND ${10 * 3600e9}`;
        expect(chart.mock.calls.map(([query]) => query)).toEqual([expect.stringContaining(panelHour), expect.stringContaining(boardHour)]);
        await act(async () => { fireEvent.click(panel.getByTestId('auto-refresh')); });
        await act(async () => { fireEvent.click(screen.getByTestId('option-Off')); });
        const stopped = { ...before.panels[1], timeRange: { ...before.panels[1].timeRange, refresh: 'Off' } };
        expect(panel.getByTestId('chart-host').firstElementChild).toBeInTheDocument();
        if (next !== 'stopped') {
            if (next === 'failed') failSecondChart(original);
            await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
            if (next === 'failed') expect(panel.getByTestId('chart-error')).toHaveTextContent('failed');
        }
        const sibling = chart.mock.calls.filter(([query]) => query.includes("NAME in ('second')"));
        expect(sibling).toHaveLength(next === 'stopped' ? 1 : 2);
        expect(sibling[0][0]).toContain(panelHour);
        if (next !== 'stopped') expect(sibling[1][0]).toContain(boardHour);
        for (const query of await exportPanel('second')) {
            expect(query).toContain("NAME in ('second')");
            expect(query).toContain(next === 'succeeded' ? boardHour : panelHour);
        }
        expect(read()).toEqual({ ...before, panels: [before.panels[0], stopped] });
    } finally {
        chart.mockImplementation(original);
        jest.useRealTimers();
    }
});

test('before a panel timer first fires both exports use its initial board query', async () => {
    const [first, second] = timePanels();
    jest.mocked(getTqlChart).mockClear();
    renderTimeBoard([first, { ...second, timeRange: { refresh: '1 minute' } }]);
    await screen.findByTestId('panel-second');
    const chart = jest.mocked(getTqlChart).mock.calls.find(([query]) => query.includes("NAME in ('second')"))?.[0];
    jest.mocked(fetchBlockTimeMinMax).mockClear();
    for (const query of [chart, ...await exportPanel('second')]) {
        expect(query).toContain(`TIME BETWEEN ${9 * 3600e9} AND ${10 * 3600e9}`);
    }
    expect(fetchBlockTimeMinMax).not.toHaveBeenCalled();
});

test('a timer reply on a hidden tab cannot undo a manual shift if the returning chart fails', async () => {
    jest.useFakeTimers();
    const chart = jest.mocked(getTqlChart);
    const original = chart.getMockImplementation()!;
    try {
        const [first, second] = timePanels();
        const read = renderTimeBoard([first, { ...second, timeRange: { refresh: '3 seconds' } }]);
        await act(async () => {});
        const panel = within(await screen.findByTestId('panel-second'));
        await act(async () => {});
        let finishTimer!: () => void;
        chart.mockImplementationOnce((...args) => new Promise(resolve => { finishTimer = () => resolve(original(...args)); }));
        await act(async () => { await jest.advanceTimersByTimeAsync(3100); });
        const extent = jest.mocked(fetchBlockTimeMinMax).mockClear();
        fireEvent.click(screen.getByTestId('shift-forward'));
        selectTab(2);
        await act(async () => {});
        expect(extent).not.toHaveBeenCalled();
        await act(async () => { finishTimer(); });
        failSecondChart(original);
        selectTab(1);
        expect(await panel.findByText(/failed/)).toBeInTheDocument();
        const { start, end } = read().timeRange;
        for (const query of await exportPanel('second')) expect(query).toContain(`TIME BETWEEN ${start * 1e6} AND ${end * 1e6}`);
    } finally {
        chart.mockImplementation(original);
        jest.useRealTimers();
    }
});

test('a fractional custom data window reaches the chart, CSV and saved TQL without changing its expression', async () => {
    const [first, second] = timePanels();
    const timeRange = { start: 'last-0.5h', end: 'last', refresh: 'Off' };
    const latest = 14 * 3600e3 + 839;
    jest.mocked(fetchBlockTimeMinMax).mockImplementation(async block => [[0, (block.tag === 'second' ? latest : 10 * 3600e3) * 1e6]]);
    jest.mocked(getTqlChart).mockClear();
    const read = renderTimeBoard([first, { ...second, useCustomTime: true, timeRange }]);
    await screen.findByTestId('panel-second');
    const before = read();
    expect(before.panels[1].timeRange).toMatchObject(timeRange);
    const chart = jest.mocked(getTqlChart).mock.calls.find(([query]) => query.includes("NAME in ('second')"))?.[0];
    for (const query of [chart, ...await exportPanel('second')]) {
        expect(query).toContain(`TIME BETWEEN ${(latest - 1_800_000) * 1e6} AND ${latest * 1e6}`);
    }
    expect(read()).toEqual(before);
});

test.each([false, true])('a custom last-hour export keeps the chart bounds even if newer data has arrived (typed SQL %s)', async typed => {
    const [first, second] = timePanels();
    const text = "SELECT TIME, VALUE FROM MACHBASEDB.SYS.T WHERE TIME BETWEEN {{from_ns}} AND {{to_ns}} AND NAME in ('second')";
    const blockList = typed ? [{ ...second.blockList[0], customFullTyping: { use: true, dirty: true, text } }] : second.blockList;
    jest.mocked(getTqlChart).mockClear();
    const read = renderTimeBoard([first, { ...second, blockList, useCustomTime: true, timeRange: { start: 'last-1h', end: 'last', refresh: 'Off' } }]);
    // The panel can mount before its first chart publishes the export range.
    const panel = within(await screen.findByTestId('panel-second'));
    await waitFor(() => expect(panel.getByTestId('chart')).toHaveAttribute('data-processed', 'true'));
    const before = read();
    const chart = jest.mocked(getTqlChart).mock.calls.find(([query]) => query.includes("NAME in ('second')"))?.[0];
    jest.mocked(fetchBlockTimeMinMax).mockClear().mockResolvedValue([[0, 18 * 3600e9]]);
    for (const query of [chart, ...await exportPanel('second')]) {
        expect(query).toContain(`TIME BETWEEN ${13 * 3600e9} AND ${14 * 3600e9}`);
    }
    expect(fetchBlockTimeMinMax).not.toHaveBeenCalled();
    expect(read()).toEqual(before);
});

test('shifting an empty expanded distance preserves both anchors and the other panel', async () => {
    const panels = timePanels(false, 'Off', {
        tag: '', useCustom: true, time: 'ODOMETER', timeType: 20, timeBaseTime: true,
        tableInfo: [['NAME', 5, 0, 1, 0], ['ODOMETER', 20, 0, 2, 16777216], ['VALUE', 20, 0, 3, 0]],
        values: [{ value: 'VALUE', aggregator: 'avg', alias: 'distance' }],
        filter: [{ column: 'NAME', operator: '=', value: 'A', useFilter: true }],
    });
    const { fetchTimeMinMax } = jest.requireActual<typeof import('@/api/repository/machiot')>('@/api/repository/machiot');
    const query = request as unknown as jest.Mock;
    query.mockResolvedValue({ success: true, data: { rows: [[null, null]] } });
    jest.mocked(fetchBlockTimeMinMax).mockImplementation((block, names) =>
        block.time === 'ODOMETER' ? fetchTimeMinMax({ ...block, tag: names }) : defaultBounds(block, names));
    const read = renderTimeBoard(panels, 'Off', [], { start: 'first', end: 'last' });
    await screen.findByTestId('panel-first');
    const before = read();
    query.mockClear();
    await act(async () => { fireEvent.click(within(screen.getByTestId('distance-edit')).getByTestId('shift-forward')); });
    expect(query.mock.calls.map(([config]) => decodeURIComponent(config.url))).toContainEqual(
        expect.stringContaining("from MACHBASEDB.SYS.V$T_STAT where name in ('A')")
    );
    expect(read().distanceRange).toEqual({ start: 'first', end: 'last' });
    expect(read()).toEqual(before);
});

test('distance exports keep the chart coordinates when the board clock moves', async () => {
    const [first, second] = timePanels(false, 'Off', {
        time: 'ODOMETER', timeType: 20, timeBaseTime: true,
        tableInfo: [['NAME', 5, 0, 1, 0], ['ODOMETER', 20, 0, 2, 16777216], ['VALUE', 20, 0, 3, 0]],
    });
    jest.mocked(getTqlChart).mockClear();
    const read = renderTimeBoard([{ ...first, useCustomDistance: true, distanceRange: { start: 10.5, end: 50.5 } }, second]);
    await screen.findByTestId('panel-first');
    const before = read();
    const chart = jest.mocked(getTqlChart).mock.calls.find(([query]) => query.includes("NAME in ('first')"))?.[0];
    jest.mocked(getTqlChart).mockClear();
    await act(async () => { fireEvent.click(within(screen.getByTestId('time-edit')).getByTestId('shift-forward')); });
    expect(jest.mocked(getTqlChart).mock.calls.some(([query]) => query.includes("NAME in ('first')"))).toBe(false);
    for (const query of [chart, ...await exportPanel()]) expect(query).toContain('ODOMETER BETWEEN 10.5 AND 50.5');
    expect(new URL(jest.mocked(sqlOriginDataDownloader).mock.calls[0][0]).searchParams.get('$')).toContain("MAPVALUE(1, value(1), 'TIME')");
    expect(read().panels).toEqual(before.panels);
});

test('saving a new tag on the same time source updates the chart, CSV and saved TQL together', async () => {
    const { settings, read, second } = await openFirstChartSettings();
    await act(async () => { fireEvent.click(settings); });
    const editor = within(await screen.findByTestId('dashboard-panel-editor'));
    fireEvent.change(await editor.findByTestId('tag'), { target: { value: 'B' } });
    jest.mocked(getTqlChart).mockClear();
    await act(async () => { fireEvent.click(editor.getByTestId('save')); });
    expect(read().panels[0]).toMatchObject({ id: 'first', blockList: [{ tag: 'B' }] });
    expect(read().panels[1]).toEqual(second);
    expect(read().syncGroups[0].panelIds).toEqual(['first']);
    const [csv, saved] = await exportPanel();
    const chart = jest.mocked(getTqlChart).mock.calls.filter(([q]) => q.includes("NAME in ('B')")).at(-1)?.[0];
    const expected = `TIME BETWEEN ${13 * 3600e9} AND ${14 * 3600e9}`;
    for (const query of [chart, csv, saved]) {
        expect(query).toContain("NAME in ('B')");
        expect(query).toContain(expected);
    }
    toast.remove();
});

test.each([false, true])('a pending tag lookup never exports the previous board hour (custom time %s)', async customTime => {
    const { settings, read } = await openFirstChartSettings(customTime);
    await act(async () => { fireEvent.click(settings); });
    const editor = within(await screen.findByTestId('dashboard-panel-editor'));
    fireEvent.change(await editor.findByTestId('tag'), { target: { value: 'B' } });
    let finish!: (rows: number[][]) => void;
    jest.mocked(fetchBlockTimeMinMax).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    jest.mocked(getTqlChart).mockClear();
    await act(async () => { fireEvent.click(editor.getByTestId('save')); });
    fireEvent.click(within(screen.getByTestId('panel-first')).getByTestId('menu-trigger'));
    const csv = await screen.findByTestId('download-data');
    const tql = screen.getByTestId('save-to-tql');
    if (customTime) {
        expect(read().panels[0]).toMatchObject({ id: 'first', useCustomTime: true, timeRange: { start: 3600000, end: 7200000 } });
        expect(csv).toBeEnabled();
        expect(tql).toBeEnabled();
    } else {
        expect(csv).toBeDisabled();
        expect(tql).toBeDisabled();
        expect(getTqlChart).not.toHaveBeenCalled();
    }
    await act(async () => { finish([[0, 14 * 3600e9]]); });
    expect(csv).toBeEnabled();
    expect(tql).toBeEnabled();
    const start = customTime ? 1 : 13;
    const query = jest.mocked(getTqlChart).mock.calls.filter(([q]) => q.includes("NAME in ('B')")).at(-1)?.[0];
    expect(query).toContain(`TIME BETWEEN ${start * 3600e9} AND ${(start + 1) * 3600e9}`);
});

test.each([
    ['whitespace', 'first', 10],
    ['another tag', 'edited', 14],
] as const)('a CSV export follows the chart after a SQL edit: %s', async (edit, tag, lastHour) => {
    const { settings } = await openFirstChartSettings();
    fireEvent.click(settings);
    fireEvent.click(await screen.findByTestId('full-typing-toggle'));
    const sql = await screen.findByTestId('full-typing-sql') as HTMLTextAreaElement;
    fireEvent.change(sql, { target: { value: edit === 'whitespace' ? sql.value + ' ' : sql.value.replace("'first'", "'edited'") } });
    const editor = within(screen.getByTestId('dashboard-panel-editor'));
    await act(async () => { fireEvent.click(editor.getByTestId('apply')); });
    jest.mocked(getTqlChart).mockClear();
    fireEvent.click(editor.getByTestId('save'));
    const expected = `TIME BETWEEN FROM_TIMESTAMP(${(lastHour - 1) * 3600e9}) AND FROM_TIMESTAMP(${lastHour * 3600e9})`;
    await waitFor(() => expect(jest.mocked(getTqlChart).mock.calls.some(([query]) =>
        query.includes(expected) && query.includes(`NAME IN ('${tag}')`))).toBe(true));
    fireEvent.click(within(screen.getByTestId('panel-first')).getByTestId('menu-trigger'));
    fireEvent.click(await screen.findByTestId('download-data'));
    await waitFor(() => expect(sqlOriginDataDownloader).toHaveBeenCalledTimes(1));
    const query = new URL(jest.mocked(sqlOriginDataDownloader).mock.calls[0][0]).searchParams.get('$');
    expect(query).toContain(expected);
});

test('saving edited SQL shifts last against the next time source without a manual refresh', async () => {
    const { read, second, settings } = await openFirstChartSettings();
    fireEvent.click(settings);
    fireEvent.click(await screen.findByTestId('full-typing-toggle'));
    const sql = await screen.findByTestId('full-typing-sql') as HTMLTextAreaElement;
    fireEvent.change(sql, { target: { value: sql.value.replace("'first'", "'edited'") } });
    jest.mocked(fetchBlockTimeMinMax).mockClear();
    await act(async () => { fireEvent.click(within(screen.getByTestId('dashboard-panel-editor')).getByTestId('apply')); });
    expect(fetchBlockTimeMinMax).toHaveBeenCalledWith(expect.objectContaining({ tag: 'second' }), undefined);
    fireEvent.click(within(screen.getByTestId('dashboard-panel-editor')).getByTestId('save'));
    await waitFor(() => expect(screen.queryByTestId('dashboard-panel-editor')).toBeNull());
    expect(read().panels[0].blockList[0].customFullTyping.dirty).toBe(true);
    expect(read().panels[1]).toEqual(second);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'TIME next' })); });
    expect(read().timeRange).toMatchObject({ start: 13.5 * 3600e3, end: 14.5 * 3600e3 });
});

test('a committed SQL edit closes the editor immediately and waits for the new source before enabling time shifts', async () => {
    const { read, second, settings } = await openFirstChartSettings();
    fireEvent.click(settings);
    fireEvent.click(await screen.findByTestId('full-typing-toggle'));
    const sql = await screen.findByTestId('full-typing-sql') as HTMLTextAreaElement;
    fireEvent.change(sql, { target: { value: sql.value.replace("'first'", "'edited'") } });
    let finish!: (rows: number[][]) => void;
    jest.mocked(fetchBlockTimeMinMax).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    fireEvent.click(within(screen.getByTestId('dashboard-panel-editor')).getByTestId('save'));
    await waitFor(() => expect(finish).toBeDefined());
    expect(screen.queryByTestId('dashboard-panel-editor')).toBeNull();
    expect(read().panels[0].blockList[0].customFullTyping.dirty).toBe(true);
    expect(read().panels[1]).toEqual(second);
    expect(screen.getByRole('button', { name: 'TIME next' })).toBeDisabled();
    await act(async () => { finish([[0, 14 * 3600e9]]); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'TIME next' })); });
    expect(read().timeRange).toMatchObject({ start: 13.5 * 3600e3, end: 14.5 * 3600e3 });
});

test('confirming Delete on an unreadable panel removes its group membership', async () => {
    const data = dashboard();
    const broken = await screen.findByTestId('panel-broken');
    fireEvent.click(within(broken).getByTestId('delete-panel'));
    fireEvent.click(screen.getByTestId('confirm'));
    expect(data().panels.map((panel: any) => panel.id)).toEqual(['chart', 'sibling']);
    expect(data().syncGroups).toEqual([]);
});

function publishProbe() {
    const modulePath = './probe.mjs';
    const url = '/public/.neo-extensions-assets/probe/probe.' + 'a'.repeat(64) + '.mjs';
    const record = { apiVersion: 1, published: true, assets: { [modulePath]: url }, previousAssets: [],
        features: { dashboard: { panels: [{ panelType: 'probe', module: modulePath, label: 'Probe' }] } } };
    jest.mocked(requestRegistry).mockResolvedValue({ success: true, data: { rows: [JSON.stringify({
        marker: REGISTRY_COMPLETION, ok: true, entries: [{ installName: 'probe', record }], diagnostics: [],
    })] } });
    return url;
}

test('the first extension on an empty board receives board time without redrawing its static sibling or header', async () => {
    const board = CheckDataCompatibility(JSON.stringify({ id: 'board', name: 'empty.dsh', path: '/', type: 'dsh',
        dashboard: { panels: [], timeRange: { start: 1000, end: 3000, refresh: 'Off' } } }), 'dsh');
    const url = publishProbe();
    const readStatic = jest.fn();
    const manual = jest.fn();
    const refreshRenders = jest.fn();
    function RefreshOnly() {
        refreshRenders();
        useBoardRefresh(manual);
        return null;
    }
    function Clock() {
        const { surface } = usePanel();
        return <><output>{JSON.stringify(useBoardTime())}</output><span>{surface}/{String(useBoardActive())}</span></>;
    }
    function View({ settings }: ExtensionPanelProps) {
        if (settings.static) { readStatic(); return <><span>Static</span><RefreshOnly /></>; }
        return <Clock />;
    }
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: { View } });
    function Workbench() {
        const boards = useTabBoards();
        const selected = useSelectedTabId();
        const { updateBoards, selectTab: setSelected } = useTabRuntimeCommands();
        const add = () => updateBoards(boards => [{ ...boards[0], dashboard: { ...boards[0].dashboard, panels: ['clock', 'static'].map(id => ({
            id, type: 'Extension', extension: { installName: 'probe', typeId: 'probe', settings: { static: id === 'static' } },
        })) } }, ...boards.slice(1)]);
        return <><button onClick={() => setSelected(selected === board.id ? 'other' : board.id)}>Switch tab</button><button onClick={add}>Insert panels</button><Dashboard pInfo={boards[0]} pWidth={900} /></>;
    }
    render(<TabsTestRoot initialBoards={[board, { ...board, id: 'other', name: 'other.dsh' }]}><Workbench /></TabsTestRoot>);
    await screen.findByTestId('create-first-panel');
    fireEvent.click(screen.getByText('Insert panels'));
    await screen.findByText('{"start":1000,"end":3000}');
    const calls = readStatic.mock.calls.length;
    const refreshCalls = refreshRenders.mock.calls.length;
    const header = within(screen.getByTestId('panel-static')).getByTestId('custom-range-dot');
    const id = header.id; // PanelHeader generates a fresh DOM id on each render.
    fireEvent.click(screen.getByRole('button', { name: 'TIME next' }));
    await screen.findByText('{"start":2000,"end":4000}');
    fireEvent.click(screen.getByTestId('refresh'));
    await act(async () => {});
    expect(header.id).toBe(id);
    expect(manual).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('refresh'));
    await act(async () => {});
    expect(manual).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByText('Switch tab'));
    expect(screen.getByText('main/false')).toBeVisible();
    fireEvent.click(screen.getByText('Switch tab'));
    expect(screen.getByText('main/true')).toBeVisible();
    fireEvent.click(within(screen.getByTestId('panel-clock')).getByTestId('menu-trigger'));
    fireEvent.click(await screen.findByTestId('setting'));
    const editor = await screen.findByTestId('dashboard-panel-editor');
    expect(screen.getByText('main/false')).toBeVisible();
    expect(await within(editor).findByText('preview/true')).toBeVisible();
    fireEvent.click(screen.getByText('Switch tab'));
    expect(within(editor).getByText('preview/false')).toBeVisible();
    fireEvent.click(screen.getByText('Switch tab'));
    fireEvent.click(within(editor).getByTestId('discard'));
    expect(screen.getByText('main/true')).toBeVisible();
    expect(manual).toHaveBeenCalledTimes(2);
    expect(refreshRenders).toHaveBeenCalledTimes(refreshCalls);
    expect(readStatic).toHaveBeenCalledTimes(calls);

    // Editing an extension panel title and saving keeps its mounted DOM element intact (no player remount).
    const mountedClock = within(screen.getByTestId('panel-clock')).getByRole('status');
    fireEvent.click(within(screen.getByTestId('panel-clock')).getByTestId('menu-trigger'));
    fireEvent.click(await screen.findByTestId('setting'));
    const editModal = await screen.findByTestId('dashboard-panel-editor');
    fireEvent.change(within(editModal).getByTestId('title'), { target: { value: 'Renamed Clock' } });
    fireEvent.click(within(editModal).getByTestId('save'));
    await waitFor(() => expect(screen.queryByTestId('dashboard-panel-editor')).toBeNull());
    expect(within(screen.getByTestId('panel-clock')).getByRole('status')).toBe(mountedClock);
});

function selectTab(index: number) {
    fireEvent.keyDown(document, { key: String(index), keyCode: 48 + index, ctrlKey: true, altKey: true });
    expect(screen.getByTestId('selected-tab')).toHaveTextContent(index === 1 ? 'times' : 'other');
}

async function secondCsv() {
    fireEvent.click(within(screen.getByTestId('panel-second')).getByTestId('menu-trigger'));
    await act(async () => { fireEvent.click(await screen.findByTestId('download-data')); });
    return new URL(jest.mocked(sqlOriginDataDownloader).mock.calls[0][0]).searchParams.get('$');
}

test('deleting the board time source reanchors the surviving chart and CSV', async () => {
    const { read, second } = await openFirstChartSettings();
    jest.mocked(getTqlChart).mockClear();
    fireEvent.click(screen.getByTestId('delete'));
    await act(async () => { fireEvent.click(await screen.findByTestId('confirm')); });
    expect(read().panels).toEqual([second]);
    const expected = 'TIME BETWEEN 46800000000000 AND 50400000000000';
    expect(await secondCsv()).toContain(expected);
    expect(jest.mocked(getTqlChart).mock.calls.at(-1)?.[0]).toContain(expected);
});

test('a source lookup completed on another tab refreshes the existing sibling on return', async () => {
    const { settings } = await openFirstChartSettings();
    const chart = within(screen.getByTestId('panel-second')).getByTestId('chart');
    await waitFor(() => expect(chart).toHaveAttribute('data-processed', 'true'));
    const sibling = () => jest.mocked(getTqlChart).mock.calls.filter(([q]) => q.includes("NAME in ('second')"));
    expect(sibling().at(-1)?.[0]).toContain('TIME BETWEEN 32400000000000 AND 36000000000000');
    await act(async () => { fireEvent.click(settings); });
    const editor = within(await screen.findByTestId('dashboard-panel-editor'));
    fireEvent.change(await editor.findByTestId('tag'), { target: { value: 'B' } });
    let finish!: (rows: number[][]) => void;
    jest.mocked(fetchBlockTimeMinMax).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    jest.mocked(getTqlChart).mockClear();
    await act(async () => { fireEvent.click(editor.getByTestId('save')); });
    selectTab(2);
    await act(async () => { finish([[0, 14 * 3600e9]]); });
    expect(sibling()).toHaveLength(0);
    selectTab(1);
    await act(async () => {});
    const expected = 'TIME BETWEEN 46800000000000 AND 50400000000000';
    expect(await secondCsv()).toContain(expected);
    expect(sibling()).toHaveLength(1);
    expect(sibling()[0][0]).toContain(expected);
});

test('sync edits stay in the extension editor across tab switches and reach the live panel on Save', async () => {
    function Probe() {
        const { surface } = usePanel();
        const sync = usePanelSync()!;
        if (sync.canEdit) return <button onClick={() => sync.link('second')}>Link second</button>;
        return <span>{surface}/{sync.linkedPanelIds.join(',')}</span>;
    }
    const url = publishProbe();
    jest.mocked(loadExtensionModule).mockResolvedValue({ status: 'loaded', url, definition: { syncController: true, Editor: Probe, View: Probe } });
    const read = renderTimeBoard([
        { id: 'first', type: 'Extension', extension: { installName: 'probe', typeId: 'probe', settings: {} } },
        timePanels()[1],
    ]);
    await screen.findByText('main/');
    expect(screen.queryByText('Time groups')).toBeNull();
    fireEvent.click(within(screen.getByTestId('panel-first')).getByTestId('menu-trigger'));
    fireEvent.click(await screen.findByTestId('setting'));
    fireEvent.click(await screen.findByText('Link second'));
    const preview = await screen.findByText('preview/second');
    selectTab(2);
    expect(preview).not.toBeVisible();
    expect(read().syncGroups[0].panelIds).toEqual(['first']);
    selectTab(1);
    expect(preview).toBeVisible();
    expect(screen.getByText('main/')).toBeVisible();
    fireEvent.click(within(screen.getByTestId('dashboard-panel-editor')).getByTestId('save'));
    expect(await screen.findByText('main/second')).toBeVisible();
    // The saved singleton G was not visible in the editor, so the first link starts a new group.
    expect(read().syncGroups).toEqual([{ id: expect.any(String), name: '', panelIds: ['first', 'second'] }]);
    expect(read().syncGroups[0].id).not.toBe('G');
});

test('panel timer exports the same window to CSV and TQL after editing the first block as SQL', async () => {
    jest.useFakeTimers();
    try {
        const block = (tag: string) => ({ id: tag, type: 'tag', table: 'MACHBASEDB.SYS.T', userName: 'SYS',
            tag, name: 'NAME', time: 'TIME', timeType: 6, value: 'VALUE', useQuery: true,
            tableInfo: [['NAME', 5, 0, 1, 0], ['TIME', 6, 0, 2, 16777216], ['VALUE', 20, 0, 3, 0]] });
        const panels = [
            { id: 'first', title: 'first', type: 'Line', timeRange: { refresh: '5 seconds' }, blockList: [
                { ...block('first'), customFullTyping: { use: true, dirty: true, text: 'SELECT TIME, VALUE FROM T' } }, block('series'),
            ] },
            { id: 'other', title: 'other', type: 'Line', blockList: [block('B')] },
        ];
        const board = CheckDataCompatibility(JSON.stringify({ id: 'times', type: 'dsh', name: 'times.dsh', path: '/',
            dashboard: { panels, timeRange: { start: 'last-1h', end: 'last', refresh: 'Off' } } }), 'dsh');
        render(<TabsTestRoot initialBoards={[board]}><Dashboard pInfo={board} pWidth={900} pDragStat={false} pSetIsSaveModal={() => {}} /></TabsTestRoot>);
        await act(async () => {});
        await screen.findByTestId('panel-first');
        jest.mocked(getTqlChart).mockClear();
        await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
        const menu = () => fireEvent.click(within(screen.getByTestId('panel-first')).getByTestId('menu-trigger'));
        menu();
        await act(async () => { fireEvent.click(await screen.findByTestId('download-data')); });
        const csv = new URL(jest.mocked(sqlOriginDataDownloader).mock.calls[0][0]).searchParams.get('$');
        menu();
        await act(async () => { fireEvent.click(await screen.findByTestId('save-to-tql')); });
        const modal = within(await screen.findByTestId('dashboard-save-tql-modal'));
        fireEvent.change(modal.getByTestId('file-name'), { target: { value: 'series.tql' } });
        await act(async () => { fireEvent.click(modal.getByTestId('ok')); });
        const chart = jest.mocked(getTqlChart).mock.calls.find(([q]) => q.includes("NAME in ('series')"))?.[0];
        for (const query of [chart, decodeURIComponent(csv!), jest.mocked(postFileList).mock.calls[0][0]]) {
            expect(query).toContain("NAME in ('series')");
            expect(query).toContain(`TIME BETWEEN ${13 * 3600e9} AND ${14 * 3600e9}`);
        }
    } finally {
        jest.useRealTimers();
    }
});

test('a malformed filter in an unsupported panel leaves the next chart usable', async () => {
    const panels = [
        { id: 'broken', type: 'future', blockList: [{ filter: {} }] },
        { id: 'other', type: 'Tql chart', title: 'other', tqlInfo: { path: 'other.tql', params: [] } },
    ];
    const board = CheckDataCompatibility(JSON.stringify({ id: 'bad', type: 'dsh', name: 'bad.dsh', path: '/',
        dashboard: { panels, timeRange: { start: 'last-1h', end: 'last', refresh: 'Off' } } }), 'dsh');
    render(<TabsTestRoot initialBoards={[board]}><Dashboard pInfo={board} pWidth={900} pDragStat={false} pSetIsSaveModal={() => {}} /></TabsTestRoot>);
    await act(async () => {});
    expect(screen.queryByTestId('panel-other')).toBeInTheDocument();
    expect(board.dashboard.panels[0]).toMatchObject(panels[0]);
});

test.each(['unreadable panel', 'saved SQL with a stale tag', 'generated SQL with a variable tag'])('the board reads only the next chart after %s', async problem => {
    const dynamic = problem === 'generated SQL with a variable tag';
    const choice = { id: 'u', type: 'CSV', value: 'second' };
    const variables = dynamic ? [{ key: '{{tag}}', id: 'tag', label: 'tag', type: 'SELECT', use: choice, valueList: [choice] }] : [];
    const [first, second] = timePanels(false, 'Off', { aggregator: 'avg', alias: '', ...(dynamic && { tag: '{{tag}}' }) });
    const block = first.blockList[0];
    const text = buildFullTypingQuery(block).replace("'first'", "'second'");
    const panel = problem === 'unreadable panel'
        ? { id: first.id, type: 'Unsupported', blockList: [{ type: 'tag', useCustom: true, filter: [{ useTyping: true, typingValue: "NAME='A'" }] }] }
        : { ...first, blockList: [{ ...block, customFullTyping: { use: true, dirty: false, text } }] };
    jest.mocked(getTqlChart).mockClear();
    const read = renderTimeBoard([panel, second], 'Off', variables);
    const saved = read();
    await screen.findByTestId('panel-second');
    expect(fetchBlockTimeMinMax).toHaveBeenCalledTimes(1);
    expect(fetchBlockTimeMinMax).toHaveBeenCalledWith(expect.objectContaining({ table: block.table, tag: 'second' }), undefined, 'board');
    const queries = jest.mocked(getTqlChart).mock.calls.map(([query]) => query);
    expect(queries.find(query => query.includes("NAME in ('second')"))).toContain('TIME BETWEEN 46800000000000 AND 50400000000000');
    if (problem === 'saved SQL with a stale tag' || dynamic) {
        expect(queries.find(query => query.includes("NAME IN ('second')"))).toContain('TIME BETWEEN FROM_TIMESTAMP(46800000000000) AND FROM_TIMESTAMP(50400000000000)');
    }
    expect(read().panels[0]).toMatchObject(panel);
    expect(read().syncGroups[0].panelIds).toEqual(['first']);
    expect(read()).toEqual(saved);
});

test('preview resolves both names of an expanded Line block without changing the stored panel', async () => {
    const { settings, read } = await openFirstChartSettings(false, 'Off', {
        tag: '', useCustom: true, values: [{ id: 'value', value: 'VALUE', aggregator: 'avg', alias: 'first' }],
        filter: ['A', 'B'].map(value => ({ id: value, column: 'NAME', operator: 'in', value, useFilter: true })),
    });
    const saved = read();
    fireEvent.click(settings);
    const editor = within(await screen.findByTestId('dashboard-panel-editor'));
    await act(async () => {});
    jest.mocked(getTqlChart).mockClear();
    jest.mocked(fetchBlockTimeMinMax).mockClear();
    await act(async () => { fireEvent.click(editor.getByTestId('apply')); });
    expect(fetchBlockTimeMinMax).toHaveBeenCalledWith(expect.objectContaining({ useCustom: true }), ['A', 'B']);
    expect(getTqlChart).toHaveBeenCalled();
    expect(read()).toEqual(saved);
});

test('the board and preview read the owner in the saved SQL without changing the draft or its sibling', async () => {
    const source = { ...timePanels()[0].blockList[0], table: 'T', userName: 'APP', name: 'NAME', tag: 'A', aggregator: 'avg', alias: '' };
    const text = buildFullTypingQuery(source);
    const block = { ...source, customFullTyping: { use: true, text, dirty: false } };
    expect(text).toContain('FROM SYS.T WHERE');
    const lookup = jest.mocked(fetchBlockTimeMinMax);
    lookup.mockImplementation(async target => [[0, (target.table === 'SYS.T' ? 10 : 14) * 3600e9]]);
    const { settings, read } = await openFirstChartSettings(false, 'Off', block);
    const saved = read();
    expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ table: 'SYS.T', tag: 'A' }), undefined, 'board');
    expect(saved.panels[0].blockList[0]).toMatchObject(block);
    fireEvent.click(settings);
    const editor = within(await screen.findByTestId('dashboard-panel-editor'));
    await act(async () => {});
    lookup.mockClear();
    await act(async () => { fireEvent.click(editor.getByTestId('apply')); });
    expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ table: 'SYS.T', tag: 'A' }), undefined);
    expect(read()).toEqual(saved);
});

test('expanding a DEVICE filter keeps the preview and saved chart on the first hour without refreshing its sibling', async () => {
    const tableInfo = [['DEVICE', 5, 0, 1, 0], ['TIME', 6, 0, 2, 16777216], ['VALUE', 20, 0, 3, 0]];
    jest.mocked(getTableInfo).mockResolvedValueOnce({ success: true, data: { rows: tableInfo } } as any);
    const lookup = jest.mocked(fetchBlockTimeMinMax);
    lookup.mockImplementation(async (block, names) => [[0, ((block.useCustom ? names : block.tag) === 'first' ? 10 : 14) * 3600e9]]);
    const { settings, read, second } = await openFirstChartSettings(false, 'Off', { name: 'DEVICE', tableInfo, filter: [{ id: 'device', column: 'DEVICE' }] });
    const saved = read();
    await act(async () => { fireEvent.click(settings); });
    const editor = within(await screen.findByTestId('dashboard-panel-editor'));
    await act(async () => { fireEvent.click(await editor.findByTestId('fold-toggle')); });
    const charts = jest.mocked(getTqlChart);
    charts.mockClear();
    lookup.mockClear();
    await act(async () => { fireEvent.click(editor.getByTestId('apply')); });
    expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ name: 'DEVICE', useCustom: true }), 'first');
    expect(charts.mock.calls.at(-1)?.[0]).toContain("TIME BETWEEN 32400000000000 AND 36000000000000 AND DEVICE in ('first')");
    expect(read()).toEqual(saved);
    charts.mockClear();
    lookup.mockClear();
    await act(async () => { fireEvent.click(editor.getByTestId('save')); });
    expect(read().panels[0].blockList[0]).toMatchObject({ useCustom: true, name: 'DEVICE', filter: [{ column: 'DEVICE', value: 'first', useFilter: true }] });
    expect(read().panels[1]).toEqual(second);
    expect(read().timeRange).toEqual(saved.timeRange);
    expect(lookup).not.toHaveBeenCalled();
    expect(charts).toHaveBeenCalledTimes(1);
    expect(charts.mock.calls[0][0]).toContain("TIME BETWEEN 32400000000000 AND 36000000000000 AND DEVICE in ('first')");
    toast.remove();
});

test.each(['LAST', 'custom TQL'])('deleting the first source updates %s immediately with refresh off', async mode => {
    const fixed = mode === 'custom TQL';
    const timeRange = fixed ? { start: 3600000, end: 7200000, refresh: 'Off' } : { start: 'LAST-1h', end: 'LAST', refresh: 'Off' };
    const tql = { id: 'text', type: 'Tql chart', useCustomTime: true, timeRange: { start: 'last-1h', end: 'last', refresh: 'Off' },
        tqlInfo: { path: 'text.tql', params: [{ name: '$from_ms', value: 'from' }, { name: '$to_ms', value: 'to' }] } };
    const panels = fixed ? [...timePanels(), tql] : timePanels();
    const board = CheckDataCompatibility(JSON.stringify({ id: 'times', type: 'dsh', name: 'times.dsh', path: '/',
        dashboard: { panels, timeRange, syncGroups: [{ id: 'G', name: 'G', panelIds: ['second'] }] } }), 'dsh');
    function Board() {
        const current = useTabBoards()[0];
        return <><output data-testid="board-state">{JSON.stringify(current.dashboard)}</output>
            <Dashboard pInfo={current} pWidth={900} pDragStat={false} pSetIsSaveModal={() => {}} /></>;
    }
    const charts = jest.mocked(getTqlChart).mockClear();
    const scripts = jest.mocked(getTqlScripts).mockClear();
    render(<TabsTestRoot initialBoards={[board]}><Board /></TabsTestRoot>);
    const first = within(await screen.findByTestId('panel-first'));
    const read = () => JSON.parse(screen.getByTestId('board-state').textContent!);
    const before = read();
    const textPanel = fixed ? within(screen.getByTestId('panel-text')).getByTestId('chart') : null;
    const siblingQuery = () => charts.mock.calls.find(([query]) => query.includes("NAME in ('second')"))?.[0];
    expect(siblingQuery()).toContain(fixed ? 'TIME BETWEEN 3600000000000 AND 7200000000000' : 'TIME BETWEEN 32400000000000 AND 36000000000000');
    if (fixed) expect(scripts.mock.calls.at(-1)?.[0]).toBe('text.tql?from=32400000&to=36000000');
    charts.mockClear();
    scripts.mockClear();
    fireEvent.click(first.getByTestId('menu-trigger'));
    fireEvent.click(await screen.findByTestId('delete'));
    await act(async () => { fireEvent.click(await screen.findByTestId('confirm')); });
    expect(read()).toEqual({ ...before, panels: before.panels.slice(1) });
    if (fixed) {
        expect(scripts).toHaveBeenCalledTimes(1);
        expect(scripts.mock.calls[0][0]).toBe('text.tql?from=46800000&to=50400000');
        expect(textPanel).toBeInTheDocument();
        expect(charts).not.toHaveBeenCalled();
    } else {
        expect(siblingQuery()).toContain('TIME BETWEEN 46800000000000 AND 50400000000000');
    }
});

test.each(['apply', 'same', 'reset', 'cancel', 'left first', 'right first', 'left fails', 'twice'])(
    'the last distance choice wins while creating the first panel (%s)', async mode => {
        const rows = [['NAME', 5, 0, 1, 0], ['OD', 20, 0, 2, 16777216], ['VALUE', 20, 0, 3, 0]];
        const range = { start: 'last-10', end: 'last' };
        const read = renderTimeBoard([], 'Off', [], range, { start: 'now-1h', end: 'now' });
        const before = read();
        mockChartTables();
        jest.mocked(getTableInfo).mockResolvedValueOnce({ success: true, data: { rows } } as any);
        fireEvent.click(await screen.findByTestId('new-panel'));
        const editor = within(await screen.findByTestId('dashboard-panel-editor'));
        fireEvent.change(await editor.findByTestId('tag'), { target: { value: 'new' } });
        const chip = await editor.findByTestId('distance-edit');
        await act(async () => {});
        const bounds = jest.mocked(fetchBlockTimeMinMax).mockImplementation(async () => [[7, 92]]);
        async function shift(button: string) {
            let finish!: (failed?: boolean) => void;
            bounds.mockImplementationOnce(() => new Promise(resolve => { finish = failed => resolve(failed ? [] : [[7, 92]]); }));
            await act(async () => { fireEvent.click(within(chip).getByTestId(button)); });
            return (failed?: boolean) => act(async () => { finish(failed); });
        }
        const right = await shift('shift-forward');
        const moved = { start: 87, end: 97 };
        if (['apply', 'same', 'reset', 'cancel'].includes(mode)) {
            await act(async () => { fireEvent.click(chip); });
            if (mode === 'apply') {
                fireEvent.change(screen.getByTestId('from-input'), { target: { value: '10' } });
                fireEvent.change(screen.getByTestId('to-input'), { target: { value: '20' } });
            }
            const button = mode === 'reset' || mode === 'cancel' ? mode : 'apply';
            fireEvent.click(screen.getByTestId(button + '-button'));
            const selected = mode === 'apply' ? { start: 10, end: 20 } : mode === 'reset' ? { start: '', end: '' } : range;
            expect(read().distanceRange).toEqual(selected);
            await right();
            expect(read().distanceRange).toEqual(mode === 'cancel' ? moved : selected);
        } else {
            const last = await shift(mode === 'twice' ? 'shift-forward' : 'shift-backward');
            if (mode === 'right first') {
                await right();
                expect(read().distanceRange).toEqual(range);
                await last();
            } else {
                await last(mode === 'left fails');
                await right();
            }
            expect(read().distanceRange).toEqual(mode === 'left fails' ? range : mode === 'twice' ? moved : { start: 77, end: 87 });
        }
        expect(read().panels).toEqual(before.panels);
        expect(read().timeRange).toEqual(before.timeRange);
    }
);

test.each(['unchanged', 'alias', 'title', 'discard', 'axis', 'filter SQL', 'table', 'tag'])(
    'an in-flight distance shift follows the query after a draft edit (%s)', async mode => {
        const tableInfo = [['NAME', 5, 0, 1, 0], ['OD', 20, 0, 2, 16777216], ['VALUE', 20, 0, 3, 0], ['RECORDED', 6, 0, 4, 0]];
        const [, panel] = timePanels();
        const block = { ...panel.blockList[0], tableInfo, time: 'OD', timeType: 20, timeBaseTime: true,
            useCustom: mode === 'filter SQL', filter: [{ id: 'tag', column: 'NAME', operator: 'in', value: 'second',
                useFilter: true, useTyping: true, typingValue: "NAME in ('second')" }] };
        const range = { start: 'last-10', end: 'last' };
        const read = renderTimeBoard([{ ...panel, blockList: [block] }], 'Off', [], range, { start: 'now-1h', end: 'now' });
        const before = read();
        mockChartTables();
        jest.mocked(getTableInfo).mockResolvedValueOnce({ success: true, data: { rows: tableInfo } } as any);
        fireEvent.click(within(await screen.findByTestId('panel-second')).getByTestId('menu-trigger'));
        fireEvent.click(await screen.findByTestId('setting'));
        const editor = within(await screen.findByTestId('dashboard-panel-editor'));
        const chip = await editor.findByTestId('distance-edit');
        await act(async () => {});
        let finish!: () => void;
        const extent = jest.mocked(fetchBlockTimeMinMax).mockClear().mockImplementationOnce(() =>
            new Promise(resolve => { finish = () => resolve([[7, 92]]); }));
        await act(async () => { fireEvent.click(within(chip).getByTestId('shift-forward')); });
        expect(extent).toHaveBeenCalledTimes(1);
        expect(extent.mock.calls[0][0]).toMatchObject({ time: 'OD', tag: 'second' });
        const change = (field: string, value: string) => fireEvent.change(editor.getByTestId(field), { target: { value } });
        if (mode === 'discard') fireEvent.click(editor.getByTestId('discard'));
        if (mode === 'alias' || mode === 'title' || mode === 'tag') change(mode, 'changed');
        if (mode === 'axis') change('time-field', 'RECORDED');
        if (mode === 'filter SQL') change('typing-value', "NAME in ('third')");
        if (mode === 'table') {
            change('table', 'OTHER');
            fireEvent.blur(editor.getByTestId('table'));
        }
        await act(async () => finish());
        const same = ['unchanged', 'alias', 'title'].includes(mode);
        expect(read().distanceRange).toEqual(same ? { start: 87, end: 97 } : range);
        expect(read().panels).toEqual(before.panels);
        expect(read().timeRange).toEqual(before.timeRange);
    }
);

test.each(['board', 'second', 'variable', 'create', 'fixed', 'discard', 'axis change', 'unchanged'])(
    'distance arrows use the live source and ignore obsolete responses (%s)', async mode => {
        const tableInfo = [['NAME', 5, 0, 1, 0], ['OD', 20, 0, 2, 16777216], ['VALUE', 20, 0, 3, 0], ['RECORDED', 6, 0, 4, 0]];
        const use = { id: 'choice', type: 'CSV', value: 'OD' };
        const vars = [{ id: 'axis', type: 'SELECT', label: 'Axis', key: '{{axis}}', use, valueList: [use] }];
        const panels = timePanels().map(panel => {
            const distance = panel.id === 'first' || mode !== 'variable';
            return { ...panel, blockList: [{ ...panel.blockList[0], tableInfo, time: distance ? 'OD' : 'RECORDED',
                timeType: distance ? 20 : 6, timeBaseTime: distance }] };
        });
        const extent = jest.mocked(fetchBlockTimeMinMax).mockImplementation(async block => block.tag === 'first' ? [[1007, 1092]] : [[7, 92]]);
        const range = mode === 'fixed' ? { start: '10', end: '20' } : { start: 'last-10', end: 'last' };
        const read = renderTimeBoard(panels, 'Off', vars, range, { start: 'now-1h', end: 'now' });
        const before = read();
        let scope: ReturnType<typeof within> = screen;
        if (mode !== 'board') {
            mockChartTables();
            jest.mocked(getTableInfo).mockResolvedValueOnce({ success: true, data: { rows: tableInfo } } as any);
            if (mode === 'create') fireEvent.click(await screen.findByTestId('new-panel'));
            else {
                fireEvent.click(within(await screen.findByTestId('panel-second')).getByTestId('menu-trigger'));
                fireEvent.click(await screen.findByTestId('setting'));
            }
            const editor = within(await screen.findByTestId('dashboard-panel-editor'));
            const field = await editor.findByTestId('time-field');
            await act(async () => {});
            if (mode === 'variable') fireEvent.change(field, { target: { value: '{{axis}}' } });
            if (mode === 'create') fireEvent.change(editor.getByTestId('tag'), { target: { value: 'new' } });
            scope = editor;
        }
        const chip = await scope.findByTestId('distance-edit');
        extent.mockClear();
        const deferred = ['discard', 'axis change', 'unchanged'].includes(mode);
        let finish!: () => void;
        if (deferred) extent.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve([[7, 92]]); }));
        await act(async () => { fireEvent.click(within(chip).getByTestId('shift-forward')); });
        if (mode === 'discard') fireEvent.click(scope.getByTestId('discard'));
        if (mode === 'axis change') fireEvent.change(scope.getByTestId('time-field'), { target: { value: 'RECORDED' } });
        if (deferred) await act(async () => finish());
        const expected = mode === 'board' ? { start: 1087, end: 1097 } : mode === 'fixed' ? { start: 15, end: 25 }
            : mode === 'discard' || mode === 'axis change' ? range : { start: 87, end: 97 };
        expect(read().distanceRange).toEqual(expected);
        expect(read().panels).toEqual(before.panels);
        expect(read().timeRange).toEqual(before.timeRange);
        expect(extent).toHaveBeenCalledTimes(mode === 'fixed' ? 0 : 1);
        if (mode !== 'fixed') expect(extent.mock.calls[0][0]).toMatchObject({
            time: 'OD', tag: mode === 'board' ? 'first' : mode === 'create' ? 'new' : 'second',
        });
    }
);
