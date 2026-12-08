import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DefaultChartOption, DefaultLineChartOption, DefaultTagTableOption } from '@/utils/eChartHelper';
import { RecoilRoot } from 'recoil';
import { useEffect } from 'react';
import MainChart from '../panels/chart/LineChart';
import PublicChart from '@/public-dashboard/components/panels/chart/LineChart';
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
jest.mock('@/components/tql/ShowVisualization', () => ({ ShowVisualization: (props: any) => <MockVisualization {...props} /> }));
jest.mock('@/public-dashboard/components/tql/ShowVisualization', () => ({ ShowVisualization: (props: any) => <MockVisualization {...props} /> }));

test.each([['main/standalone', MainChart], ['public', PublicChart]] as const)('%s queries the group range and draws repeated seek markers without fetching', async (_surface, Chart) => {
    const panel = { id: 'chart', type: 'Tql chart', theme: 'dark', w: 5, h: 5, blockList: [], chartOptions: {},
        timeRange: { start: 1000, end: 2000, refresh: 'Off' }, useCustomTime: true,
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
    expect(mockQuery).toHaveBeenLastCalledWith('test.tql?from=1000&to=2000');
    const initial = mockQuery.mock.calls.length;
    act(() => time.setRange({ start: 3123, end: 6456 }));
    await waitFor(() => expect(mockQuery).toHaveBeenLastCalledWith('test.tql?from=3123&to=6456'));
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
    await waitFor(() => expect(mockQuery).toHaveBeenLastCalledWith('test.tql?from=3123&to=6456'));
    rerender(view(false));
    await waitFor(() => expect(mockQuery).toHaveBeenLastCalledWith('test.tql?from=1000&to=2000'));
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
        expect(mockQuery).toHaveBeenLastCalledWith('q.tql?from=3000');
        await act(async () => { jest.advanceTimersByTime(150); });
        expect(mockQuery).toHaveBeenCalledTimes(beforeResize + 2);
        const initial = mockQuery.mock.calls.length;
        for (let tick = 1; tick <= 2; tick++) {
            await act(async () => { jest.advanceTimersByTime(5000); });
            expect(mockQuery).toHaveBeenCalledTimes(initial + tick);
            expect(mockQuery).toHaveBeenLastCalledWith('q.tql?from=3000');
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
        expect(mockQuery).toHaveBeenLastCalledWith('q.tql?from=5000');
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
        const runAsset = (index: number, value: number) => {
            const { before, after } = scripts[index];
            const fetch = () => new Promise(resolve => setTimeout(() => resolve({ json: () => ({
                success: true, data: { columns: ['TIME', 'VALUE'], rows: [[value, value]] },
            }) }), 6500));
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
        runAsset(1, 3000);
        fireEvent.load(screen.getByTestId('code-asset'));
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
