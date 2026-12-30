import { StrictMode } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { RecoilRoot } from 'recoil';
import request from '@/api/core';
import { invalidateRequestSession } from '@/api/core/requestSession';
import { getFiles } from '@/api/repository/fileTree';
import * as repository from '@/api/repository/api';
import * as downloader from '@/utils/sqlOriginDataDownloader';
import { __resetCurrentDatabaseResolver } from '@/api/repository/currentDatabase';
import { __resetCurrentDatabaseResolver as resetPublic } from '@/public-dashboard/api/repository/currentDatabase';
import { resetCurrentDatabase, setCurrentDatabase } from '@/utils/currentDatabaseState';
import { CheckDataCompatibility } from '@/utils/CheckDataCompatibility';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import Dashboard from '@/components/dashboard';
import DashboardView from '@/view/Dashboard/DashboardView';
import { Routes as AppRoutes } from '@/Routes';
import { REGISTRY_COMPLETION } from '@/extensions/registry';
import { requestRegistry } from '@/extensions/registryQuery';
import { enterFullTyping } from '@/utils/fullTypingDateBin';
import { DashboardChartCodeParser } from '@/utils/DashboardChartCodeParser';
import { projectSeries } from '@/utils/dashboardTypes/seriesSlot';
import PublicApp from '@/public-dashboard/PublicApp';
import Main from '@/components/dashboard/panels/Panel';
import Public from '@/public-dashboard/components/panels/Panel';
import { ChartRequestSchedule } from '@/components/dashboard/panelTypes/chartPipeline/chartRequestSchedule';
import { useChartRefresh } from '@/components/dashboard/panelTypes/chartPipeline/useChartRefresh';
import { usePanelExportRange } from '@/components/dashboard/panels/usePanelExportRange';
import { BoardTimeContext, TimeGroup } from './boardContext';
import { BoardClockContext, createBoardClockStore } from './boardClockStore';
import { boardNeedsRollup, createRollupLoader, createVersionProbe, needsRollup, usePanelRollup } from './boardStartup';
import { readRollupSnapshot } from './rollupTables';
import { pickBlockNameFilterValue } from '@/utils/dashboardTimeMinMax';
import { getRollupMatch } from './rollupMatch';
import { resolvePanelRange } from './panelRange';
import { resolvePanelInterval, resolvePanelStructure, exportSeries } from '@/utils/dashboardExport';

jest.mock('@/api/core', () => jest.fn());
jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn() }));
jest.mock('@/hooks/useShareAvailability', () => ({ useShareAvailability: () => true }));
jest.mock('@/extensions/registryQuery', () => ({ requestRegistry: jest.fn(async () => ({})) }));
jest.mock('@/extensions/moduleLoader', () => ({
    loadExtensionModule: async (url: string) => ({ status: 'loaded', url, definition: { View: () => <div>ReadyPublished</div> } }),
}));
jest.mock('@/components/worksheet/Markdown', () => ({ Markdown: () => null }));
jest.mock('@/public-dashboard/components/worksheet/Markdown', () => ({ Markdown: () => null }));
jest.mock('@/components/tql/ShowVisualization', () => ({ ShowVisualization: ({ pData }: any) => pData ? <output data-testid="paint">{pData.chartID}</output> : null }));

const hour = 3600000;
const block = { id: 'b', type: 'tag', table: 'SYS.C2SENSOR', time: 'TIME', timeType: 6, name: 'NAME', tag: 'A', value: 'VALUE',
    aggregator: 'avg', diff: 'none', tableInfo: [['NAME', 5], ['TIME', 6], ['VALUE', 20]], filter: [], values: [] };
const line = { id: 'line', title: 'Line', type: 'Line', x: 0, y: 0, w: 6, h: 7, blockList: [block],
    isAxisInterval: true, axisInterval: { IntervalType: 'min', IntervalValue: 1 }, timeRange: { refresh: 'Off' } };
const file = (timeRange: object = { start: hour, end: 3 * hour }, panels: object[] = [line]) => JSON.stringify({
    id: 'board', name: 'start.dsh', path: '/', type: 'dsh',
    dashboard: { title: 'Startup', timeRange: { refresh: 'Off', ...timeRange }, panels, variables: [] },
});
const ok = (rows: unknown[][]) => ({ success: true, data: { rows } });
const catalogue = ok([[1, 'FACTORY', 'ACTIVE', 'READ_WRITE', 1, 1]]);
const metadata = ok([['SYS', 'FACTORY.C2SENSOR', 60000, 'VALUE', 1]]);
const failure = { status: 500, data: { success: false, reason: 'temporary outage' } };
const originalFetch = global.fetch;

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => { resolve = done; });
    return { resolve, promise };
}

function transport(raw: string) {
    const db = jest.fn(async (): Promise<any> => catalogue);
    const rollup = jest.fn(async (): Promise<any> => metadata);
    const extent = jest.fn<Promise<any>, [string]>().mockResolvedValue(ok([[0, 10 * hour * 1e6]]));
    const charts = jest.fn<Promise<any>, [string]>().mockResolvedValue({ chartID: 'drawn', jsCodeAssets: ['/drawn.js'] });
    const version = jest.fn(async () => ok([[1]]));
    const answer = async (url: string, body?: string) => {
        const sql = decodeURIComponent(url);
        if (sql.includes('V$DATABASES')) return db();
        if (/count\(DATABASE_ID\)/i.test(sql)) return version();
        if (/v\$rollup/i.test(sql)) return rollup();
        if (/min\(/i.test(sql)) return extent(sql);
        if (body?.includes('CHART(')) return { status: 200, data: await charts(body) };
        return ok([]);
    };
    (getFiles as jest.Mock).mockResolvedValue(raw);
    (request as unknown as jest.Mock).mockImplementation(({ url, data }) => answer(url, data));
    global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
        if (url.startsWith('/db/tql/')) return { ok: true, text: async () => raw };
        const result: any = await answer(url, init?.body as string);
        const status = result.status ?? 200;
        return { ok: status === 200, status, headers: new Map(), json: async () => result.status ? result.data : result,
            text: async () => JSON.stringify(result.data) };
    }) as any;
    return { db, rollup, extent, charts, version };
}
function mount(surface: string, raw: string) {
    if (surface === 'editor') {
        const board = CheckDataCompatibility(raw, 'dsh');
        return render(<TabsTestRoot initialBoards={[board]}><Dashboard pInfo={board} pWidth={900} /></TabsTestRoot>);
    }
    return render(<MemoryRouter initialEntries={['/start.dsh']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        {surface === 'public' ? <PublicApp /> : <RecoilRoot><Routes><Route path="/*" element={<DashboardView />} /></Routes></RecoilRoot>}
    </MemoryRouter>);
}
afterEach(() => {
    global.fetch = originalFetch;
    __resetCurrentDatabaseResolver();
    resetPublic();
    resetCurrentDatabase();
    localStorage.clear();
    jest.restoreAllMocks();
    jest.useRealTimers();
});
const flush = () => act(async () => {});
const refresh = () => act(async () => { fireEvent.click(screen.getByTestId('refresh')); });

test('#10 the late measurement replaces a provisional B selection exactly once for chart and export', async () => {
    jest.useFakeTimers({ now: 18 * hour });
    const store = createBoardClockStore();
    const slow = deferred<{ min: number; max: number }>();
    const starts: number[] = [];
    const measured = (end: number) => ({ min: 0, max: end * hour });
    function Chart() {
        const { range, onQuerySuccess } = usePanelExportRange(line, store.read().frame.shown, true);
        const plan = useChartRefresh({
            panel: line, dashboard: {}, group: null, rollup: usePanelRollup(line, []), variableId: 'board',
            visible: true, error: false, header: true, nonVisual: false, parentWidth: 900,
            start: async () => {
                const end = Number(plan.query!.end);
                starts.push(end / hour);
                onQuerySuccess?.({ start: Number(plan.query!.start), end });
            },
        });
        return <output data-testid="export">{range && range.end / hour}</output>;
    }
    const scene = () => <BoardClockContext.Provider value={store.read()}><Chart /></BoardClockContext.Provider>;
    await store.resolve('last-1h', 'last', Promise.resolve(measured(10)), 'range', undefined, 'A');
    const view = render(scene());
    const pending = store.resolve('last-1h', 'last', slow.promise, 'source', undefined, 'B');
    view.rerender(scene());
    jest.advanceTimersByTime(30000);
    await store.resolve('last-1h', 'last', Promise.resolve('empty'), 'autoRefresh', undefined, 'B');
    view.rerender(scene());
    expect(screen.getByTestId('export')).toHaveTextContent('18');
    slow.resolve(measured(14));
    await pending;
    view.rerender(scene());
    view.rerender(scene());
    expect(starts).toEqual([10, 18, 14]);
    expect(screen.getByTestId('export')).toHaveTextContent('14');
});

test('storage quota cannot turn a proven rollup version into a loader failure', async () => {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    const probe = createVersionProbe(async () => ({ svrState: true, svrData: { rows: [[1]] } }));
    const loader = createRollupLoader(probe, async version => ({ version, db: 'FACTORY', tables: [] }));
    expect(loader.read()).toEqual({ kind: 'idle' });
    expect(await loader.load()).toMatchObject({ kind: 'ready', snapshot: { version: 'RECENT' } });
});

test('an unreadable panel cannot interrupt the rollup check for the next panel', () => {
    const broken = [null, { ...line, blockList: [null] }, { ...line, blockList: [{ ...block, tableInfo: null }] }];
    expect(boardNeedsRollup(broken)).toBe(false);
    expect(boardNeedsRollup([...broken, line])).toBe(true);
});

describe.each(['public', 'view'])('%s rollup ownership', surface => {
    test.each(['version', 'db', 'rollup'] as const)('a login switch while waiting for %s only stops authenticated boards', async stage => {
        invalidateRequestSession();
        const raw = file();
        const api = transport(raw);
        const pending = deferred<ReturnType<typeof ok>>();
        api[stage].mockImplementationOnce(() => pending.promise);
        mount(surface, raw);
        await flush();
        expect(api[stage]).toHaveBeenCalledTimes(1);
        expect(api.charts).not.toHaveBeenCalled();
        invalidateRequestSession();
        await act(async () => pending.resolve({ version: ok([[1]]), db: catalogue, rollup: metadata }[stage]));
        if (surface === 'public') {
            expect(api.charts).toHaveBeenCalledTimes(1);
            expect(api.charts.mock.calls[0][0]).toContain('ROLLUP(');
            expect(screen.queryByTestId('rollup-error')).toBeNull();
        } else {
            expect(api.charts).not.toHaveBeenCalled();
            expect(screen.getByTestId('rollup-error')).toHaveTextContent('Login session changed.');
        }
    });
});

describe.each(['editor', 'view', 'public'])('%s board startup', surface => {
    test.each([
        { ...line, type: 'Tql chart', tqlInfo: { path: 'text.tql', params: [] } },
        { ...line, blockList: [{ ...block, aggregator: 'value' }] },
    ])('skips rollup metadata on open and manual refresh for $type', async panel => {
        const raw = file(undefined, [panel]);
        const api = transport(raw);
        mount(surface, raw);
        await flush();
        expect(screen.getByTestId('panel-line')).toBeInTheDocument();
        await refresh();
        expect(api.version).not.toHaveBeenCalled();
        expect(api.db).not.toHaveBeenCalled();
        expect(api.rollup).not.toHaveBeenCalled();
        if (panel.type === 'Line') expect(api.charts).toHaveBeenCalledTimes(2);
    });

    test('uses the one-minute interval in the requested table and JSON key', async () => {
        const raw = file(undefined, [{ ...line, blockList: [{ ...block, table: 'SYS.SENSOR_{{period}}', jsonKey: 'metrics.{{period}}' }] }]);
        const api = transport(raw);
        mount(surface, raw);
        await flush();
        expect(api.charts).toHaveBeenCalledTimes(1);
        const [{ query }] = readQueries(chartBlock(api.charts.mock.calls[0][0]));
        expect(query).toContain('SYS.SENSOR_1m');
        expect(query).toContain('$[metrics][1m]');
    });

    test('measures first to last on a custom distance table once', async () => {
        const distance = { ...block, customTable: true, table: 'SYS.TRIPS', time: 'DIST', tag: 'TRUCK1', timeType: 20,
            tableInfo: [['NAME', 5], ['DIST', 20, 8, 3, 16777216], ['VALUE', 20]] };
        const raw = file(undefined, [{ ...line, useCustomDistance: true, distanceRange: { start: 'first', end: 'last' }, blockList: [distance] }]);
        const api = transport(raw);
        api.extent.mockResolvedValue(ok([[10, 42]]));
        mount(surface, raw);
        await flush();
        expect(api.extent).toHaveBeenCalledTimes(1);
        expect(api.extent.mock.calls[0][0]).toContain("from SYS.V$TRIPS_STAT where name in ('TRUCK1')");
        expect(api.charts.mock.calls[0][0]).toContain('DIST BETWEEN 10 AND 42');
        expect(api.rollup).not.toHaveBeenCalled();
    });
});

test.each(['CHART', 'DATA(JSON)', 'DATA(CSV)', 'download'])('the editor sends a resolved table and JSON path to %s', async output => {
    const raw = file(undefined, [{ ...line, blockList: [{ ...block, table: 'SYS.SENSOR_{{period_value}}', jsonKey: 'metrics.{{period}}' }] }]);
    transport(raw);
    const download = jest.spyOn(downloader, 'sqlOriginDataDownloader').mockImplementation(() => {});
    const write = jest.spyOn(repository, 'postFileList').mockResolvedValue({ success: true } as any);
    jest.spyOn(repository, 'getFileList').mockResolvedValue({ success: true, data: { children: [] } } as any);
    (getFiles as jest.Mock).mockResolvedValue({ success: true, data: { isDir: true, children: [] } });
    mount('editor', raw);
    await flush();
    fireEvent.click(within(screen.getByTestId('panel-line')).getByTestId('menu-trigger'));
    await act(async () => { fireEvent.click(screen.getByTestId(output === 'download' ? 'download-data' : 'save-to-tql')); });
    if (output !== 'download') {
        if (output !== 'CHART') {
            fireEvent.click(screen.getByTestId('output'));
            fireEvent.click(within(await screen.findByTestId('dashboard-save-tql-output-menu')).getByText(output));
        }
        await act(async () => { fireEvent.click(screen.getByTestId('ok')); });
        expect(write).toHaveBeenCalledTimes(1);
    }
    const script = output === 'download' ? new URL(download.mock.calls[0][0]).searchParams.get('$') : write.mock.calls[0][0];
    expect(script).toContain('SYS.SENSOR_1 ');
    expect(script).toContain('$[metrics][1m]');
});

test('a new average preview on an empty editor board loads rollup on demand', async () => {
    const raw = file(undefined, []);
    const api = transport(raw);
    const pending = deferred<typeof metadata>();
    api.rollup.mockImplementationOnce(() => pending.promise);
    jest.spyOn(repository, 'getTableList').mockResolvedValue({ success: true, data: {
        columns: ['DB_NAME', 'USER_NAME', 'TABLE_ID', 'TABLE_NAME', 'TYPE', 'FLAG', 'DB_ID'],
        rows: [['FACTORY', 'SYS', 1, 'C2SENSOR', 6, 0, 1]],
    } } as any);
    jest.spyOn(repository, 'getTableInfo').mockResolvedValue(ok([['NAME', 5, 0, 1, 0], ['TIME', 6, 0, 2, 16777216], ['VALUE', 20, 0, 3, 0]]) as any);
    mount('editor', raw);
    await flush();
    expect(api.rollup).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByTestId('new-panel')); });
    fireEvent.change(await screen.findByTestId('tag'), { target: { value: 'A' } });
    await act(async () => { fireEvent.click(screen.getByTestId('apply')); });
    expect(api.rollup).toHaveBeenCalledTimes(1);
    expect(api.charts).not.toHaveBeenCalled();
    await act(async () => pending.resolve(metadata));
    expect(api.charts).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('paint')).toHaveTextContent('drawn');
});

test.each(['editor', 'view', 'public'])('%s launches once with immutable rollup SQL and no fixed-window MIN/MAX (#11)', async surface => {
    const raw = file();
    const api = transport(raw);
    const pending = deferred<any>();
    api.rollup.mockImplementationOnce(() => pending.promise);
    mount(surface, raw);
    await flush();
    expect(screen.getByTestId('panel-line')).toBeInTheDocument();
    expect(api.charts).not.toHaveBeenCalled();
    expect(api.rollup).toHaveBeenCalledTimes(1);
    expect(api.extent).not.toHaveBeenCalled();
    localStorage.removeItem('V$ROLLUP_VER');
    setCurrentDatabase({ name: 'OTHER', id: '2' });
    await act(async () => pending.resolve(metadata));
    expect(api.charts).toHaveBeenCalledTimes(1);
    expect(api.charts.mock.calls[0][0]).toContain('ROLLUP(');
    api.rollup.mockResolvedValueOnce(ok([]));
    await refresh();
    expect(api.rollup).toHaveBeenCalledTimes(2);
    expect(api.charts).toHaveBeenCalledTimes(2);
    expect(api.charts.mock.calls[1][0]).toContain('DATE_BIN(');
    expect(api.charts.mock.calls[1][0]).not.toContain('ROLLUP(');
    expect(api.db).toHaveBeenCalledTimes(1);
    expect(api.extent).not.toHaveBeenCalled();
});

test.each(['view', 'public'])('%s retries only the failed DB or rollup stage, also after paint', async surface => {
    const raw = file();
    const api = transport(raw);
    api.db.mockResolvedValueOnce(failure);
    mount(surface, raw);
    await flush();
    expect(screen.getByTestId('rollup-error')).toHaveTextContent('temporary outage');
    expect(api.rollup).not.toHaveBeenCalled();
    expect(api.charts).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /retry/i })); });
    expect(api.db).toHaveBeenCalledTimes(2);
    expect(api.charts).toHaveBeenCalledTimes(1);
    api.rollup.mockResolvedValueOnce(failure);
    await refresh();
    expect(screen.getByTestId('rollup-error')).toHaveTextContent('temporary outage');
    expect(screen.getByTestId('paint')).toHaveTextContent('drawn');
    expect(api.charts).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /retry/i })); });
    expect(api.db).toHaveBeenCalledTimes(2);
    expect(api.rollup).toHaveBeenCalledTimes(3);
    expect(api.charts).toHaveBeenCalledTimes(2);
});

test.each([true, false])('manual refresh waits for both gates, time first = %s', async timeFirst => {
    const raw = file({ start: 'last-1h', end: 'last' });
    const api = transport(raw);
    const initial = deferred<any>();
    api.extent.mockImplementationOnce(() => initial.promise);
    mount('editor', raw);
    await flush();
    expect(screen.getByTestId('dashboard-board')).toBeInTheDocument();
    expect(api.rollup).toHaveBeenCalledTimes(1);
    expect(api.charts).not.toHaveBeenCalled();
    await act(async () => initial.resolve(ok([[0, 10 * hour * 1e6]])));
    const time = deferred<any>();
    const tables = deferred<any>();
    api.extent.mockImplementationOnce(() => time.promise);
    api.rollup.mockImplementationOnce(() => tables.promise);
    const resolveTime = () => time.resolve(ok([[0, 14 * hour * 1e6]]));
    const resolveTables = () => tables.resolve(metadata);
    await refresh();
    await act(async () => (timeFirst ? resolveTime() : resolveTables()));
    expect(api.charts).toHaveBeenCalledTimes(1);
    await act(async () => (timeFirst ? resolveTables() : resolveTime()));
    expect(api.charts).toHaveBeenCalledTimes(2);
    expect(api.charts.mock.calls[1][0]).toContain(String(14 * hour * 1e6));
});

test('transient capability failure retries, a confirmed missing column is cached and concurrent retries share a load', async () => {
    const probe = jest.fn().mockResolvedValueOnce({ status: 500, svrState: false, svrReason: 'temporary' })
        .mockResolvedValue({ status: 500, svrState: false, svrReason: 'MACHCLI-ERR-2056, Column name (DATABASE_ID) not found.' });
    const db = { id: '-1', name: 'MACHBASEDB' };
    const tables = jest.fn(async (version: string) => readRollupSnapshot(ok([['SYS', 'T', 60, 'VALUE', 1]]), version, db));
    const loader = createRollupLoader(createVersionProbe(probe), tables);
    expect(await loader.load()).toEqual({ kind: 'failed', reason: 'temporary' });
    expect(localStorage.getItem('V$ROLLUP_VER')).toBeNull();
    const retry = loader.load();
    expect(loader.load()).toBe(retry);
    const state = await retry;
    expect(state.kind).toBe('ready');
    if (state.kind !== 'ready') throw Error('expected rollup snapshot');
    localStorage.removeItem('V$ROLLUP_VER');
    expect(getRollupMatch(state.snapshot, 'T', 60, 'VALUE')?.extType).toBe(1);
    expect(Object.isFrozen(state.snapshot.tables)).toBe(true);
    expect(tables).toHaveBeenCalledTimes(1);
    await loader.load();
    expect(probe).toHaveBeenCalledTimes(2);
});

test.each([['main', Main], ['public', Public]] as const)('%s hidden return and group exit into preview revoke stale work', async (_, Chart) => {
    const raw = file();
    const api = transport(raw);
    const late = deferred<any>();
    api.charts.mockImplementationOnce(() => late.promise);
    const starts = jest.spyOn(ChartRequestSchedule.prototype, 'start');
    const board = CheckDataCompatibility(raw, 'dsh');
    const channel = new TimeGroup();
    channel.setRange({ start: hour, end: 3 * hour });
    const store = createBoardClockStore();
    const pending = store.resolve(10, 20, Promise.resolve(undefined));
    const preview = store.read();
    await pending;
    expect(preview.frame.kind).toBe('preview');
    const publish = jest.fn();
    const scene = (visible: boolean, grouped: boolean) => <StrictMode><RecoilRoot>
        <BoardClockContext.Provider value={preview}>
            <BoardTimeContext.Provider value={new Map(grouped ? [['line', { channel }]] : [])}>
                <Chart pPanelInfo={board.dashboard.panels[0]} pBoardInfo={board} pChartVariableId="board" pParentWidth={900}
                    pIsActiveTab={visible} pModifyState={{ state: false }} onQuerySuccess={publish} />
            </BoardTimeContext.Provider>
        </BoardClockContext.Provider>
    </RecoilRoot></StrictMode>;
    const view = render(scene(false, true));
    expect(starts).not.toHaveBeenCalled();
    view.rerender(scene(true, true));
    expect(starts.mock.calls).toEqual([[false]]);
    expect(channel.seekListeners.size).toBe(1);
    view.rerender(scene(true, false));
    expect(channel.seekListeners.size).toBe(0);
    await act(async () => late.resolve({ chartID: 'late', jsCodeAssets: ['/late.js'] }));
    expect(starts.mock.calls).toEqual([[false]]);
    expect(screen.queryByTestId('paint')).toBeNull();
    expect(publish).not.toHaveBeenCalled();
});

test('a dynamic joined predicate cannot pin the clock (#5), auto and manual failures keep the same window (#2/#9), empty B releases it (#10)', async () => {
    const filter = ['A', 'B'].map(value => ({ value, column: 'NAME', operator: 'in', useFilter: true }));
    expect(pickBlockNameFilterValue({ ...block, useCustom: true, filter }, ["A','B"])).toBeUndefined();
    const store = createBoardClockStore();
    await store.resolve('last-1h', 'last', Promise.resolve({ min: 0, max: 10 * hour }), 'range', undefined, 'A');
    const frame = store.read().frame;
    await store.resolve('last-1h', 'last', Promise.resolve('empty'), 'autoRefresh', undefined, 'A');
    expect(store.read().frame).toBe(frame);
    const manual = jest.fn();
    await store.resolve('last-1h', 'last', Promise.resolve(undefined), 'refresh', manual, 'A');
    expect(store.read().frame.shown).toBe(frame.shown);
    expect(manual).toHaveBeenCalledTimes(1);
    expect(store.read().pulse).toEqual({ auto: 1, force: 1 });
    await store.resolve('last-1h', 'last', Promise.resolve(undefined), 'source', undefined, 'B');
    expect(store.read().frame.kind).toBe('blocked');
    await store.resolve('last-1h', 'last', Promise.resolve('empty'), 'autoRefresh', undefined, 'B');
    expect(store.read().frame.kind).toBe('ready');
    expect(store.read().frame.pick?.id).not.toBe(frame.pick?.id);
});

test.each(['editor', 'view', 'public'])('%s never looks up a custom-time CSV variable as a literal tag', async surface => {
    const custom = { ...line, useCustomTime: true, timeRange: { start: 'last-1h', end: 'last', refresh: 'Off' },
        blockList: [{ ...block, name: 'DEVICE', tag: 'CSV_TAG', tableInfo: [['DEVICE', 5], ...block.tableInfo.slice(1)] }] };
    const board = JSON.parse(file(undefined, [custom]));
    board.dashboard.variables = [{ key: 'CSV_TAG', use: { value: 'SENSOR_B' } }];
    const raw = JSON.stringify(board);
    const api = transport(raw);
    mount(surface, raw);
    await flush();
    expect(api.extent).not.toHaveBeenCalled();
    expect(api.charts).toHaveBeenCalledTimes(1);
    expect(api.charts.mock.calls[0][0]).toContain("DEVICE in ('SENSOR_B')");
});

test.each(['view', 'public'])('%s resolves a private data window and raw distance even when the board is blocked', async surface => {
    const custom = { ...line, id: 'custom', useCustomTime: true, timeRange: { start: 'last-1h', end: 'last', refresh: 'Off' },
        blockList: [{ ...block, table: 'SYS.PRIVATE' }] };
    const distance = { ...line, id: 'distance', useCustomDistance: true, distanceRange: { start: 'first', end: 'last' },
        blockList: [{ ...block, table: 'SYS.ROUTE', time: 'ODOMETER', timeType: 20, timeBaseTime: true,
            tableInfo: [['NAME', 5], ['ODOMETER', 20, 0, 2, 16777216], ['VALUE', 20]] }] };
    const raw = file({ start: 'last-1h', end: 'last' }, [line, custom, distance]);
    const api = transport(raw);
    const initial = deferred<any>();
    api.extent.mockImplementation(async sql => {
        if (sql.includes('C2SENSOR')) return initial.promise;
        if (sql.includes('ROUTE')) return ok([[10.5, 50.5]]);
        return ok([[0, 9 * hour * 1e6]]);
    });
    mount(surface, raw);
    await flush();
    expect(api.charts).toHaveBeenCalledTimes(2);
    const sql = api.charts.mock.calls.map(([text]) => text);
    expect(sql.find(text => text.includes('PRIVATE'))).toContain(String(9 * hour * 1e6));
    expect(sql.find(text => text.includes('ROUTE'))).toContain('10.5');
    await act(async () => initial.resolve(ok([[0, 14 * hour * 1e6]])));
    expect(api.charts).toHaveBeenCalledTimes(3);
    expect(api.charts.mock.calls[2][0]).toContain('C2SENSOR');
});

test.each(['view', 'public'])('%s leaves raw panels running on rollup error', async surface => {
    const raw = file(undefined, [line, { ...line, id: 'direct', blockList: [{ ...block, aggregator: 'value' }] }]);
    const api = transport(raw);
    api.rollup.mockResolvedValueOnce(failure);
    mount(surface, raw);
    await flush();
    expect(screen.getAllByTestId('rollup-error')).toHaveLength(1);
    expect(api.charts).toHaveBeenCalledTimes(1);
    expect(api.charts.mock.calls[0][0]).not.toContain('ROLLUP(');
});

test('neither invalid count responses nor transport failures prove a rollup version', async () => {
    const query = jest.fn().mockRejectedValueOnce(new Error('network'))
        .mockResolvedValueOnce({ svrState: true, svrData: { rows: [] } })
        .mockResolvedValueOnce({ svrState: false, svrReason: 'MACHCLI-ERR-2056, Column name (OTHER) not found.' })
        .mockResolvedValue({ svrState: true, svrData: { rows: [[0]] } });
    const probe = createVersionProbe(query);
    for (let n = 0; n < 3; n++) await expect(probe()).rejects.toThrow();
    expect(localStorage.getItem('V$ROLLUP_VER')).toBeNull();
    await expect(probe()).resolves.toBe('RECENT');
    await expect(probe()).resolves.toBe('RECENT');
    expect(query).toHaveBeenCalledTimes(4);
});

test('a failed reload cannot mutate the earlier snapshot, even when an error carries rows', async () => {
    const db = { id: '1', name: 'FACTORY' };
    const replies = jest.fn().mockResolvedValueOnce(metadata)
        .mockResolvedValueOnce({ ...metadata, status: 500, reason: 'server' })
        .mockResolvedValueOnce({ ...metadata, svrState: false, reason: 'query' })
        .mockResolvedValueOnce(new Error('returned')).mockRejectedValueOnce(new Error('thrown'))
        .mockResolvedValue(ok([]));
    const loader = createRollupLoader(async () => 'RECENT', async version => readRollupSnapshot(await replies(), version, db));
    const ready = await loader.load();
    if (ready.kind !== 'ready') throw Error('expected rollup snapshot');
    for (const reason of ['server', 'query', 'returned', 'thrown']) {
        expect(await loader.load()).toEqual({ kind: 'failed', reason });
        expect(getRollupMatch(ready.snapshot, 'C2SENSOR', 60000, 'VALUE')?.extType).toBe(1);
    }
    const empty = await loader.load();
    expect(empty).toEqual({ kind: 'ready', snapshot: { db: 'FACTORY', version: 'RECENT', tables: [] } });
    expect(empty).not.toBe(ready);
});

test.each(['static', 'preview', 'visual'])('%s respects manual choices and force while only live visual follows first measurement', async mode => {
    const store = createBoardClockStore();
    const start = jest.fn(async () => {});
    const panel = { ...line, type: 'Tql chart' };
    function Chart() {
        useChartRefresh({ panel, dashboard: {}, group: null, rollup: usePanelRollup(panel, []), variableId: 'board',
            visible: true, error: false, header: true, nonVisual: mode === 'static', preview: mode === 'preview', parentWidth: 800, start });
        return null;
    }
    const scene = () => <BoardClockContext.Provider value={store.read()}><Chart /></BoardClockContext.Provider>;
    await store.resolve('last-1h', 'last', Promise.resolve('empty'));
    const view = render(scene());
    const read = () => Promise.resolve({ min: 0, max: 15 * hour });
    await store.resolve('last-1h', 'last', read(), 'autoRefresh');
    view.rerender(scene());
    const count = mode === 'visual' ? 2 : 1;
    expect(start).toHaveBeenCalledTimes(count);
    await store.resolve('last-2h', 'last', read(), 'range');
    view.rerender(scene());
    await store.resolve('last-2h', 'last', read(), 'refresh');
    view.rerender(scene());
    expect(start).toHaveBeenCalledTimes(count + 2);
});

test('a resolved numeric BASETIME chooses the distance range and ignores a leftover time interval before startup', async () => {
    const store = createBoardClockStore();
    await store.resolve(1700000000000, 1700003600000, Promise.resolve(undefined));
    const panel = { ...line, useCustomDistance: true, distanceRange: { start: 1, end: 300 },
        blockList: [{ ...block, customFullTyping: { use: false }, time: '{{axis}}', tableInfo: [...block.tableInfo, ['OD', 20, 0, 0, 0x01000000]] }] };
    const vars = [{ key: '{{axis}}', use: { value: 'OD' } }];
    expect(boardNeedsRollup([null, panel], vars)).toBe(false);
    expect(boardNeedsRollup([null, panel], [{ key: '{{axis}}', use: { value: 'TIME' } }])).toBe(true);
    const resolved = resolvePanelStructure(panel, vars);
    expect(needsRollup(resolved)).toBe(false);
    const plan = resolvePanelRange(resolved, store.read().frame, { start: 0, end: 1 });
    expect(plan).toMatchObject({ axis: 'distance', query: panel.distanceRange });
    const interval = resolvePanelInterval(resolved, 1, 300, 500);
    expect(interval).toEqual({ IntervalType: '', IntervalValue: '' });
    expect(resolvePanelInterval({ ...resolved, isAxisInterval: false }, 1, 300, 500)).toEqual(interval);
    expect(resolvePanelInterval({ ...resolved, type: 'Geomap', chartOptions: { intervalType: 'sec', intervalValue: 7 } }, 1, 300, 500))
        .toEqual({ IntervalType: 'sec', IntervalValue: 7 });
    const { slots } = exportSeries(panel, [], { ...panel.distanceRange, axis: plan.axis, interval }, vars);
    expect(slots[0].query.sql).toContain('OD BETWEEN 1 AND 300');
    expect(slots[0].query.sql).not.toMatch(/FLOOR|ROLLUP/);
    expect(panel.blockList[0].time).toBe('{{axis}}');
});

test.each(['board', 'group', 'fixed'])('%s exports the painted interval after 320 to 500px resize and rejects stale results', async mode => {
    const store = createBoardClockStore();
    const range = { start: 0, end: hour };
    await store.resolve(0, hour, Promise.resolve(undefined));
    const group = new TimeGroup();
    if (mode === 'group') group.setRange(range);
    const panel = { ...line, isAxisInterval: false, useCustomTime: mode === 'fixed', timeRange: range };
    let publish!: (value: any) => void;
    function Read() {
        const exported = usePanelExportRange(panel, store.read().frame.shown, true);
        publish = exported.onQuerySuccess!;
        const plan = resolvePanelRange(panel, store.read().frame, group.range, exported.range);
        return <output data-testid="interval">{JSON.stringify(plan.exportRange)}</output>;
    }
    const scene = () => <BoardClockContext.Provider value={store.read()}><BoardTimeContext.Provider value={new Map([[panel.id, { channel: group }]])}><Read /></BoardTimeContext.Provider></BoardClockContext.Provider>;
    const view = render(scene());
    const read = () => JSON.parse(screen.getByTestId('interval').textContent!);
    for (const width of [320, 500]) {
        const interval = resolvePanelInterval(panel, 0, hour, width);
        act(() => publish({ ...range, interval }));
        expect(read().interval).toEqual(width === 320 ? { IntervalType: 'min', IntervalValue: 1 } : { IntervalType: 'sec', IntervalValue: 30 });
    }
    const stale = publish;
    if (mode === 'group') act(() => group.setRange({ start: 1, end: hour }));
    else await store.resolve(0, hour, Promise.resolve(undefined), 'variables');
    view.rerender(scene());
    act(() => stale({ ...range, interval: { IntervalType: 'min', IntervalValue: 2 } }));
    expect(read()?.interval).toBeUndefined();
});

test.each(['editor', 'view', 'public'])('%s uses a variable distance axis even while rollups are unavailable', async surface => {
    const panel = { ...line, useCustomDistance: true, distanceRange: { start: 1, end: 300 },
        blockList: [{ ...block, time: '{{axis}}', tag: 'X_{{period}}', tableInfo: [...block.tableInfo, ['OD', 20, 0, 0, 0x01000000]] }] };
    const board = JSON.parse(file(undefined, [panel]));
    board.dashboard.variables = [{ key: '{{axis}}', use: { value: 'OD' } }];
    const raw = JSON.stringify(board);
    const api = transport(raw);
    api.rollup.mockResolvedValueOnce(failure);
    mount(surface, raw);
    await flush();
    expect(api.rollup).not.toHaveBeenCalled();
    expect(api.charts).toHaveBeenCalledTimes(1);
    const script = api.charts.mock.calls[0][0];
    expect(script).toContain('OD BETWEEN 1 AND 300');
    expect(script).toContain("NAME in ('X_')");
    expect(script).not.toMatch(/FLOOR\(|ROLLUP\(/);
});

const transform = (value: string, selectedBlockIdxList = [0]) => ({
    id: 'result', alias: 'result', value, valid: true, selectedBlockIdxList, isVisible: true, color: 'gold',
});
const secondBlock = { ...block, id: 'b2', tag: 'B' };
test.each([
    { mode: 'published' }, { mode: 'withdrawn' }, { mode: 'allowed' },
    { mode: 'value', panel: { ...line, blockList: [{ ...block, aggregator: 'value' }] } },
    { mode: 'pie', panel: { ...line, type: 'Pie' } },
    { mode: 'scatter', panel: { ...line, type: 'Adv scatter', blockList: [block, secondBlock], xAxisOptions: [{ useBlockList: [1] }] } },
    { mode: 'transform', panel: { ...line, blockList: [block, secondBlock], transformBlockList: [transform('A+B', [0, 1])] } },
])('public route starts a chart and extension under the browser storage policy ($mode)', async ({ mode, panel = line }) => {
    const extension = { id: 'note', title: 'Note', type: 'Extension', x: 6, y: 0, w: 6, h: 7,
        extension: { installName: 'notes', typeId: 'note', settings: {} } };
    const api = transport(file(undefined, [panel, extension]));
    const module = './note.mjs';
    const record = { apiVersion: 1, published: true, previousAssets: [],
        features: { dashboard: { panels: [{ panelType: 'note', label: 'Note', module }] } },
        assets: { [module]: '/public/.neo-extensions-assets/notes/note.' + 'a'.repeat(64) + '.mjs' } };
    const entries = mode === 'withdrawn' ? [] : [{ installName: 'notes', record }];
    jest.mocked(requestRegistry).mockResolvedValueOnce({ success: true, data: {
        rows: [JSON.stringify({ ok: true, marker: REGISTRY_COMPLETION, entries, diagnostics: [] })],
    } });
    const previous = window.location.href;
    const path = '/web/ui/board/x.dsh';
    const errors = jest.spyOn(console, 'error');
    try {
        window.history.replaceState(null, '', path);
        if (mode !== 'allowed') for (const key of ['localStorage', 'sessionStorage'] as const) {
            jest.spyOn(window, key, 'get').mockImplementation(() => { throw new DOMException('storage policy', 'SecurityError'); });
        }
        render(<MemoryRouter basename="/web/ui" initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <AppRoutes />
        </MemoryRouter>);
        await flush();
        expect(api.charts).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('paint')).toHaveTextContent('drawn');
        expect(screen.getByText(mode === 'withdrawn' ? 'This extension panel is not published.' : 'ReadyPublished')).toBeInTheDocument();
        expect(errors).not.toHaveBeenCalled();
    } finally {
        jest.restoreAllMocks();
        window.history.replaceState(null, '', previous);
    }
});

const chartBlock = (tql: string) => tql.slice(tql.lastIndexOf('chartJSCode({') + 'chartJSCode('.length, tql.lastIndexOf('}') + 1);
const readQueries = (code: string) => JSON.parse(code.match(/let sQuery = (.*);/)![1]);

describe.each(['editor', 'view', 'public'])('%s generated chart', surface => {
    const form = { ...block, alias: '', customFullTyping: { use: false, text: '', dirty: false } };
    test('form and generated SQL quote tags by column type regardless of case', async () => {
        const blockList = ["A'1", 'TAG1', '42'].flatMap(tag => {
            const row = { ...form, id: tag, name: tag === '42' ? 'value' : 'name', tag };
            return [row, { ...row, id: tag + '-sql', customFullTyping: enterFullTyping(row) }];
        });
        const raw = file(undefined, [{ ...line, blockList }]);
        const api = transport(raw);
        mount(surface, raw);
        await flush();
        const queries = readQueries(chartBlock(api.charts.mock.calls[0][0]));
        expect(queries).toHaveLength(6);
        ["name in ('A''1')", "name in ('TAG1')", 'value in (42)'].forEach((clause, i) => {
            expect(queries[2 * i].query).toContain(clause);
            expect(queries[2 * i + 1].query).toContain(clause.replace(' in ', ' IN '));
        });
    });

    test.each([
        ['{{table}}', block.table, { table: '{{table}}' }],
        ['{{table}}', block.table, { table: '{{table}}', tableInfo: [] }],
        ['{{metric}}', block.value, { value: '{{metric}}' }],
    ] as const)('uses the last measured hour after resolving %s in generated SQL (%#)', async (key, value, fields) => {
        const row = { ...form, ...fields, tag: "A'1" };
        const custom = { ...line, useCustomTime: true, timeRange: { start: 'last-1h', end: 'last', refresh: 'Off' },
            blockList: [{ ...row, customFullTyping: enterFullTyping(row) }] };
        const board = JSON.parse(file(undefined, [custom]));
        board.dashboard.variables = [{ key, use: { value } }];
        const raw = JSON.stringify(board);
        const api = transport(raw);
        mount(surface, raw);
        await flush();
        expect(api.extent).toHaveBeenCalledTimes(1);
        expect(api.extent.mock.calls[0][0]).toContain("V$C2SENSOR_STAT where name in ('A''1')");
        expect(api.charts).toHaveBeenCalledTimes(1);
        const [{ query }] = readQueries(chartBlock(api.charts.mock.calls[0][0]));
        expect(query).toContain('VALUE AS VALUE FROM SYS.C2SENSOR');
        expect(query).toContain('BETWEEN FROM_TIMESTAMP(' + 9 * hour * 1e6 + ') AND FROM_TIMESTAMP(' + 10 * hour * 1e6 + ')');
        expect(query).toContain("NAME IN ('A''1')");
    });

    test.each(['full', 'manual', 'stale'])('preserves generated tag lists and manual quotes (%s)', async mode => {
        const row = { ...form, name: 'DEVICE', table: '{{table}}', tag: '{{tag}}', tableInfo: [] };
        const generated = enterFullTyping(row);
        const customFullTyping = { ...generated, dirty: mode === 'manual', text: generated.text + (mode === 'stale' ? ' LIMIT 1' : '') };
        const board = JSON.parse(file(undefined, [{ ...line, blockList: [{ ...row, customFullTyping }] }]));
        board.dashboard.variables = [{ key: '{{table}}', use: { value: block.table } }, { key: '{{tag}}', use: { value: "'A','B'" } }];
        const raw = JSON.stringify(board);
        const api = transport(raw);
        mount(surface, raw);
        await flush();
        expect(api.charts).toHaveBeenCalledTimes(1);
        const [{ query }] = readQueries(chartBlock(api.charts.mock.calls[0][0]));
        expect(query).toContain(block.table);
        expect(query.toLowerCase()).toContain(mode === 'full' ? "device in ('a','b')" : "device in ('''a'',''b''')");
        if (mode === 'stale') expect(query).toContain('LIMIT 1');
    });

    test.each(['{prefix{{x}}suffix}', '{<<TAG\nprefix{{x}}suffix\nTAG}', '`prefix{{x}}suffix`', '`<<TAG\nprefix{{x}}suffix\nTAG`'])(
        'live and saved charts substitute a Transform variable inside %s', async literal => {
            const formula = 'A * (strHasPrefix(' + literal + ', "prefix") ? 2 : 1)';
            const board = JSON.parse(file(undefined, [{ ...line, transformBlockList: [transform(formula)] }]));
            board.dashboard.variables = [{ key: '{{x}}', use: { value: '7' } }];
            const raw = JSON.stringify(board);
            const api = transport(raw);
            mount(surface, raw);
            await flush();
            expect(api.charts).toHaveBeenCalledTimes(1);
            const live = chartBlock(api.charts.mock.calls[0][0]);
            const time = { start: hour, end: 3 * hour, interval: line.axisInterval };
            const { slots } = exportSeries(board.dashboard.panels[0], [], time, board.dashboard.variables);
            const { queries } = projectSeries(slots);
            const saved = DashboardChartCodeParser({}, 'line', queries, '1.0.1', true, line.id, []);
            for (const code of [live, saved]) {
                const result = readQueries(code).find((item: any) => item.alias === 'result');
                expect(result.query).toContain('prefix7suffix');
            }
            expect(readQueries(saved).map((item: any) => item.query)).toEqual(queries.map(item => item.query));
        }
    );
});
