import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { DashboardChartCodeParser } from '@/utils/DashboardChartCodeParser';
import { useChartRequest, type ChartRequestCheck } from '../panelTypes/chartPipeline/useChartRequest';
import { DefaultChartOption, DefaultLineChartOption, DefaultTagTableOption } from '@/utils/eChartHelper';
import { RecoilRoot } from 'recoil';
import { useEffect } from 'react';
import MainChart from '../panels/Panel';
import PublicChart from '@/public-dashboard/components/panels/Panel';
import { BoardTimeGroups } from './BoardTimeGroups';
import { usePanelTime } from './usePanelTime';
import type { ExtensionPanelTime } from '@/extensions/types';

jest.mock('@/components/worksheet/Markdown', () => ({ Markdown: () => null }));
jest.mock('@/public-dashboard/components/worksheet/Markdown', () => ({ Markdown: () => null }));
const mockQuery = jest.fn();
const mockConfig = jest.fn();
const mockChart = {
    setOption: jest.fn(),
    on: jest.fn(), off: jest.fn(),
    getModel: () => ({ getComponent: () => ({ coordinateSystem: { getRect: () => ({ x: 0, width: 20, y: 3, height: 30 }) } }) }),
    convertToPixel: jest.fn((_axis: any, ms: number) => ms / 1000),
};
jest.mock('@/plugin/echartsRuntime', () => ({ ...jest.requireActual('@/plugin/echartsRuntime'), getEcharts: () => ({ getInstanceByDom: () => mockChart }) }));
jest.mock('@/api/repository/machiot', () => ({ getTqlScripts: (...args: any[]) => mockQuery(...args), getTqlChart: (...args: any[]) => mockConfig(...args) }));
jest.mock('@/public-dashboard/api/repository/machiot', () => ({ getTqlScripts: (...args: any[]) => mockQuery(...args), getTqlChart: (...args: any[]) => mockConfig(...args) }));
function MockVisualization({ pData, pOnChartReady, pOnAssetsSettled }: any) {
    useEffect(() => {
        if (!pData.jsCodeAssets?.length) pOnAssetsSettled();
    }, [pData, pOnAssetsSettled]);
    return <div className="chart_container"><div data-testid="visual" id={pData.chartID} ref={node => node?.setAttribute('_echarts_instance_', 'chart')}><img alt="" data-testid="code-asset" onLoad={() => { pOnChartReady?.(); pOnAssetsSettled(); }} onError={pOnAssetsSettled} /></div></div>;
}
jest.mock('@/components/tql/ShowVisualization', () => ({ ShowVisualization: (props: any) => props.pData ? <MockVisualization {...props} /> : null }));

test.each([['main/standalone', MainChart], ['public', PublicChart]] as const)('%s queries the group range and draws repeated seek markers without fetching', async (_surface, Chart) => {
    const panel = { id: 'chart', type: 'Tql chart', theme: 'dark', w: 5, h: 5, blockList: [], chartOptions: {},
        timeRange: { start: 1123, end: 2456, refresh: 'Off' }, useCustomTime: true,
        tqlInfo: { path: 'test.tql', params: [{ name: '$from_ms', value: 'from' }, { name: '$to_ms', value: 'to' }] } };
    mockQuery.mockReset().mockResolvedValue({ status: 200, headers: { 'x-chart-type': 'echarts' }, data: { chartID: 'chart', theme: 'dark' } });
    mockChart.setOption.mockClear();
    mockChart.convertToPixel.mockClear();
    mockChart.on.mockClear();
    let time!: ExtensionPanelTime;
    function Sender() {
        const endpoint = usePanelTime('sender');
        useEffect(() => { time = endpoint!; }, [endpoint]);
        return null;
    }
    const membership = [{ id: 'A', name: 'A', panelIds: ['sender', 'chart'] }];
    const bounds = { min: 5000, max: 10000 };
    const view = (grouped = true, autoRefresh = false, color?: string) => <RecoilRoot><BoardTimeGroups groups={grouped ? membership.map(group => ({ ...group, color })) : []}>
        <Sender /><Chart pIsActiveTab pPanelInfo={panel} pParentWidth={500} pIsHeader pBoardTimeMinMax={autoRefresh ? { ...bounds, autoRefresh } : bounds}
            pChartVariableId="board" pModifyState={{ state: false }} pSetModifyState={jest.fn()} pBoardInfo={{ id: 'board', dashboard: { variables: [] } }} />
    </BoardTimeGroups></RecoilRoot>;
    const { rerender } = render(view());
    await screen.findByTestId('visual');
    expect(mockQuery).toHaveBeenLastCalledWith('test.tql?from=1123&to=2456', expect.any(AbortSignal));
    const initial = mockQuery.mock.calls.length;
    act(() => time.setRange({ start: 3123, end: 6456 }));
    await waitFor(() => expect(mockQuery).toHaveBeenLastCalledWith('test.tql?from=3123&to=6456', expect.any(AbortSignal)));
    expect(mockQuery).toHaveBeenCalledTimes(initial + 1);
    await act(async () => { time.seek(4000); time.seek(4000); });
    expect(mockChart.convertToPixel).toHaveBeenCalledTimes(2);
    const marker = screen.getByTestId('visual').querySelector('[data-time-cursor]')!;
    expect(marker).toHaveStyle({ left: '4px', top: '3px', height: '30px', display: 'block' });
    expect(marker).toHaveStyle({ borderLeftColor: '#f59e0b' });
    rerender(view(true, false, '#009900'));
    expect(marker).toHaveStyle({ borderLeftColor: '#009900', display: 'block' });
    time.seek(4000, { color: '#0000ff' });
    rerender(view(true, false, '#ffaabb'));
    expect(marker).toHaveStyle({ borderLeftColor: '#0000ff' });
    time.seek(4000);
    expect(marker).toHaveStyle({ borderLeftColor: '#ffaabb' });
    time.seek(null);
    expect(marker).toHaveStyle({ display: 'none' });
    time.seek(5000);
    expect(marker).toHaveStyle({ display: 'block', left: '5px' });
    const zoom = mockChart.on.mock.calls.find(([event]) => event === 'datazoom')![1];
    mockChart.convertToPixel.mockReturnValueOnce(40);
    zoom();
    expect(marker).toHaveStyle({ display: 'none' });
    zoom();
    expect(marker).toHaveStyle({ display: 'block' });
    expect(mockChart.setOption).not.toHaveBeenCalled();
    expect(mockQuery).toHaveBeenCalledTimes(initial + 1);

    rerender(view(true, true));
    await waitFor(() => expect(mockQuery).toHaveBeenLastCalledWith('test.tql?from=3123&to=6456', expect.any(AbortSignal)));
    act(() => time.setRange({ start: 1789992001163.125, end: 1789992001163.25 }));
    await waitFor(() => expect(mockQuery).toHaveBeenLastCalledWith('test.tql?from=1789992001163.125&to=1789992001163.25', expect.any(AbortSignal)));
    rerender(view(false));
    await waitFor(() => expect(mockQuery).toHaveBeenLastCalledWith('test.tql?from=1123&to=2456', expect.any(AbortSignal)));
    expect(marker.isConnected).toBe(false);
});

const surfaces = [['main', MainChart], ['public', PublicChart]] as const;
function mountedChart(Chart: typeof MainChart) {
    let endpoint!: ExtensionPanelTime;
    const board = { id: 'B', dashboard: { variables: [] } };
    const window = { min: 1000, max: 2000 };
    const groups = [{ id: 'g', name: 'g', panelIds: ['chart', 'sender'] }];
    const panel = { id: 'chart', type: 'Tql chart', theme: 'dark', w: 4, h: 4, blockList: [], chartOptions: {},
        timeRange: { start: 1000, end: 2000, refresh: '5 seconds' }, useCustomTime: true,
        tqlInfo: { path: 'q.tql', params: [{ name: '$from_ms', value: 'from' }] } };
    mockQuery.mockReset().mockResolvedValue({ status: 200, headers: { 'x-chart-type': 'echarts' }, data: { chartID: 'visual' } });
    function Sender() {
        const time = usePanelTime('sender');
        useEffect(() => { endpoint = time!; }, [time]);
        return null;
    }
    const scene = (width: number) => <RecoilRoot><BoardTimeGroups groups={groups}><Sender />
        <Chart pIsActiveTab pLoopMode pPanelInfo={panel} pParentWidth={width} pChartVariableId="b" pBoardInfo={board}
            pBoardTimeMinMax={window} pModifyState={{ state: false }} pSetModifyState={jest.fn()} />
    </BoardTimeGroups></RecoilRoot>;
    const view = render(scene(600));
    return { resize: () => view.rerender(scene(900)), time: () => endpoint };
}

test.each(surfaces)('%s keeps refreshing every five seconds after a resize and range change', async (_surface, Chart) => {
    jest.useFakeTimers();
    try {
        const chart = mountedChart(Chart);
        await act(async () => {});
        const beforeResize = mockQuery.mock.calls.length;
        chart.resize();
        expect(mockQuery).toHaveBeenCalledTimes(beforeResize);
        await act(async () => chart.time().setRange({ start: 3000, end: 4000 }));
        expect(mockQuery).toHaveBeenLastCalledWith('q.tql?from=3000', expect.any(AbortSignal));
        await act(async () => { jest.advanceTimersByTime(150); });
        expect(mockQuery).toHaveBeenCalledTimes(beforeResize + 2);
        const initial = mockQuery.mock.calls.length;
        for (let tick = 1; tick <= 2; tick++) {
            await act(async () => { jest.advanceTimersByTime(5000); });
            expect(mockQuery).toHaveBeenCalledTimes(initial + tick);
            expect(mockQuery).toHaveBeenLastCalledWith('q.tql?from=3000', expect.any(AbortSignal));
        }
    } finally { jest.useRealTimers(); }
});

test.each(surfaces)('%s disconnects the disappearing chart and restores its cursor on the next chart', async (_surface, Chart) => {
    const originalObserver = global.ResizeObserver;
    const disconnect = jest.fn();
    global.ResizeObserver = jest.fn(() => ({ observe: jest.fn(), unobserve: jest.fn(), disconnect }));
    try {
        const chart = mountedChart(Chart);
        const element = await screen.findByTestId('visual');
        element.style.position = 'absolute';
        await act(async () => chart.time().setRange({ start: 100, end: 250 }));
        await act(async () => chart.time().seek(140));
        expect(element.querySelector('[data-time-cursor]')).not.toBeNull();
        element.style.position = 'fixed';
        mockChart.off.mockClear();
        mockQuery.mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'text/plain' }, data: 'text sink' });
        await act(async () => chart.time().setRange({ start: 110, end: 240 }));
        await screen.findByText('text sink');
        expect(mockChart.off.mock.calls.map(([event]) => event)).toEqual(['datazoom', 'finished']);
        expect(disconnect).toHaveBeenCalledTimes(1);
        expect(element.style.position).toBe('fixed');
        await act(async () => chart.time().setRange({ start: 120, end: 230 }));
        const next = await screen.findByTestId('visual');
        expect(next.querySelector('[data-time-cursor]')).toHaveStyle({ left: '0.14px' });
    } finally { global.ResizeObserver = originalObserver; }
});

test.each(surfaces)('%s ignores an old completion while the new range request is pending', async (_surface, Chart) => {
    jest.useFakeTimers();
    try {
        const chart = mountedChart(Chart);
        await act(async () => {});
        const visual = { status: 200, headers: { 'x-chart-type': 'echarts' }, data: { chartID: 'latest' } };
        let finishOld!: (response: unknown) => void;
        let finishNew!: (response: unknown) => void;
        mockQuery.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }))
            .mockImplementationOnce(() => new Promise(resolve => { finishNew = resolve; }));
        await act(async () => chart.time().setRange({ start: 3000, end: 4000 }));
        await act(async () => chart.time().setRange({ start: 5000, end: 6000 }));
        await act(async () => finishOld({ status: 200, headers: { 'content-type': 'text/plain' }, data: 'obsolete text' }));
        expect(screen.queryByText('obsolete text')).toBeNull();
        const pending = mockQuery.mock.calls.length;
        await act(async () => { jest.advanceTimersByTime(5000); });
        expect(mockQuery).toHaveBeenCalledTimes(pending);
        await act(async () => finishNew(visual));
        await act(async () => { jest.advanceTimersByTime(5000); });
        expect(mockQuery).toHaveBeenCalledTimes(pending + 1);
        expect(mockQuery).toHaveBeenLastCalledWith('q.tql?from=5000', expect.any(AbortSignal));
    } finally { jest.useRealTimers(); }
});

test.each(surfaces)('%s renders a 6.5 second query across five-second board ticks', async (_surface, Chart) => {
    jest.useFakeTimers();
    try {
        mockQuery.mockReset().mockImplementation(() => new Promise(resolve => setTimeout(() =>
            resolve({ status: 200, headers: { 'x-chart-type': 'echarts' }, data: { chartID: 'slow' } }), 6500)));
        const panel = { id: 'slow', type: 'Tql chart', w: 5, h: 5, blockList: [], chartOptions: {},
            timeRange: { refresh: 'Off' }, tqlInfo: { path: 'slow.tql', params: [] } };
        const board = { id: 'board', dashboard: { variables: [], timeRange: { start: 'now-1h', end: 'now', refresh: '5 seconds' } } };
        const scene = (tick: number) => <RecoilRoot><Chart pIsActiveTab pLoopMode pParentWidth={600}
            pPanelInfo={panel} pBoardInfo={board} pChartVariableId="b" pModifyState={{ state: false }}
            pSetModifyState={jest.fn()} pBoardTimeMinMax={{ min: tick * 5000, max: (tick + 1) * 5000, autoRefresh: tick > 0 }} /></RecoilRoot>;
        const view = render(scene(0));
        await act(async () => { jest.advanceTimersByTime(5000); });
        view.rerender(scene(1));
        await act(async () => { jest.advanceTimersByTime(1500); });
        expect(screen.getByTestId('visual')).toBeVisible();
        expect(screen.queryByTestId('chart-loading')).toBeNull();
        expect(mockQuery).toHaveBeenCalledTimes(1);
        await act(async () => { jest.advanceTimersByTime(3500); });
        view.rerender(scene(2));
        expect(mockQuery).toHaveBeenCalledTimes(2);
    } finally { jest.useRealTimers(); }
});

test('a successful retry owns errors while processing its response and blocks the cancelled original', async () => {
    jest.useFakeTimers();
    const root = { current: document.createElement('div') };
    try {
        let rejectOriginal!: (error: Error) => void;
        const original = new Promise<void>((_, reject) => { rejectOriginal = reject; });
        const processingError = new Error('invalid chart data');
        const onError = jest.fn();
        const run = jest.fn().mockReturnValueOnce(original).mockImplementationOnce(async (isCurrent: ChartRequestCheck) => {
            if (isCurrent('response')) throw processingError;
        });
        const { result } = renderHook(() => useChartRequest(root, null, true, run, onError));
        act(() => { void result.current.latestFetch.current(); });
        await act(async () => {
            await jest.advanceTimersByTimeAsync(30_000);
            await result.current.periodicFetch.current();
        });
        expect(run.mock.calls[0][2].aborted).toBe(true);
        await act(async () => rejectOriginal(new Error('old failure')));
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith(processingError);
    } finally { jest.useRealTimers(); }
});

test.each([1, 2])('automatic refresh recovers when none of %i requests respond and ignores their late replies', async count => {
    jest.useFakeTimers();
    const root = { current: document.body.appendChild(document.createElement('div')) };
    try {
        const queries = Array.from({ length: count }, (_, idx) => ({ query: 'line', idx, alias: 'line', dataType: 'TIME_VALUE', time: { start: '1000', end: '2000' } }));
        const reply = (n: number) => ({ json: () => ({ success: true, data: { columns: ['TIME', 'VALUE'], rows: [[n, n]] } }) });
        const late: (() => void)[] = [];
        const fetch = jest.fn<Promise<unknown>, [string, { signal: AbortSignal }]>(() => late.length < count
            ? new Promise(resolve => late.push(() => resolve(reply(999)))) : Promise.resolve(reply(2)));
        const chart = { getDom: () => root.current, getWidth: () => 600, getModel: () => ({}), setOption: jest.fn() };
        const option = { series: queries.map(() => ({ data: [] })) };
        const run = async (isCurrent: ChartRequestCheck, request: number) => {
            // Simulate a successful config response before executing its generated script.
            expect(isCurrent('response')).toBe(true);
            const code = DashboardChartCodeParser({}, 'line', queries, '1.0.1', false, 'sample', [], request);
            new Function('_chart', '_chartOption', 'fetch', code)(chart, option, fetch);
        };
        const { result } = renderHook(() => useChartRequest(root, null, true, run, e => { throw e; }));
        const tick = () => act(async () => { await jest.advanceTimersByTimeAsync(5000); await result.current.periodicFetch.current(); });
        await act(async () => { await result.current.latestFetch.current(); });
        for (let i = 0; i < 5; i++) await tick();
        expect(fetch).toHaveBeenCalledTimes(count);
        await tick();
        expect(fetch).toHaveBeenCalledTimes(count * 2);
        expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
        await act(async () => { late.forEach(finish => finish()); });
        expect(option.series.map(s => s.data)).toEqual(queries.map(() => [[2, 2]]));
    } finally { root.current.remove(); jest.useRealTimers(); }
});

test('a 5s timer still lets a 22s series render alongside a 1s series', async () => {
    jest.useFakeTimers();
    const root = { current: document.body.appendChild(document.createElement('div')) };
    try {
        const queries = ['fast', 'slow'].map((alias, idx) => ({ query: alias, idx, alias, dataType: 'TIME_VALUE', time: { start: '1000', end: '2000' } }));
        const writes: number[] = [];
        const fetch = jest.fn((_url, req) => new Promise((resolve, reject) => {
            const fast = req.body === 'fast';
            const timer = setTimeout(() => resolve({ json: async () => ({ success: true, data: {
                columns: ['TIME', 'VALUE'], rows: [[1234, fast ? 1 : 2]],
            } }) }), fast ? 1000 : 22000);
            req.signal.addEventListener('abort', () => { clearTimeout(timer); reject(Error('aborted')); });
        }));
        const run = async (isCurrent: ChartRequestCheck, request: number) => {
            // Simulate a successful config response before executing its generated script.
            expect(isCurrent('response')).toBe(true);
            const option = { series: queries.map(q => ({ data: [] as number[][], name: q.alias })) };
            const chart = { getDom: () => root.current, getWidth: () => 600, getModel: () => ({}),
                setOption: () => writes.push(...option.series.flatMap(s => s.data.map(([, value]) => value))) };
            const code = DashboardChartCodeParser({}, 'line', queries, '1.0.1', false, 'sample', [], request);
            new Function('_chart', '_chartOption', 'fetch', code)(chart, option, fetch);
        };
        const { result } = renderHook(() => useChartRequest(root, null, true, run, e => { throw e; }));
        await act(async () => { await result.current.latestFetch.current(); });
        for (let tick = 0; tick < 14; tick++) {
            await act(async () => { await jest.advanceTimersByTimeAsync(5000); await result.current.periodicFetch.current(); });
        }
        expect(writes.filter(n => n === 1).length).toBeGreaterThan(1);
        expect(writes.filter(n => n === 2).length).toBeGreaterThanOrEqual(2);
        expect(fetch.mock.calls.filter(([, req]) => req.body === 'slow').length).toBeGreaterThan(1);
    } finally { root.current.remove(); jest.useRealTimers(); }
});

test.each(surfaces)('%s keeps the 22-second series when the configuration retry at 20 seconds fails', async (_surface, Chart) => {
    jest.useFakeTimers();
    try {
        const panel = { ...DefaultChartOption, id: 'line', timeRange: { refresh: '5 seconds' },
            chartOptions: DefaultLineChartOption, transformBlockList: [],
            blockList: ['fast', 'slow'].map(tag => ({ ...DefaultTagTableOption, id: tag, table: 'EXAMPLE', tag, time: 'TIME', alias: tag })) };
        const board = { id: 'b', dashboard: { variables: [], timeRange: { refresh: 'Off' } } };
        mockConfig.mockReset().mockImplementationOnce(async (query: string) => {
            const chartID = query.match(/chartID\('([^']+)'\)/)![1];
            return { status: 200, headers: {}, data: { chartID, jsCodeAssets: ['/web/api/tql-assets/' + chartID + '.js'] } };
        }).mockResolvedValue({ status: 503, headers: {}, data: { success: false, reason: 'offline' } });
        render(<RecoilRoot><Chart pIsActiveTab pLoopMode pParentWidth={600} pPanelInfo={panel}
            pBoardInfo={board} pChartVariableId="b" pModifyState={{ state: false }} pSetModifyState={jest.fn()}
            pBoardTimeMinMax={{ min: 1000, max: 2000 }} /></RecoilRoot>);
        await act(async () => {});
        const element = screen.getByTestId('visual');
        const code = mockConfig.mock.calls[0][0].match(/chartJSCode\((\{\s*let sQuery =[\s\S]*\})\)\s*\)\s*$/)![1];
        const option = { series: [{ data: [] }, { data: [] }], yAxis: [{}] };
        const chart = { getDom: () => element, getWidth: () => 600, getModel: () => ({}), setOption: jest.fn() };
        const fetch = jest.fn((_url, { signal }) => new Promise((resolve, reject) => {
            const value = fetch.mock.calls.length;
            const timer = setTimeout(() => resolve({ json: () => ({ success: true, data: {
                columns: ['TIME', 'VALUE'], rows: [[1234, value]],
            } }) }), value === 1 ? 1000 : 22_000);
            signal.addEventListener('abort', () => { clearTimeout(timer); reject(Error('cancelled')); }, { once: true });
        }));
        new Function('_chart', '_chartOption', 'fetch', code)(chart, option, fetch);
        fireEvent.load(screen.getByTestId('code-asset'));
        await act(async () => { await jest.advanceTimersByTimeAsync(15_000); });
        expect(option.series[0].data).toEqual([[1234, 1]]);
        expect(mockConfig).toHaveBeenCalledTimes(1);
        await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
        expect(mockConfig).toHaveBeenCalledTimes(2);
        await act(async () => { await jest.advanceTimersByTimeAsync(2000); });
        expect(option.series.map(series => series.data)).toEqual([[[1234, 1]], [[1234, 2]]]);
        expect(fetch.mock.calls[1][1].signal.aborted).toBe(false);
        expect(screen.getByTestId('visual')).toBe(element);
        expect(screen.queryByText(/offline/)).toBeNull();
    } finally { jest.useRealTimers(); }
});

test.each(surfaces)('%s resumes automatic refresh when a sibling series never responds', async (_surface, Chart) => {
    jest.useFakeTimers();
    try {
        const panel = { ...DefaultChartOption, id: 'line', chartOptions: DefaultLineChartOption, transformBlockList: [],
            blockList: ['fast', 'stuck'].map(tag => ({ ...DefaultTagTableOption, id: tag, table: 'EXAMPLE', tag, time: 'TIME', alias: tag })) };
        const board = { id: 'b', dashboard: { variables: [], timeRange: { refresh: '5 seconds' } } };
        const scripts: string[] = [];
        mockConfig.mockReset().mockImplementation(async (query: string) => {
            const id = query.match(/chartID\('([^']+)'\)/)![1];
            scripts.push(query.match(/chartJSCode\((\{\s*let sQuery =[\s\S]*\})\)\s*\)\s*$/)![1]);
            return { status: 200, headers: {}, data: { chartID: id, jsCodeAssets: ['/web/api/tql-assets/' + id + '.js'] } };
        });
        const scene = (min: number) => <RecoilRoot><Chart pIsActiveTab pLoopMode pParentWidth={600} pPanelInfo={panel}
            pBoardInfo={board} pChartVariableId="b" pModifyState={{ state: false }} pSetModifyState={jest.fn()}
            pBoardTimeMinMax={{ min, max: min + 1000, autoRefresh: min !== 1000 }} /></RecoilRoot>;
        const view = render(scene(1000));
        await act(async () => {});
        const element = screen.getByTestId('visual');
        const chart = { getDom: () => element, getWidth: () => 600, getModel: () => ({}), setOption: jest.fn() };
        const option = { series: [{ data: [] }, { data: [] }], yAxis: [{}] };
        const reply = (n: number) => ({ json: () => ({ success: true, data: { columns: ['TIME', 'VALUE'], rows: [[n, n]] } }) });
        let finish!: (response: ReturnType<typeof reply>) => void;
        const fetch = jest.fn().mockResolvedValueOnce(reply(1)).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
            .mockResolvedValue(reply(2));
        const run = (i: number) => act(async () => {
            new Function('_chart', '_chartOption', 'fetch', scripts[i])(chart, option, fetch);
            fireEvent.load(screen.getByTestId('code-asset'));
        });
        await run(0);
        expect(option.series[0].data).toEqual([[1, 1]]);
        for (const tick of [1, 2, 3]) {
            await act(async () => { jest.advanceTimersByTime(5000); });
            view.rerender(scene(1000 + tick * 5000));
            await act(async () => {});
        }
        expect(scripts).toHaveLength(2);
        expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
        await run(1);
        await act(async () => { finish(reply(999)); });
        expect(option.series.map(s => s.data)).toEqual([[[2, 2]], [[2, 2]]]);
    } finally { jest.useRealTimers(); }
});

test.each(surfaces)('%s keeps a slow built-in series through a board tick and fences the full script on range change', async (_surface, Chart) => {
    jest.useFakeTimers();
    try {
        const panel = { ...DefaultChartOption, id: 'line', chartOptions: DefaultLineChartOption, transformBlockList: [],
            blockList: [{ ...DefaultTagTableOption, table: 'EXAMPLE', tag: 'sensor', time: 'TIME', alias: 'Sensor' }] };
        const board = { id: 'b', dashboard: { variables: [], timeRange: { refresh: '5 seconds' } } };
        const scripts: { id: string; before: string; after: string }[] = [];
        mockConfig.mockReset().mockImplementation(async (query: string) => {
            const id = query.match(/chartID\('([^']+)'\)/)![1];
            const before = query.match(/chartJSCode\(\{ (if .*?return;) \}\)/)?.[1] ?? '';
            const after = query.match(/chartJSCode\((\{\s*let sQuery =[\s\S]*\})\)\s*\)\s*$/)![1];
            scripts.push({ id, before, after });
            return { status: 200, headers: {}, data: { chartID: id, jsCodeAssets: ['/web/api/tql-assets/' + id + '.js'] } };
        });
        const scene = (start: number, autoRefresh = false) => <RecoilRoot><Chart pIsActiveTab pLoopMode
            pParentWidth={600} pPanelInfo={panel} pBoardInfo={board} pChartVariableId="b" pModifyState={{ state: false }}
            pSetModifyState={jest.fn()} pBoardTimeMinMax={{ min: start, max: start + 1000, autoRefresh }} /></RecoilRoot>;
        const view = render(scene(1000));
        await act(async () => {});
        const element = screen.getByTestId('visual');
        const chart = { getDom: () => element, getWidth: () => 600, getModel: () => ({}), setOption: jest.fn() };
        // Neo runs pre-option JS, applies the chart options, then runs post-option JS on this same instance.
        const option = { series: [{ data: [] }], yAxis: [{}] };
        const runAsset = (index: number, value: number, delay = 6500) => {
            const { before, after } = scripts[index];
            const fetch = () => new Promise(resolve => setTimeout(() => resolve({ json: () => ({
                success: true, data: { columns: ['TIME', 'VALUE'], rows: [[value, value]] },
            }) }), delay));
            new Function('_chart', '_chartOption', 'fetch', before + '\n_chart.setOption(_chartOption);\n' + after)(chart, option, fetch);
        };
        expect(element.id).toBe(scripts[0].id);
        await act(async () => { jest.advanceTimersByTime(5000); });
        view.rerender(scene(1500, true));
        expect(mockConfig).toHaveBeenCalledTimes(1);
        runAsset(0, 1000);
        fireEvent.load(screen.getByTestId('code-asset'));
        await act(async () => { jest.advanceTimersByTime(5000); });
        view.rerender(scene(2000, true));
        expect(mockConfig).toHaveBeenCalledTimes(1);
        await act(async () => { jest.advanceTimersByTime(1500); });
        expect(option.series[0].data).toEqual([[1000, 1000]]);
        view.rerender(scene(3000));
        await act(async () => {});
        expect(scripts[1].id).not.toBe(scripts[0].id);
        expect(screen.getByTestId('visual')).toBe(element);
        expect(element.id).toBe(scripts[1].id);
        runAsset(1, 3000, 21_500);
        fireEvent.load(screen.getByTestId('code-asset'));
        await act(async () => { jest.advanceTimersByTime(15_000); });
        view.rerender(scene(3500, true));
        expect(mockConfig).toHaveBeenCalledTimes(2);
        await act(async () => { jest.advanceTimersByTime(6500); });
        expect(option.series[0].data).toEqual([[3000, 3000]]);
        chart.setOption.mockClear();
        runAsset(0, 1000);
        expect(chart.setOption).not.toHaveBeenCalled();

        view.rerender(scene(4000));
        await act(async () => {});
        fireEvent.error(screen.getByTestId('code-asset'));
        view.rerender(scene(5000, true));
        expect(mockConfig).toHaveBeenCalledTimes(4);
        await act(async () => {});
    } finally { jest.useRealTimers(); }
});
