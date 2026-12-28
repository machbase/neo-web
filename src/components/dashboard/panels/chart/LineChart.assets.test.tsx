import * as scriptRegistry from '@/assets/ts/ScriptRegister';
import { getEcharts } from '@/plugin/echartsRuntime';
import { BoardTimeGroups } from '../../extensions/BoardTimeGroups';
import { usePanelTime } from '../../extensions/usePanelTime';
import { act, render, screen } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import DashboardView from '@/view/Dashboard/DashboardView';
import PublicDashboardView from '@/public-dashboard/components/Dashboard/DashboardView';
import { getFiles } from '@/api/repository/fileTree';
import Main from '../Panel';
import Public from '@/public-dashboard/components/panels/Panel';
import { DefaultChartOption, DefaultGeomapOpntion, DefaultLineChartOption, DefaultTagTableOption } from '@/utils/eChartHelper';

jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn() }));
const mockQuery = jest.fn();
const mockConfig = jest.fn();
const mockBounds = jest.fn();
jest.mock('@/api/repository/machiot', () => ({ getTqlScripts: (...args: any[]) => mockQuery(...args), getTqlChart: (...args: any[]) => mockConfig(...args),
    fetchBlockTimeMinMax: (...args: any[]) => mockBounds(...args) }));
jest.mock('@/public-dashboard/api/repository/machiot', () => ({ executeQuery: jest.fn(async () => ({ success: false })), getTqlScripts: (...args: any[]) => mockQuery(...args), getTqlChart: (...args: any[]) => mockConfig(...args),
    fetchBlockTimeMinMax: (...args: any[]) => mockBounds(...args) }));
jest.mock('@/plugin/echartsRuntime', () => ({ ...jest.requireActual('@/plugin/echartsRuntime'), getEcharts: jest.fn(() => undefined), loadEcharts: async () => undefined }));
jest.mock('@/components/worksheet/Markdown', () => ({ Markdown: ({ pContents }: { pContents: string }) => pContents }));
jest.mock('@/public-dashboard/components/worksheet/Markdown', () => jest.requireMock('@/components/worksheet/Markdown'));

const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });
const style = { width: '300px', height: '130px' };
const surfaces = [['main', Main], ['public', Public]] as const;

// Neo emits both chartJSCode blocks in declaration order.
function generatedChartScript(query: string) {
    const id = query.match(/chartID\('([^']+)'\)/)![1];
    const before = query.match(/chartJSCode\(\{ (if .*?return;) \}\)/)![1];
    const after = query.match(/chartJSCode\((\{\s*let sQuery =[\s\S]*\})\)\s*\)\s*$/)![1];
    return { id, code: before + '\n' + after };
}

// The script registry keeps the last completed tag for inspection.
async function completeNativeScript(url: string) {
    const script = Array.from(document.querySelectorAll(`script[src="${url}"]`)).at(-1)!;
    expect(script).toBeInTheDocument();
    await act(async () => { script.dispatchEvent(new Event('load')); });
}

function generatedPanel() {
    const panel = { ...DefaultChartOption, id: 'line', type: 'Line', timeRange: { refresh: 'Off' }, chartOptions: DefaultLineChartOption,
        blockList: [{ ...DefaultTagTableOption, table: 'T', tag: 'A', time: 'TIME' }] };
    const board = { id: 'board', dashboard: { panels: [panel], variables: [], timeRange: { refresh: '5 seconds' } } };
    const publish = jest.fn();
    const scripts: ReturnType<typeof generatedChartScript>[] = [];
    const response = (query: string) => {
        const script = generatedChartScript(query);
        scripts.push(script);
        return { status: 200, headers: {}, data: { chartID: script.id, style, jsCodeAssets: ['/assets/' + script.id + '.js'] } };
    };
    mockConfig.mockReset().mockImplementation(response);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => '' });
    const scene = (end: number) => <RecoilRoot><Main pIsActiveTab pParentWidth={600} pPanelInfo={panel}
        pBoardInfo={board} pChartVariableId="board" pModifyState={{ state: false }} onQuerySuccess={publish}
        pBoardTimeMinMax={{ min: end - 1000, max: end, autoRefresh: end > 2000 }} /></RecoilRoot>;
    const draw = async (index: number) => {
        const { id, code } = scripts[index];
        const element = document.getElementById(id)!;
        const chart = { getDom: () => element, getWidth: () => 300, setOption: jest.fn(), getModel: () => ({}) };
        new Function('_chart', '_chartOption', 'fetch', code)(chart, { series: [{}] },
            async () => ({ ok: true, json: () => ({ success: true, data: { rows: [[1, 42]] } }) }));
        await completeNativeScript('/assets/' + id + '.js');
        return element;
    };
    return { scene, response, draw, publish };
}

test('a first retry cancels the pending chart only when it paints and owns the export range', async () => {
    jest.useFakeTimers();
    const { scene, draw, publish, response } = generatedPanel();
    let finish!: () => void;
    mockConfig.mockImplementationOnce((query: string) => new Promise(resolve => { finish = () => resolve(response(query)); }));
    try {
        const view = render(scene(2000));
        const signal = mockConfig.mock.calls[0][2] as AbortSignal;
        await act(async () => { await jest.advanceTimersByTimeAsync(31000); });
        view.rerender(scene(3000));
        await act(async () => {});
        expect(mockConfig).toHaveBeenCalledTimes(2);
        expect(signal.aborted).toBe(false);
        const next = await draw(0);
        expect(signal.aborted).toBe(true);
        await act(async () => finish());
        expect(screen.getByTestId('chart-host').firstElementChild).toBe(next);
        expect(publish.mock.calls).toMatchObject([[{ start: 2000, end: 3000 }]]);
    } finally {
        jest.useRealTimers();
    }
});

test('a first retry that throws while resizing cannot cancel the pending original chart', async () => {
    jest.useFakeTimers();
    const { scene, draw, publish, response } = generatedPanel();
    let finish!: () => void;
    mockConfig.mockImplementationOnce((query: string) => new Promise(resolve => { finish = () => resolve(response(query)); }));
    const resize = jest.fn(() => { throw new Error('resize'); });
    const dispose = jest.fn();
    try {
        const view = render(scene(2000));
        const root = screen.getByTestId('chart');
        Object.defineProperties(root, { clientWidth: { value: 450 }, clientHeight: { value: 200 } });
        const signal = mockConfig.mock.calls[0][2] as AbortSignal;
        await act(async () => { await jest.advanceTimersByTimeAsync(31000); });
        view.rerender(scene(3000));
        await act(async () => {});
        expect(mockConfig).toHaveBeenCalledTimes(2);
        jest.mocked(getEcharts).mockReturnValue({ getInstanceByDom: () => ({ getWidth: () => 300, resize, dispose }) } as any);
        const rejected = await draw(0);
        expect(resize).toHaveBeenCalledTimes(1);
        expect(signal.aborted).toBe(false);
        expect(publish).not.toHaveBeenCalled();
        expect(dispose).toHaveBeenCalledTimes(1);
        expect(rejected).not.toBeInTheDocument();
        jest.mocked(getEcharts).mockReturnValue(undefined);
        await act(async () => finish());
        const original = await draw(1);
        expect(screen.getByTestId('chart-host')).toContainElement(original);
        expect(publish.mock.calls).toMatchObject([[{ start: 1000, end: 2000 }]]);
    } finally {
        jest.mocked(getEcharts).mockReturnValue(undefined);
        jest.useRealTimers();
    }
});

test.each([{ chartID: 'noScript', jsCodeAssets: [] }, { jsCodeAssets: ['/assets/no-id.js'] }, { chartID: 'missingAssets' }])(
    'a malformed HTTP 200 series reply cannot replace the visible chart or its export range (%p)', async data => {
        const { scene, draw, publish } = generatedPanel();
        const view = render(scene(2000));
        await act(async () => {});
        const original = await draw(0);
        const host = screen.getByTestId('chart-host');
        const owner = screen.getByTestId('chart').dataset.chartRequest;
        mockConfig.mockResolvedValueOnce({ status: 200, headers: {}, data });
        view.rerender(scene(3000));
        await act(async () => {});
        expect(mockConfig).toHaveBeenCalledTimes(2);
        expect(host).toContainElement(original);
        expect(original).toBeInTheDocument();
        expect(screen.getByTestId('chart').dataset.chartRequest).toBe(owner);
        expect(publish.mock.calls).toMatchObject([[{ start: 1000, end: 2000 }]]);
    }
);

test('only a completed draw publishes its own export hour', async () => {
    const hour = 3600_000;
    const panel = { ...DefaultChartOption, id: 'line', type: 'Line', timeRange: { refresh: 'Off' },
        blockList: [{ ...DefaultTagTableOption, table: 'T', tag: 'A', time: 'TIME' }] };
    const board = { id: 'b', dashboard: { panels: [panel], variables: [], timeRange: { refresh: '5 seconds' } } };
    const onQuerySuccess = jest.fn();
    const scripts: ReturnType<typeof generatedChartScript>[] = [];
    const urls: string[] = [];
    mockConfig.mockReset().mockImplementation(async (query: string) => {
        const chartID = query.match(/chartID\('([^']+)'\)/)![1];
        const url = '/assets/' + chartID + '.js';
        scripts.push(generatedChartScript(query));
        urls.push(url);
        return { status: 200, headers: {}, data: { chartID, style, jsCodeAssets: [url] } };
    });
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => '' });
    const draw = async (index: number) => {
        const { id, code } = scripts[index];
        const element = document.getElementById(id);
        const chart = { getDom: () => element, getWidth: () => 300, setOption: jest.fn(), getModel: () => ({}) };
        new Function('_chart', '_chartOption', 'fetch', code)(chart, { series: [{}] },
            async () => ({ ok: true, json: () => ({ success: true, data: { rows: [[0, 0]] } }) }));
        await completeNativeScript(urls[index]);
    };
    const scene = (end: number) => <RecoilRoot><Main pIsActiveTab pLoopMode pParentWidth={600} pPanelInfo={panel}
        pBoardInfo={board} pChartVariableId="b" pModifyState={{ state: false }} pSetModifyState={jest.fn()} onQuerySuccess={onQuerySuccess}
        pBoardTimeMinMax={{ min: (end - 1) * hour, max: end * hour, autoRefresh: end > 10 }} /></RecoilRoot>;
    const view = render(scene(10));
    await act(async () => {});
    expect(onQuerySuccess).not.toHaveBeenCalled();
    await draw(0);
    view.rerender(scene(14));
    await act(async () => {});
    expect(urls).toHaveLength(2);
    expect(onQuerySuccess.mock.calls).toMatchObject([[{ start: 9 * hour, end: 10 * hour }]]);
    await draw(1);
    expect(onQuerySuccess.mock.calls).toMatchObject([[{ start: 9 * hour, end: 10 * hour }], [{ start: 13 * hour, end: 14 * hour }]]);
});

test.each([
    { route: '/view', path: '/view/*', Viewer: DashboardView },
    { route: '/board', path: '/*', Viewer: PublicDashboardView },
])('$route sends the full custom half hour on the first TQL request', async ({ route, path, Viewer }) => {
    const now = 1789992001839;
    jest.useFakeTimers({ now });
    try {
        const panel = { ...DefaultChartOption, id: 'p', type: 'Tql chart', title: 'Live', x: 0, y: 0, w: 7, h: 7,
            blockList: [], useCustomTime: true, timeRange: { start: 'now-0.5h', end: 'now', refresh: 'Off' },
            tqlInfo: { path: 'live.tql', params: [{ name: '$from_ms', value: 'f' }, { name: '$to_ms', value: 't' }] } };
        const file = JSON.stringify({ dashboard: { title: 'Live', panels: [panel], variables: [],
            timeRange: { start: '1000ms', end: '2000ms', refresh: 'Off' } } });
        (getFiles as jest.Mock).mockResolvedValue(file);
        global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => file });
        mockQuery.mockReset().mockResolvedValue({ status: 200, headers: { 'content-type': 'text/markdown' }, data: 'Live' });
        render(<RecoilRoot><MemoryRouter initialEntries={[route + '/live.dsh']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <Routes><Route path={path} element={<Viewer />} /></Routes>
        </MemoryRouter></RecoilRoot>);
        await act(async () => {});
        expect(mockQuery.mock.calls[0][0]).toBe(`live.tql?f=${now - 1_800_000}&t=${now}`);
    } finally {
        jest.useRealTimers();
        localStorage.removeItem('view');
    }
});

test.each([
    { route: '/view', path: '/view/*', Viewer: DashboardView },
    { route: '/board', path: '/*', Viewer: PublicDashboardView },
])('$route keeps refreshing through 24 timer ticks when the first TQL response is missing', async ({ route, path, Viewer }) => {
    jest.useFakeTimers();
    try {
        const panel = { id: 'p', type: 'Tql chart', title: 'Live', x: 0, y: 0, w: 7, h: 7, chartOptions: {},
            blockList: [], timeRange: { refresh: 'Off' }, tqlInfo: { path: 'live.tql', params: [] } };
        const file = JSON.stringify({ dashboard: { title: 'Live', panels: [panel], variables: [],
            timeRange: { start: 'now-1h', end: 'now', refresh: '5 seconds' } } });
        (getFiles as jest.Mock).mockResolvedValue(file);
        global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => file });
        mockQuery.mockReset().mockImplementationOnce(() => new Promise(() => {}))
            .mockResolvedValue({ status: 200, headers: { 'x-chart-type': 'echarts' }, data: { chartID: 'live', style } });
        render(<RecoilRoot><MemoryRouter initialEntries={[route + '/live.dsh']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <Routes><Route path={path} element={<Viewer />} /></Routes>
        </MemoryRouter></RecoilRoot>);
        await act(async () => {});
        expect(mockQuery).toHaveBeenCalledTimes(1);
        for (let i = 0; i < 24; i++) await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
        expect(mockQuery.mock.calls.length).toBeGreaterThan(2);
        expect(document.getElementById('live')).toBeInTheDocument();
    } finally {
        jest.useRealTimers();
        localStorage.removeItem('view');
    }
});

describe.each(surfaces)('%s visual refresh', (surface, Chart) => {
    test.each([
        { status: 500, body: { success: false, reason: 'SQL invalid column' }, expected: 'SQL invalid column' },
        { status: 200, body: { success: false, reason: 'SQL query failed' }, expected: 'SQL query failed' },
        { status: 500, body: { success: true, data: { rows: [[1, 2]] } }, expected: 'HTTP 500' },
        { status: 502, body: '<html>Bad gateway</html>', expected: 'HTTP 502' },
        { status: 200, body: 'not JSON', expected: 'Failed to load the chart.' },
    ])('shows the first series failure ($status, $expected) even when its sibling is empty', async ({ status, body, expected }) => {
        const panel = { ...DefaultChartOption, id: 'line', type: 'Line', timeRange: { refresh: 'Off' },
            chartOptions: DefaultLineChartOption, transformBlockList: [],
            blockList: ['A', 'B'].map(tag => ({ ...DefaultTagTableOption, id: tag, table: 'SENSOR', tag, time: 'TIME', alias: tag })) };
        const board = { id: 'b', dashboard: { panels: [panel], variables: [], timeRange: { refresh: 'Off' } } };
        const onQuerySuccess = jest.fn();
        let script = '';
        mockConfig.mockReset().mockImplementation(async (query: string) => {
            const { id: chartID, code } = generatedChartScript(query);
            script = `(() => {
                const element = document.getElementById("${chartID}");
                const _chart = { getDom: () => element, getWidth: () => 300, getModel: () => ({}),
                    setOption: option => { element.textContent = option.graphic?.[0]?.style?.text ?? ''; } };
                const _chartOption = { series: [{}, {}], yAxis: [{}] };
                ${code}
            })();`;
            return { status: 200, headers: {}, data: { chartID, style, jsCodeAssets: ['/assets/' + chartID + '.js'] } };
        });
        const native = jest.spyOn(scriptRegistry, 'appendScriptAlways').mockImplementation(async () => { new Function(script)(); });
        let second!: () => void;
        global.fetch = jest.fn().mockResolvedValueOnce({ ok: true, text: async () => script })
            .mockResolvedValueOnce({ ok: status === 200, status, json: async () => typeof body === 'string' ? JSON.parse(body) : body })
            .mockImplementationOnce(() => new Promise(resolve => {
                second = () => resolve({ ok: true, status: 200, json: async () => ({ success: true, data: { rows: [] } }) });
            }));
        try {
            const view = render(<RecoilRoot><Chart pIsActiveTab pLoopMode pPanelInfo={panel} pBoardInfo={board} pParentWidth={600}
                pChartVariableId="b" pModifyState={{ state: false }} pSetModifyState={jest.fn()} onQuerySuccess={onQuerySuccess}
                pBoardTimeMinMax={{ min: 1000, max: 2000 }} /></RecoilRoot>);
            await act(async () => {});
            expect(view.container).toHaveTextContent(expected);
            await act(async () => second());
            expect(view.container).toHaveTextContent(expected);
            expect(view.container).not.toHaveTextContent('No data available');
            expect(view.container.querySelector('.chart-form')).toHaveAttribute('data-chart-series-result', 'failed');
            expect(onQuerySuccess).not.toHaveBeenCalled();
        } finally { native.mockRestore(); }
    });

    test('a custom last window uses the data clock and a TQL-only panel falls back to the precise wall clock', async () => {
        const now = 64_800_839;
        const last = 50_400_163;
        jest.useFakeTimers({ now });
        try {
            mockBounds.mockReset().mockResolvedValue([[0, last * 1e6]]);
            mockQuery.mockReset().mockResolvedValue({ status: 200, headers: { 'content-type': 'text/markdown' }, data: 'Live' });
            const panel = { id: 'p', type: 'Tql chart', w: 5, h: 5, chartOptions: {}, blockList: [], useCustomTime: true,
                timeRange: { start: 'last-0.5s', end: 'last', refresh: 'Off' },
                tqlInfo: { path: 'p.tql', params: [{ name: '$from_ms', value: 'f' }, { name: '$to_ms', value: 't' }] } };
            const source = { id: 'other', type: 'Line', blockList: [
                { ...DefaultTagTableOption, type: 'tag', table: 'SYS.T', tag: 'data', name: 'NAME', time: 'TIME', timeType: 6, value: 'VALUE' },
            ] };
            for (const panels of [[panel, source], [panel]]) {
                const board = { id: 'b', dashboard: { panels, variables: [], timeRange: { start: 0, end: 1000, refresh: 'Off' } } };
                const view = render(<RecoilRoot><Chart pIsActiveTab pLoopMode pParentWidth={600} pPanelInfo={panel} pBoardInfo={board}
                    pBoardTimeMinMax={{ min: 0, max: 1000 }} pChartVariableId="b" pModifyState={{ state: false }} pSetModifyState={jest.fn()} /></RecoilRoot>);
                await act(async () => {});
                const end = panels.length > 1 ? last : now;
                expect(mockQuery.mock.calls.at(-1)?.[0]).toBe(`p.tql?f=${end - 500}&t=${end}`);
                view.unmount();
            }
        } finally { jest.useRealTimers(); }
    });

    const offline = surface === 'public'
        ? { status: 503, headers: {}, success: false, diagnostic: { kind: 'request', reason: 'offline' }, data: 'Request failed: offline' }
        : { status: 503, headers: { 'content-type': 'text/plain' }, data: 'offline', request: { response: 'offline' } };
    const visual = (chartID: string) => ({ status: 200, headers: { 'x-chart-type': 'echarts' }, data: { chartID, style } });
    const scriptedVisual = (id: string) => ({
        ...visual(id), data: { chartID: id, style, jsCodeAssets: ['/assets/' + id + '.js'] },
    });

    function renderTimedTql() {
        const board = { id: 'b', dashboard: { variables: [], timeRange: { start: 1000, end: 2000, refresh: 'Off' } } };
        const panel = { id: 'p', type: 'Tql chart', w: 5, h: 5, chartOptions: {}, blockList: [],
            timeRange: { refresh: '5 seconds' }, tqlInfo: { path: 'p.tql', params: [] } };
        const scene = (refresh = false) => <RecoilRoot><Chart pIsActiveTab pLoopMode pBoardInfo={board} pPanelInfo={panel}
            pChartVariableId={refresh ? 'new' : 'b'} pParentWidth={600} pModifyState={{ state: false }} pSetModifyState={jest.fn()}
            pBoardTimeMinMax={{ min: 1000, max: 2000, refresh }} /></RecoilRoot>;
        const view = render(scene());
        return () => view.rerender(scene(true));
    }

    test('reports periodic failures after a completed chart and recovers on the next successful tick', async () => {
        jest.useFakeTimers();
        try {
            mockQuery.mockReset().mockResolvedValueOnce(visual('ready')).mockResolvedValue(offline);
            renderTimedTql();
            await act(async () => {});
            expect(document.getElementById('ready')).toBeInTheDocument();
            for (let tick = 1; tick <= 12; tick++) {
                await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
                expect(mockQuery).toHaveBeenCalledTimes(tick + 1);
                expect(screen.getByText(/offline/)).toBeVisible();
            }
            mockQuery.mockResolvedValueOnce(visual('back'));
            await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
            expect(screen.queryByText(/offline/)).toBeNull();
            expect(document.getElementById('back')).toBeInTheDocument();
        } finally { jest.useRealTimers(); }
    });

    test('only the overlapping retry can fail silently after a slow periodic chart arrives', async () => {
        jest.useFakeTimers();
        try {
            mockQuery.mockReset().mockResolvedValueOnce(visual('ready'))
                .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(visual('slow')), 31_000)))
                .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(offline), 2000)))
                .mockRejectedValueOnce(new Error('offline'));
            renderTimedTql();
            await act(async () => {});
            await act(async () => { await jest.advanceTimersByTimeAsync(36_000); });
            expect(mockQuery).toHaveBeenCalledTimes(3);
            const slow = document.getElementById('slow');
            expect(slow).toBeInTheDocument();
            await act(async () => { await jest.advanceTimersByTimeAsync(1000); });
            expect(slow).toBeInTheDocument();
            expect(screen.queryByText(/offline/)).toBeNull();
            await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
            expect(screen.getByText(/offline/)).toBeVisible();
        } finally { jest.useRealTimers(); }
    });

    test('a 61-second TQL response survives two retry intervals and stops its five-second timer', async () => {
        jest.useFakeTimers();
        try {
            const signals: AbortSignal[] = [];
            const markdown = { status: 200, headers: { 'content-type': 'text/markdown' }, data: '# Original' };
            mockQuery.mockReset().mockImplementation((_: string, signal: AbortSignal) => new Promise(resolve => {
                signals.push(signal);
                const timer = setTimeout(() => resolve(markdown), 61_000);
                signal.addEventListener('abort', () => {
                    clearTimeout(timer);
                    resolve({ status: 0, headers: {}, data: 'cancelled' });
                }, { once: true });
            }));
            renderTimedTql();
            for (let tick = 1; tick <= 13; tick++) {
                await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
                expect(signals.filter(signal => !signal.aborted).length).toBeLessThanOrEqual(2);
                if (tick === 6) expect(signals).toHaveLength(2);
            }
            expect(screen.getByText('# Original')).toBeInTheDocument();
            expect(signals[0].aborted).toBe(false);
            await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
            expect(mockQuery).toHaveBeenCalledTimes(2);
        } finally { jest.useRealTimers(); }
    });

    test('a late markdown result survives a failed overlapping retry and stops polling', async () => {
        jest.useFakeTimers();
        try {
            const markdown = { status: 200, headers: { 'content-type': 'text/markdown' }, data: '# Report' };
            mockQuery.mockReset()
                .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(markdown), 31_000)))
                .mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(offline), 2000)));
            const manualRefresh = renderTimedTql();
            await act(async () => { await jest.advanceTimersByTimeAsync(31_000); });
            expect(mockQuery).toHaveBeenCalledTimes(2);
            const report = screen.getByText('# Report');
            await act(async () => { await jest.advanceTimersByTimeAsync(6000); });
            expect(report).toBeInTheDocument();
            expect(report).toHaveTextContent('# Report');
            expect(screen.queryByText(/offline/)).toBeNull();
            expect(mockQuery).toHaveBeenCalledTimes(2);

            manualRefresh();
            await act(async () => { await jest.advanceTimersByTimeAsync(6000); });
            expect(screen.getByText(/offline/)).toBeInTheDocument();
            expect(report).not.toBeInTheDocument();
            expect(mockQuery).toHaveBeenCalledTimes(3);
        } finally { jest.useRealTimers(); }
    });

    test('a retry that ignores abort still occupies a slot until it settles', async () => {
        jest.useFakeTimers();
        try {
            const finish: (() => void)[] = [];
            mockQuery.mockReset().mockImplementation(() => new Promise(resolve => {
                const data = ['old', 'cancelled retry', 'manual'][finish.length];
                finish.push(() => resolve({ status: 200, headers: { 'content-type': 'text/plain' }, data }));
            }));
            const manualRefresh = renderTimedTql();
            await act(async () => { await jest.advanceTimersByTimeAsync(120_000); });
            expect(mockQuery).toHaveBeenCalledTimes(2);
            expect(mockQuery.mock.calls[0][1].aborted).toBe(false);
            expect(mockQuery.mock.calls[1][1].aborted).toBe(true);
            await act(async () => finish[1]());
            expect(screen.queryByText('cancelled retry')).toBeNull();
            manualRefresh();
            expect(mockQuery.mock.calls[0][1].aborted).toBe(true);
            await act(async () => finish[2]());
            await act(async () => finish[0]());
            expect(screen.getByText('manual')).toBeInTheDocument();
            expect(screen.queryByText('old')).toBeNull();
        } finally { jest.useRealTimers(); }
    });

    test('a ten-minute outage has bounded requests and recovers when replies resume', async () => {
        jest.useFakeTimers();
        try {
            const signals: AbortSignal[] = [];
            let online = false;
            mockQuery.mockReset().mockImplementation((_: string, signal: AbortSignal) => {
                signals.push(signal);
                if (online) return Promise.resolve({ status: 200, headers: { 'x-chart-type': 'echarts' }, data: { chartID: 'online', style } });
                return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(Error('cancelled'))));
            });
            const board = { id: 'b', dashboard: { variables: [], timeRange: { refresh: '5 seconds' } } };
            const panel = { id: 'p', type: 'Tql chart', w: 5, h: 5, chartOptions: {}, blockList: [], timeRange: { refresh: 'Off' }, tqlInfo: { path: 'p.tql', params: [] } };
            const scene = (tick: number) => <RecoilRoot><Chart pIsActiveTab pLoopMode pBoardInfo={board} pPanelInfo={panel}
                pChartVariableId="b" pParentWidth={600} pModifyState={{ state: false }} pSetModifyState={jest.fn()}
                pBoardTimeMinMax={{ min: 1000 + tick, max: 2000 + tick, autoRefresh: tick > 0 }} /></RecoilRoot>;
            const view = render(scene(0));
            const tick = async (n: number) => {
                await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
                view.rerender(scene(n));
                await act(async () => {});
            };
            for (let n = 1; n <= 120; n++) await tick(n);
            expect(signals.filter(signal => !signal?.aborted).length).toBeLessThanOrEqual(2);
            expect(signals.length).toBeGreaterThan(2);
            online = true;
            for (let n = 121; n <= 150; n++) await tick(n);
            expect(document.getElementById('online')).toBeInTheDocument();
            expect(signals[0].aborted).toBe(true);
        } finally { jest.useRealTimers(); }
    });

    test.each(['HTTP 503', 'network'])('a failed timer retry leaves the first slow TQL eligible and polling active (%s)', async failure => {
        jest.useFakeTimers();
        try {
            const success = { status: 200, headers: { 'x-chart-type': 'echarts' }, data: { chartID: 'recovered', style } };
            mockQuery.mockReset().mockResolvedValue(success)
                .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(success), 34000)));
            if (failure === 'network') mockQuery.mockRejectedValueOnce(new Error('offline'));
            else mockQuery.mockResolvedValueOnce({ status: 503, headers: { 'content-type': 'text/plain' }, data: 'offline' });
            renderTimedTql();
            await act(async () => { await jest.advanceTimersByTimeAsync(30000); });
            expect(mockQuery).toHaveBeenCalledTimes(2);
            expect(mockQuery.mock.calls[0][1].aborted).toBe(false);
            await act(async () => { await jest.advanceTimersByTimeAsync(4000); });
            expect(document.getElementById('recovered')).toBeInTheDocument();
            await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
            expect(mockQuery.mock.calls.length).toBeGreaterThan(2);
        } finally { jest.useRealTimers(); }
    });

    test('a slow error remains visible while the next periodic request is pending', async () => {
        jest.useFakeTimers();
        try {
            const panel = { ...DefaultChartOption, id: 'first', type: 'Line', timeRange: { refresh: '5 seconds' },
                blockList: [{ ...DefaultTagTableOption, table: 'T', tag: 'A', time: 'TIME' }] };
            const board = { id: 'b', dashboard: { panels: [panel], variables: [], timeRange: { start: 3000, end: 4000, refresh: 'Off' } } };
            mockConfig.mockReset().mockImplementation(() => new Promise(resolve => setTimeout(() =>
                resolve({ status: 500, headers: {}, data: { success: false, reason: 'timeout failed' } }), 34000)));
            render(<RecoilRoot><Chart pIsActiveTab pLoopMode pParentWidth={600} pPanelInfo={panel} pBoardInfo={board}
                pBoardTimeMinMax={{ min: 3000, max: 4000 }} pChartVariableId="b" pModifyState={{ state: false }} pSetModifyState={jest.fn()} /></RecoilRoot>);
            await act(async () => { await jest.advanceTimersByTimeAsync(34000); });
            expect(mockConfig).toHaveBeenCalledTimes(2);
            expect(screen.queryByText(/timeout failed/)).toBeInTheDocument();
            expect(screen.queryByTestId('chart-loading')).not.toBeInTheDocument();
        } finally { jest.useRealTimers(); }
    });

    test.each(['stalled', 'slow'])('a %s first TQL request cannot stop automatic refresh', async mode => {
        jest.useFakeTimers();
        try {
            const response = (chartID: string) => ({ status: 200, headers: { 'x-chart-type': 'echarts' }, data: { chartID, style } });
            let first!: () => void;
            let second!: () => void;
            mockQuery.mockReset().mockResolvedValue(response('fresh'))
                .mockImplementationOnce(() => new Promise(resolve => { first = () => resolve(response('slow')); }))
                .mockImplementationOnce(() => new Promise(resolve => { second = () => resolve(response('fresh')); }));
            const board = { id: 'b', dashboard: { variables: [], timeRange: { refresh: '5 seconds' } } };
            const panel = { id: 'p', type: 'Tql chart', w: 5, h: 5, chartOptions: {}, blockList: [], timeRange: { refresh: 'Off' }, tqlInfo: { path: 'p.tql', params: [] } };
            const scene = (tick: number) => <RecoilRoot><Chart pIsActiveTab pLoopMode pBoardInfo={board} pPanelInfo={panel}
                pChartVariableId="b" pParentWidth={600} pModifyState={{ state: false }} pSetModifyState={jest.fn()}
                pBoardTimeMinMax={{ min: 1000 + tick, max: 2000 + tick, autoRefresh: tick > 0 }} /></RecoilRoot>;
            const view = render(scene(0));
            const tick = async (n: number) => {
                await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
                view.rerender(scene(n));
                await act(async () => {});
            };
            for (let i = 1; i <= 5; i++) await tick(i);
            expect(mockQuery).toHaveBeenCalledTimes(1);
            for (let i = 6; i <= 24 && !second; i++) await tick(i);
            expect(second).toBeDefined();
            if (mode === 'slow') {
                await act(async () => first());
                expect(document.getElementById('slow')).toBeInTheDocument();
            }
            await act(async () => second());
            if (mode === 'stalled') await act(async () => first());
            expect(document.getElementById('fresh')).toBeInTheDocument();
            expect(document.getElementById('slow')).not.toBeInTheDocument();
            await tick(25);
            expect(mockQuery).toHaveBeenCalledTimes(3);
        } finally { jest.useRealTimers(); }
    });

    test('a failed retry keeps downloading the first visual asset until its script can run', async () => {
        jest.useFakeTimers();
        try {
            const success = { status: 200, headers: { 'x-chart-type': 'echarts' },
                data: { chartID: 'original', style, jsCodeAssets: ['/assets/slow.js'] } };
            mockQuery.mockReset().mockResolvedValueOnce(success)
                .mockResolvedValue({ status: 503, headers: { 'content-type': 'text/plain' }, data: 'offline' });
            const download = jest.fn().mockImplementation(async () => {
                await new Promise(resolve => setTimeout(resolve, 34000));
                return { ok: true, text: async () => '' };
            });
            global.fetch = download;
            renderTimedTql();
            await act(async () => {});
            for (let tick = 0; tick < 6; tick++) await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
            expect(mockQuery).toHaveBeenCalledTimes(2);
            expect(download.mock.calls[0][1].signal.aborted).toBe(false);
            await act(async () => { await jest.advanceTimersByTimeAsync(4000); });
            const script = document.querySelector('script[src="/assets/slow.js"]');
            if (surface === 'main') await act(async () => { script!.dispatchEvent(new Event('load')); });
            expect(document.getElementById('original')).toBeInTheDocument();
            expect(screen.queryByTestId('chart-error')).toBeNull();
        } finally { jest.useRealTimers(); }
    });

    test('a retry with a missing script leaves a slow first text response eligible and stops polling on text', async () => {
        jest.useFakeTimers();
        try {
            const report = { status: 200, headers: { 'content-type': 'text/markdown' }, data: '# Original' };
            mockQuery.mockReset().mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(report), 34_000)))
                .mockResolvedValue(scriptedVisual('missing'));
            global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 404 });
            renderTimedTql();
            await act(async () => { await jest.advanceTimersByTimeAsync(30_000); });
            expect(global.fetch).toHaveBeenCalledTimes(1);
            expect(mockQuery.mock.calls[0][1].aborted).toBe(false);
            await act(async () => { await jest.advanceTimersByTimeAsync(4000); });
            expect(screen.getByText('# Original')).toBeInTheDocument();
            await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
            expect(mockQuery).toHaveBeenCalledTimes(2);
        } finally { jest.useRealTimers(); }
    });

    test.each(['404', 'body', 'late 404'])('a failed script retry (%s) keeps the original 34-second download', async failure => {
        jest.useFakeTimers();
        try {
            mockQuery.mockReset().mockResolvedValueOnce(scriptedVisual('original')).mockResolvedValueOnce(scriptedVisual('broken'))
                .mockResolvedValue(visual('recovered'));
            const download = jest.fn().mockImplementationOnce(async () => {
                await new Promise(resolve => setTimeout(resolve, 34_000));
                return { ok: true, text: async () => '' };
            }).mockImplementationOnce(async () => {
                if (failure === 'late 404') await new Promise(resolve => setTimeout(resolve, 6000));
                if (failure === 'body') return { ok: true, text: async () => { throw new Error('broken response'); } };
                return { ok: false, status: 404 };
            });
            global.fetch = download;
            renderTimedTql();
            const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
            await act(async () => {});
            await advance(30_000);
            expect(download).toHaveBeenCalledTimes(2);
            expect(download.mock.calls[0][1].signal.aborted).toBe(false);
            await advance(4000);
            if (surface === 'main') await completeNativeScript('/assets/original.js');
            const original = document.getElementById('original');
            expect(original).toBeInTheDocument();
            if (failure === 'late 404') await advance(2000);
            expect(original).toBeInTheDocument();
            expect(screen.queryByText(/HTTP 404|broken response/)).toBeNull();
            await advance(5000);
            expect(document.getElementById('recovered')).toBeInTheDocument();
            expect(original).not.toBeInTheDocument();
        } finally { jest.useRealTimers(); }
    });

    test.each(['retry', 'manual'])('a pending retry lets the original draw, then yields to the successful %s request', async winner => {
        jest.useFakeTimers();
        try {
            const initial = 'slow-' + winner;
            mockQuery.mockReset().mockResolvedValueOnce(scriptedVisual(initial)).mockResolvedValueOnce(scriptedVisual('retry'))
                .mockResolvedValue(visual('manual'));
            let finish!: () => void;
            const download = jest.fn().mockImplementationOnce(async () => {
                await new Promise(resolve => setTimeout(resolve, 34_000));
                return { ok: true, text: async () => '' };
            }).mockImplementationOnce(async () => {
                // Ignore abort to exercise the ownership check after the body arrives.
                await new Promise<void>(resolve => { finish = resolve; });
                return { ok: true, text: async () => 'document.getElementById("retry").dataset.url = "/web/api/tql";' };
            });
            global.fetch = download;
            const manualRefresh = renderTimedTql();
            await act(async () => {});
            await act(async () => { await jest.advanceTimersByTimeAsync(34_000); });
            if (surface === 'main') await completeNativeScript('/assets/' + initial + '.js');
            expect(document.getElementById(initial)).toBeInTheDocument();
            expect(download).toHaveBeenCalledTimes(2);
            if (winner === 'manual') {
                manualRefresh();
                await act(async () => {});
                expect(download.mock.calls[1][1].signal.aborted).toBe(true);
            }
            await act(async () => { finish(); });
            if (winner === 'retry') {
                if (surface === 'main') await completeNativeScript('/assets/retry.js');
                if (surface === 'public') expect(document.getElementById(winner)).toHaveAttribute('data-url', window.location.origin + '/db/tql');
            } else expect(document.getElementById('retry')).toBeNull();
            expect(document.getElementById(winner)).toBeInTheDocument();
            expect(document.getElementById(initial)).toBeNull();
            expect(download).toHaveBeenCalledTimes(2);
        } finally { jest.useRealTimers(); }
    });

    test.each(['fetch', 'body'])('a stalled chart asset (%s) releases the next automatic draw', async stage => {
        jest.useFakeTimers();
        try {
            let release!: (source: string) => void;
            const stale = new Promise<string>(resolve => { release = resolve; });
            const response = (chartID: string) => ({ status: 200, headers: { 'x-chart-type': 'echarts' },
                data: { chartID, style, jsCodeAssets: ['/assets/shared.js'] } });
            mockQuery.mockReset().mockResolvedValueOnce(response('stale')).mockResolvedValue(response('fresh'));
            const download = jest.fn().mockImplementationOnce(async () => {
                if (stage === 'fetch') await stale;
                return { ok: true, text: () => stale };
            }).mockResolvedValue({ ok: true, text: async () => '' });
            global.fetch = download;
            const board = { id: 'b', dashboard: { variables: [], timeRange: { refresh: '5 seconds' } } };
            const panel = { id: 'p', type: 'Tql chart', w: 5, h: 5, chartOptions: {}, blockList: [], timeRange: { refresh: 'Off' }, tqlInfo: { path: 'p.tql', params: [] } };
            const scene = (tick: number) => <RecoilRoot><Chart pIsActiveTab pLoopMode pBoardInfo={board} pPanelInfo={panel}
                pChartVariableId="b" pParentWidth={600} pModifyState={{ state: false }} pSetModifyState={jest.fn()}
                pBoardTimeMinMax={{ min: 1000 + tick, max: 2000 + tick, autoRefresh: tick > 0 }} /></RecoilRoot>;
            const view = render(scene(0));
            await act(async () => {});
            expect(download).toHaveBeenCalledTimes(1);
            for (let i = 1; i <= 24 && download.mock.calls.length === 1; i++) {
                await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
                view.rerender(scene(i));
                await act(async () => {});
                if (i < 6) expect(mockQuery).toHaveBeenCalledTimes(1);
            }
            expect(download).toHaveBeenCalledTimes(2);
            expect(download.mock.calls[0][1].signal.aborted).toBe(true);
            if (surface === 'main') {
                // jsdom does not execute external scripts. Complete the fresh native script
                // so its URL and chart ID can be used again by the next draw.
                const script = Array.from(document.querySelectorAll('script[src="/assets/shared.js"]')).at(-1)!;
                await act(async () => { script.dispatchEvent(new Event('load')); });
            }
            await act(async () => { release('document.body.dataset.staleDraw = "yes"'); });
            expect(document.getElementById('fresh')).toBeInTheDocument();
            expect(document.getElementById('stale')).not.toBeInTheDocument();
            expect(document.body.dataset.staleDraw).toBeUndefined();
        } finally { jest.useRealTimers(); }
    });

    const retries = surface === 'main' ? ['404', 'late 404', 'tag error', 'ready'] : ['404', 'late 404', 'ready'];
    test.each(retries)('a retry waits for its script before replacing live series (%s)', async outcome => {
        jest.useFakeTimers();
        try {
            const panel = { ...DefaultChartOption, id: 'line', timeRange: { refresh: '5 seconds' },
                chartOptions: DefaultLineChartOption, transformBlockList: [],
                blockList: ['fast', 'slow'].map(tag => ({ ...DefaultTagTableOption, id: tag, table: 'SENSOR', tag, time: 'TIME', alias: tag })) };
            const board = { id: 'b', dashboard: { variables: [], timeRange: { refresh: 'Off' } } };
            const scripts: { id: string; url: string; code: string }[] = [];
            mockConfig.mockReset().mockImplementation(async (query: string) => {
                const { id, code } = generatedChartScript(query);
                const url = '/web/api/tql-assets/' + id + '.js';
                scripts.push({ id, url, code });
                return { status: 200, headers: {}, data: { chartID: id, style, jsCodeAssets: [url] } };
            });
            const ok = { ok: true, text: async () => 'window.runPanelScript(' + (scripts.length - 1) + ')' };
            const missing = { ok: false, status: 404 };
            let settle!: (response: unknown) => void;
            const download = jest.fn().mockResolvedValueOnce(ok)
                .mockImplementationOnce(() => new Promise(resolve => { settle = resolve; })).mockResolvedValue(missing);
            global.fetch = download;
            const reply = (value: number) => ({ json: () => ({ success: true, data: { columns: ['TIME', 'VALUE'], rows: [[1234, value]] } }) });
            // Let the second response arrive even after abort to check the generated script's ownership guard.
            const series = jest.fn().mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(reply(1)), 1000)))
                .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(reply(2)), 22_000)))
                .mockResolvedValue(reply(3));
            const option = { series: [{ data: [] }, { data: [] }], yAxis: [{}] };
            // jsdom has no Neo server. Run both script blocks emitted for the panel in server order.
            const run = (index: number) => {
                const { id, code, url } = scripts[index];
                const chart = { getDom: () => document.getElementById(id), getWidth: () => 600, getModel: () => ({}), setOption: jest.fn() };
                new Function('_chart', '_chartOption', 'fetch', code)(chart, option, series);
                if (surface === 'main') document.querySelector('script[src="' + url + '"]')!.dispatchEvent(new Event('load'));
            };
            Reflect.set(window, 'runPanelScript', run);
            const execute = (index: number) => act(async () => { if (surface === 'main') run(index); });
            const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
            const onQuerySuccess = jest.fn();
            const view = render(<RecoilRoot><Chart pIsActiveTab pLoopMode pParentWidth={600} pPanelInfo={panel} onQuerySuccess={onQuerySuccess}
                pBoardInfo={board} pChartVariableId="b" pModifyState={{ state: false }} pSetModifyState={jest.fn()}
                pBoardTimeMinMax={{ min: 1000, max: 2000 }} /></RecoilRoot>);
            await act(async () => {});
            await execute(0);
            const original = document.getElementById(scripts[0].id)!;
            const signal = series.mock.calls[1][1].signal;
            await advance(20_000);
            expect(download).toHaveBeenCalledTimes(2);
            if (surface === 'main') expect(onQuerySuccess).toHaveBeenCalledTimes(1);
            expect(option.series[0].data).toEqual([[1234, 1]]);
            expect(signal.aborted).toBe(false);
            expect(document.getElementById(scripts[0].id)).toBe(original);
            if (outcome === 'ready') {
                await act(async () => settle(ok));
                await execute(1);
                if (surface === 'main') expect(onQuerySuccess).toHaveBeenCalledTimes(2);
                expect(signal.aborted).toBe(true);
                await advance(2000);
                expect(option.series.map(s => s.data)).toEqual([[[1234, 3]], [[1234, 3]]]);
            } else {
                if (outcome === 'late 404') await advance(2000);
                if (outcome === 'tag error') {
                    await act(async () => settle(ok));
                    const tag = document.querySelector('script[src="' + scripts[1].url + '"]')!;
                    await act(async () => { tag.dispatchEvent(new Event('error')); });
                } else await act(async () => settle(missing));
                if (outcome !== 'late 404') await advance(2000);
                expect(signal.aborted).toBe(false);
                expect(option.series.map(s => s.data)).toEqual([[[1234, 1]], [[1234, 2]]]);
                expect(original).toBeInTheDocument();
                expect(view.container).not.toHaveTextContent('HTTP 404');
                if (surface === 'main') expect(onQuerySuccess).toHaveBeenCalledTimes(1);
                // The first ordinary refresh after both series finish must report a real failure.
                await advance(3000);
                expect(view.container).toHaveTextContent('HTTP 404');
            }
        } finally { Reflect.deleteProperty(window, 'runPanelScript'); jest.useRealTimers(); }
    });

    test('a panel timer follows the board source after SQL is edited', async () => {
        jest.useFakeTimers();
        try {
            mockBounds.mockReset().mockResolvedValue([[0, 14 * 3600e9]]);
            mockConfig.mockReset().mockResolvedValue({ status: 200, headers: {}, data: { success: true, data: { rows: [] } } });
            const panel = { ...DefaultChartOption, id: 'first', type: 'Line', timeRange: { refresh: '5 seconds' },
                blockList: [{ ...DefaultTagTableOption, table: 'T', tag: 'old', time: 'TIME',
                    customFullTyping: { use: true, dirty: true, text: 'SELECT TIME, VALUE FROM T' } }] };
            const source = { id: 'second', type: 'Line', blockList: [{ tag: 'new', time: 'TIME', timeType: 6 }] };
            const board = { id: 'b', dashboard: { panels: [panel, source], variables: [], timeRange: { start: 'last-1h', end: 'last', refresh: 'Off' } } };
            render(<RecoilRoot><Chart pIsActiveTab pLoopMode pParentWidth={600} pPanelInfo={panel} pBoardInfo={board}
                pBoardTimeMinMax={{ min: 13 * 3600e3, max: 14 * 3600e3 }} pChartVariableId="b" pModifyState={{ state: false }} pSetModifyState={jest.fn()} /></RecoilRoot>);
            await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
            expect(mockBounds).toHaveBeenCalledTimes(1);
            expect(mockBounds.mock.calls[0][0].tag).toBe('new');
        } finally {
            jest.useRealTimers();
        }
    });

    test('a peer paints while a theme is loading, and a failed theme allows a retry', async () => {
        const url = '/themes/' + surface + '-pending.js';
        mockQuery.mockReset().mockImplementation(async (path: string) => ({
            status: 200, headers: { 'x-chart-type': 'echarts' }, data: {
                chartID: path.split('?')[0], style, jsAssets: path.startsWith('first.tql?') ? [url] : [],
            },
        }));
        const board = { id: 'b', dashboard: { variables: [], timeRange: { refresh: '5 seconds' } } };
        const scene = (tick: number) => <RecoilRoot>{['first', 'peer'].map(id => <Chart key={id} pIsActiveTab pLoopMode
            pBoardInfo={board} pChartVariableId="b" pParentWidth={600} pModifyState={{ state: false }} pSetModifyState={jest.fn()}
            pBoardTimeMinMax={{ min: 1000 + tick, max: 2000 + tick, autoRefresh: tick > 0 }}
            pPanelInfo={{ id, type: 'Tql chart', w: 5, h: 5, chartOptions: {}, blockList: [], timeRange: { refresh: 'Off' }, tqlInfo: { path: id + '.tql', params: [] } }} />
        )}</RecoilRoot>;
        const view = render(scene(0));
        await act(async () => {});
        expect(document.getElementById('peer.tql')).toBeInTheDocument();
        const firstCalls = () => mockQuery.mock.calls.filter(([path]) => path.startsWith('first.tql?')).length;
        view.rerender(scene(1));
        await act(async () => {});
        expect(firstCalls()).toBe(1);
        const themeTag = () => document.querySelector<HTMLScriptElement>('script[src="' + url + '"]')!;
        await act(async () => {
            const tag = themeTag();
            tag.remove();
            tag.dispatchEvent(new Event('error'));
        });
        view.rerender(scene(2));
        await act(async () => {});
        expect(firstCalls()).toBe(2);
        await act(async () => { themeTag().dispatchEvent(new Event('load')); });
        expect(document.getElementById('first.tql')).toBeInTheDocument();
    });

    test.each(['Tql chart', 'Geomap'])('%s waits for JS, retries after download failure and fences the older response', async type => {
        const ids: string[] = [];
        const query = type === 'Geomap' ? mockConfig : mockQuery;
        query.mockReset().mockImplementation(async (tql: string) => {
            const id = type === 'Geomap' ? tql.match(/geomapID\('([^']+)'\)/)![1] : 'sameChart';
            ids.push(id);
            return { status: 200, headers: { 'x-chart-type': type === 'Geomap' ? 'geomap' : 'echarts' }, data: {
                [type === 'Geomap' ? 'geomapID' : 'chartID']: id, style, jsCodeAssets: ['/assets/' + id + '.js'],
            } };
        });
        const downloads: ((response: unknown) => void)[] = [];
        global.fetch = jest.fn(() => new Promise(resolve => { downloads.push(resolve); })) as jest.Mock;
        const panel = { ...DefaultChartOption, id: 'p', type, chartOptions: DefaultGeomapOpntion,
            blockList: [{ ...DefaultTagTableOption, table: 'EXAMPLE', tag: 'sensor', time: 'TIME' }], transformBlockList: [],
            tqlInfo: { path: 'chart.tql', params: [] } };
        const board = { id: 'b', dashboard: { variables: [], timeRange: { start: 0, end: 10000, refresh: '5 seconds' } } };
        const scene = (start: number, autoRefresh = false) => <RecoilRoot><Chart pIsActiveTab pLoopMode pParentWidth={600} pPanelInfo={panel}
            pBoardInfo={board} pChartVariableId="b" pModifyState={{ state: false }} pSetModifyState={jest.fn()}
            pBoardTimeMinMax={{ min: start, max: start + 1000, autoRefresh }} /></RecoilRoot>;
        const view = render(scene(1000));
        await act(async () => {});
        view.rerender(scene(2000, true));
        expect(query).toHaveBeenCalledTimes(1);
        await act(async () => downloads[0]({ ok: false, status: 503 }));
        view.rerender(scene(3000, true));
        await act(async () => {});
        expect(query).toHaveBeenCalledTimes(2);

        // A manual range change takes effect even while the second asset is pending.
        view.rerender(scene(4000));
        await act(async () => {});
        expect(query).toHaveBeenCalledTimes(3);
        if (type === 'Geomap') {
            expect(new Set(ids).size).toBe(3);
            for (const id of ids) expect(id).toMatch(/^[A-Za-z_]\w*$/);
        }
        await act(async () => downloads[1]({ ok: true, text: async () => 'document.body.dataset.staleDraw = "yes"' }));
        expect(document.body.dataset.staleDraw).toBeUndefined();
        view.rerender(scene(5000, true));
        expect(query).toHaveBeenCalledTimes(3);
        const host = screen.getByTestId(type === 'Geomap' ? 'geomap-host' : 'chart-host');
        const root = host.closest('[data-chart-request]') as HTMLElement;
        expect(root.dataset.chartAssetPending).toBeDefined();
        // The third render is still mounted while the fourth configuration is in flight.
        const respond = query.getMockImplementation()!;
        let finishConfig!: () => void;
        const slowConfig = new Promise<void>(resolve => { finishConfig = resolve; });
        query.mockImplementationOnce(async (tql: string) => {
            await slowConfig;
            return respond(tql);
        });
        view.rerender(scene(6000));
        await act(async () => downloads[2]({ ok: true, text: async () => 'document.body.dataset.staleDraw = "yes"' }));
        expect(document.body.dataset.staleDraw).toBeUndefined();
        await act(async () => finishConfig());
        expect(root.dataset.chartAssetPending).toBeDefined();
        view.unmount();
        expect(root.dataset.chartAssetPending).toBeUndefined();
        await act(async () => downloads[3]({ ok: true, text: async () => 'document.body.dataset.staleDraw = "yes"' }));
        expect(document.body.dataset.staleDraw).toBeUndefined();
    });
});

test.each(surfaces)('%s keeps a TQL visualization mounted until a time move receives its next result', async (_, Chart) => {
    const data = { chartID: 'tqlLegendOwner', style };
    const result = { status: 200, headers: { 'x-chart-type': 'echarts' }, data };
    mockQuery.mockReset().mockResolvedValue(result);
    const panel = { ...DefaultChartOption, id: 'p', type: 'Tql chart', tqlInfo: { path: 'p.tql', params: [] } };
    const board = { id: 'b', dashboard: { variables: [], timeRange: { start: 1000, end: 5000, refresh: 'Off' } } };
    const scene = (min: number) => <RecoilRoot><Chart pIsActiveTab pLoopMode={false} pPanelInfo={panel} pBoardInfo={board}
        pChartVariableId="generation" pParentWidth={600} pModifyState={{ state: false }} pSetModifyState={jest.fn()}
        pBoardTimeMinMax={{ min, max: min + 1000 }} /></RecoilRoot>;
    const view = render(scene(1000));
    await act(async () => {});
    const previous = screen.getByTestId('chart-host').firstElementChild;
    let finish!: (response: typeof result) => void;
    mockQuery.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    view.rerender(scene(2000));
    await act(async () => {});
    const waiting = previous?.isConnected;
    await act(async () => finish(result));
    expect(waiting).toBe(true);
    expect(screen.getByTestId('chart-host').firstElementChild).not.toBe(previous);
});

describe.each(surfaces)('%s map asset recovery', (_, Chart) => {
    test.each(['recenter', 'reuse', 'new center', 'new panel', 'untouched'])('built-in map during a 34s query and a winning retry (%s)', async mode => {
        jest.useFakeTimers();
        const defaults = { lat: 30, lng: 120 };
        const moved = { lat: 37.51, lng: 127.1 };
        const next = mode === 'new center' ? { lat: 31, lng: 121 } : defaults;
        const ids: string[] = [];
        mockConfig.mockReset().mockImplementation(async (query: string) => {
            const geomapID = query.match(/geomapID\('([^']+)'\)/)![1];
            if (ids.push(geomapID) === 3) await new Promise(resolve => setTimeout(resolve, 34_000));
            return { status: 200, headers: { 'x-chart-type': 'geomap' },
                data: { geomapID, style, jsCodeAssets: ['/' + geomapID + '_opt.js', '/' + geomapID + '.js'] } };
        });
        const createMap = () => {
            let center = defaults;
            let zoom = 4;
            return { remove: jest.fn(), invalidateSize: jest.fn(), getCenter: () => center, getZoom: () => zoom,
                setView: jest.fn((point: typeof center, level: number) => { center = point; zoom = level; }) };
        };
        // Neo can call setView even after the host gives it a reusable Leaflet instance.
        Reflect.set(window, 'drawNeoMap', (options: { map?: ReturnType<typeof createMap> }) => {
            const reused = !!options.map;
            options.map ??= createMap();
            if (!reused || mode !== 'reuse') options.map.setView(ids.length === 4 ? next : defaults, 4);
        });
        const source = (url: string) => {
            const id = url.slice(1).replace(/(_opt)?\.js$/, '');
            return url.endsWith('_opt.js') ? 'window.' + id + ' = {};' : 'window.drawNeoMap(window.' + id + ');';
        };
        global.fetch = jest.fn(async url => ({ ok: true, text: async () => source(url) })) as jest.Mock;
        const native = jest.spyOn(scriptRegistry, 'appendScriptAlways').mockImplementation(async url => { new Function(source(url))(); });
        try {
            const panel = { ...DefaultChartOption, id: 'p', type: 'Geomap', chartOptions: { ...DefaultGeomapOpntion, useAutoRefresh: false },
                blockList: [{ ...DefaultTagTableOption, table: 'EXAMPLE', tag: 'sensor', time: 'TIME' }], transformBlockList: [], timeRange: { refresh: 'Off' } };
            const board = { id: 'b', dashboard: { variables: [], timeRange: { refresh: '5 seconds' } } };
            const scene = (tick: number) => <RecoilRoot><Chart pIsActiveTab pLoopMode pParentWidth={600} pPanelInfo={panel} pBoardInfo={board}
                pChartVariableId={mode === 'new panel' && tick === 8 ? 'other' : 'b'} pModifyState={{ state: false }} pSetModifyState={jest.fn()}
                pBoardTimeMinMax={{ min: tick * 1000, max: tick * 1000 + 1000, autoRefresh: tick > 0 }} /></RecoilRoot>;
            const view = render(scene(0));
            const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
            const tick = async (index: number) => {
                await advance(5000);
                view.rerender(scene(index));
                await advance(0);
            };
            await advance(0);
            const first = Reflect.get(window, ids[0]).map;
            if (mode !== 'untouched') first.setView(moved, 15);
            await tick(1);
            expect(Reflect.get(window, ids[1]).map).toBe(first);
            const regular = [first.getCenter(), first.getZoom()];
            if (mode !== 'untouched') first.setView(moved, 15);
            for (let n = 2; n <= 8; n++) await tick(n);
            await advance(4100);
            expect(ids).toHaveLength(4);
            const replacement = Reflect.get(window, ids[3]).map;
            expect(replacement).not.toBe(first);
            expect(first.remove).toHaveBeenCalledTimes(1);
            expect(screen.getByTestId('geomap-host')).toContainElement(document.getElementById(ids[3]));
            const preserve = mode === 'recenter' || mode === 'reuse';
            expect([regular, [replacement.getCenter(), replacement.getZoom()]]).toEqual([
                mode === 'untouched' ? [defaults, 4] : [moved, 15], preserve ? [moved, 15] : [next, 4],
            ]);
            if (!preserve) expect(replacement.setView).toHaveBeenCalledTimes(1);
        } finally {
            native.mockRestore();
            Reflect.deleteProperty(window, 'drawNeoMap');
            jest.useRealTimers();
        }
    });

    test.each(['Geomap', 'Tql chart'])('%s clears its previous map on a hidden-tab 404 and retries only on activation or tick', async type => {
        const query = type === 'Geomap' ? mockConfig : mockQuery;
        const board = { id: 'b', dashboard: { variables: [], timeRange: { start: 1000, end: 5000, refresh: '5 seconds' } } };
        const panel = { ...DefaultChartOption, id: 'p', type, chartOptions: DefaultGeomapOpntion,
            blockList: [{ ...DefaultTagTableOption, table: 'EXAMPLE', tag: 'sensor', time: 'TIME' }], transformBlockList: [],
            tqlInfo: { path: 'map.tql', params: [] } };
        const first = { min: 1000, max: 2000 }, second = { min: 2000, max: 3000 };
        const scene = (range: typeof first & { autoRefresh?: boolean }, active: boolean) => <RecoilRoot><Chart pIsActiveTab={active} pLoopMode pParentWidth={600} pPanelInfo={panel}
            pBoardInfo={board} pBoardTimeMinMax={range} pChartVariableId="board" pModifyState={{ state: false }} pSetModifyState={jest.fn()} /></RecoilRoot>;
        let calls = 0;
        query.mockReset().mockImplementation(async () => {
            calls++;
            return { status: 200, headers: { 'x-chart-type': 'geomap' }, data: { geomapID: 'map' + calls, style, jsCodeAssets: calls === 2 || calls === 3 ? ['/missing.js'] : [] } };
        });
        const fail: ((response: unknown) => void)[] = [];
        global.fetch = jest.fn(() => new Promise(resolve => fail.push(resolve))) as jest.Mock;
        const view = render(scene(first, true));
        await act(async () => {});
        const root = view.container.querySelector<HTMLElement>('.chart-form')!;
        const oldMap = screen.getByTestId('geomap-host').firstChild;
        expect(root.dataset.processed).toBe('true');
        view.rerender(scene(second, true));
        await act(async () => {});
        view.rerender(scene(second, false));
        expect(oldMap?.isConnected).toBe(true);
        await act(async () => fail[0]({ ok: false, status: 404 }));
        expect(root).toHaveClass('chart-message-error');
        expect(root).toHaveTextContent('HTTP 404');
        expect(oldMap?.isConnected).toBe(false);
        expect(root.dataset.processed).toBeUndefined();
        expect(root.dataset.chartAssetPending).toBeUndefined();
        expect(calls).toBe(2);
        view.rerender(scene(second, true));
        await act(async () => {});
        expect(calls).toBe(3);
        await act(async () => fail[1]({ ok: false, status: 404 }));
        view.rerender(scene(second, true));
        await act(async () => {});
        expect(calls).toBe(3);
        view.rerender(scene({ ...second, autoRefresh: true }, true));
        await act(async () => {});
        expect(calls).toBe(4);
        expect(root).toHaveClass('chart-message-success');
        expect(screen.getByTestId('geomap-host').firstElementChild).toBeTruthy();
        expect(root.dataset.processed).toBe('true');
    });
});

test.each(surfaces)('%s a custom TQL clock follows its actual source until its group takes over', async (_, Chart) => {
    const panel = { id: 'q', type: 'Tql chart', w: 5, h: 5, chartOptions: {}, blockList: [], useCustomTime: true,
        timeRange: { start: 'last-1h', end: 'last', refresh: 'Off' },
        tqlInfo: { path: 'data.tql', params: [{ name: '$from_ms', value: 'f' }, { name: '$to_ms', value: 't' }] } };
    const source = (tag: string) => ({ id: 'data', type: 'Line', blockList: [
        { ...DefaultTagTableOption, type: 'tag', table: 'SYS.T', tag, name: 'NAME', time: 'TIME', timeType: 6, value: 'VALUE' },
    ] });
    const bounds = { min: 0, max: 1000 };
    mockBounds.mockReset().mockImplementation(async block => [[0, (block.tag === 'A' ? 10 : 14) * 3600e9]]);
    mockQuery.mockReset().mockResolvedValue({ status: 200, headers: { 'content-type': 'text/markdown' }, data: 'Live' });
    let sender: ReturnType<typeof usePanelTime>;
    function Sender() {
        sender = usePanelTime('sender');
        return null;
    }
    const scene = (tag: string) => <RecoilRoot><BoardTimeGroups groups={[{ id: 'g', name: 'G', panelIds: ['sender', 'q'] }]}>
        <Sender />
        <Chart pIsActiveTab pParentWidth={600} pPanelInfo={panel} pBoardTimeMinMax={bounds} pChartVariableId="b"
            pModifyState={{ state: false }} pSetModifyState={jest.fn()} pBoardInfo={{ id: 'b', dashboard: {
                panels: [source(tag), panel], variables: [], timeRange: { start: 0, end: 1000, refresh: 'Off' },
            } }} />
    </BoardTimeGroups></RecoilRoot>;
    const view = render(scene('A'));
    await act(async () => {});
    expect(mockQuery.mock.calls.at(-1)?.[0]).toBe('data.tql?f=32400000&t=36000000');
    await act(async () => { view.rerender(scene('B')); });
    expect(mockQuery.mock.calls.at(-1)?.[0]).toBe('data.tql?f=46800000&t=50400000');
    await act(async () => { sender!.setRange({ start: 1234, end: 5678 }); });
    expect(mockQuery.mock.calls.at(-1)?.[0]).toBe('data.tql?f=1234&t=5678');
    mockQuery.mockClear();
    await act(async () => { view.rerender(scene('A')); });
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockBounds).toHaveBeenCalledTimes(2);
});

test.each(['network', 'query', 'http', 'empty', 'empty-error', 'empty-zero', 'error-zero', 'zero-error', 'draw', 'success', 'superseded'])('only the first painted series changes the export range (%s)', async outcome => {
    const hour = 3600_000;
    const panel = { ...DefaultChartOption, id: 'line', type: 'Line', timeRange: { refresh: 'Off' },
        chartOptions: DefaultLineChartOption, transformBlockList: [],
        blockList: ['A', 'B'].map(tag => ({ ...DefaultTagTableOption, id: tag, table: 'SENSOR', tag, time: 'TIME', alias: tag })) };
    const board = { id: 'b', dashboard: { panels: [panel], variables: [], timeRange: { refresh: '5 seconds' } } };
    const onQuerySuccess = jest.fn();
    const scripts: { id: string; url: string; code: string }[] = [];
    mockConfig.mockReset().mockImplementation(async (query: string) => {
        const { id, code } = generatedChartScript(query);
        const url = '/assets/' + id + '.js';
        scripts.push({ id, url, code });
        return { status: 200, headers: {}, data: { chartID: id, style, jsCodeAssets: [url] } };
    });
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => '' });
    const scene = (end: number) => <RecoilRoot><Main pIsActiveTab pLoopMode pParentWidth={600} pPanelInfo={panel}
        pBoardInfo={board} pChartVariableId="b" pModifyState={{ state: false }} pSetModifyState={jest.fn()} onQuerySuccess={onQuerySuccess}
        pBoardTimeMinMax={{ min: (end - 1) * hour, max: end * hour, autoRefresh: end !== 14 }} /></RecoilRoot>;
    const view = render(scene(14));
    const run = async (index: number) => {
        await act(async () => {});
        const { id, code, url } = scripts[index];
        const element = document.getElementById(id)!;
        const chart = { getDom: () => element, getWidth: () => 300, getModel: () => ({}),
            setOption: jest.fn(option => {
                if (index && outcome === 'draw') throw Error('draw failed');
                element.textContent = option.graphic?.[0]?.style?.text ?? '';
            }) };
        const finish: (() => void)[] = [];
        const series = jest.fn<Promise<unknown>, [string, { signal: AbortSignal }]>(() => new Promise((resolve, reject) => {
            const second = finish.length === 1;
            finish.push(() => {
                if (index && outcome === 'network') return reject(Error('network down'));
                const failed = index && (outcome === 'http' || (second ? outcome.endsWith('-error') : outcome.startsWith('error-')));
                const empty = index && (outcome === 'empty' || (outcome.startsWith('empty-') && !second));
                resolve({ ok: !failed, status: failed ? 500 : 200, json: async () => ({
                    success: !(index && outcome === 'query'), data: { rows: empty ? [] : [[hour, 0]] },
                }) });
            });
        }));
        const option = { series: [{ data: [] }, { data: [] }], yAxis: [{}] };
        new Function('_chart', '_chartOption', 'fetch', code)(chart, option, series);
        await completeNativeScript(url);
        expect(series).toHaveBeenCalledTimes(2);
        return { finish, option, element, signal: series.mock.calls[0][1].signal };
    };
    const first = await run(0);
    const original = document.getElementById(scripts[0].id)!;
    expect(onQuerySuccess).not.toHaveBeenCalled();
    await act(async () => first.finish[1]());
    expect(onQuerySuccess.mock.calls).toMatchObject([[{ start: 13 * hour, end: 14 * hour }]]);
    await act(async () => first.finish[0]());
    view.rerender(scene(10));
    const next = await run(1);
    expect(onQuerySuccess).toHaveBeenCalledTimes(1);
    expect(view.container).toContainElement(original);
    expect(document.getElementById(scripts[0].id)).toBe(original);
    const candidate = next.element;
    expect(document.getElementById(scripts[1].id)).toBeNull();
    expect(candidate.isConnected).toBe(true);
    expect(view.container).not.toContainElement(candidate);
    if (outcome === 'superseded') {
        const clock = jest.spyOn(performance, 'now').mockReturnValue(performance.now() + 31_000);
        try {
            view.rerender(scene(18));
            const fresh = await run(2);
            expect(next.signal.aborted).toBe(false);
            expect(onQuerySuccess).toHaveBeenCalledTimes(1);
            await act(async () => fresh.finish[0]());
            expect(next.signal.aborted).toBe(true);
            expect(candidate).not.toBeInTheDocument();
            await act(async () => next.finish.forEach(finish => finish()));
            expect(next.option.series.map(item => item.data)).toEqual([[], []]);
            expect(onQuerySuccess.mock.calls).toMatchObject([[{ start: 13 * hour, end: 14 * hour }], [{ start: 17 * hour, end: 18 * hour }]]);
            view.unmount();
            expect(fresh.signal.aborted).toBe(true);
        } finally { clock.mockRestore(); }
        return;
    }
    await act(async () => {
        next.finish[0]();
        // A sibling can arrive between accepting a prepared node and React mounting it.
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(candidate.isConnected).toBe(true);
        if (outcome.startsWith('empty')) {
            expect(view.container).toContainElement(original);
            expect(candidate).not.toHaveTextContent('No data available');
            expect(onQuerySuccess).toHaveBeenCalledTimes(1);
        }
        next.finish[1]();
    });
    const expected = [[{ start: 13 * hour, end: 14 * hour }]];
    const hasData = ['success', 'empty-zero', 'zero-error', 'error-zero'].includes(outcome);
    if (hasData) {
        const point = [[hour, 0]];
        expect(next.option.series.map(item => item.data)).toEqual([
            outcome === 'success' || outcome === 'zero-error' ? point : [], outcome === 'zero-error' ? [] : point,
        ]);
        expected.push([{ start: 9 * hour, end: 10 * hour }]);
    }
    expect(onQuerySuccess.mock.calls).toMatchObject(expected);
    if (outcome === 'empty') {
        expect(next.option.series.map(item => item.data)).toEqual([[], []]);
        expect(view.container).toHaveTextContent('No data available');
        expect(view.container).not.toContainElement(original);
    } else expect(view.container).not.toHaveTextContent('No data available');
    expect(view.container).toContainElement(hasData || outcome === 'empty' ? candidate : original);
});

test.each(surfaces)('%s maps a visible second block with its own coordinates, shape, radius and color', async (_, Chart) => {
    const panel = { ...DefaultChartOption, type: 'Geomap', id: 'map', timeRange: { refresh: 'Off' },
        blockList: ['A', 'B'].map((tag, i) => ({ ...DefaultTagTableOption, table: 'SENSOR', tag, time: 'TIME', color: i ? 'green' : 'purple', isVisible: i > 0 })),
        chartOptions: { ...DefaultGeomapOpntion, coorLat: [0, 3], coorLon: [1, 2],
            marker: [{ shape: 'circle', radius: 1 }, { shape: 'rect', radius: 7 }] } };
    mockConfig.mockReset().mockResolvedValue({ status: 200, data: { success: true } });
    const board = { id: 'b', dashboard: { variables: [], timeRange: { refresh: 'Off' } } };
    render(<RecoilRoot><Chart pIsActiveTab pLoopMode pPanelInfo={panel} pBoardInfo={board} pParentWidth={600}
        pChartVariableId="b" pModifyState={{ state: false }} pSetModifyState={jest.fn()}
        pBoardTimeMinMax={{ min: 1000, max: 2000 }} /></RecoilRoot>);
    await act(async () => {});
    const script = mockConfig.mock.calls[0][0];
    expect(script).toContain('columnIdxList = [[3,2]]');
    expect(script).toContain('radiusList = [7]');
    expect(script).toContain('shapeList = ["rect"]');
    expect(script).toContain('colorList = ["green"]');
});

import { mountedCharts } from '../../panelTypes/chartPipeline/chartHandoff';
describe.each(surfaces)('%s generated chart host', (_, Chart) => {
    const panel = { ...DefaultChartOption, id: 'stable', type: 'Line', timeRange: { refresh: 'Off' }, chartOptions: DefaultLineChartOption,
        blockList: [{ ...DefaultTagTableOption, table: 'T', tag: 'A', time: 'TIME' }] };
    const board = { id: 'b', dashboard: { variables: [], timeRange: { refresh: 'Off' } } };
    const setup = () => {
        const publish = jest.fn();
        let script = '';
        const response = (query: string) => {
            const { id, code } = generatedChartScript(query);
            script = `(() => {
                const element = document.getElementById("${id}");
                const _chart = { getDom: () => element, getWidth: () => 300, getModel: () => ({}),
                    setOption: () => { element.textContent = 'painted'; } };
                const _chartOption = { series: [{}] };
                const fetch = async () => ({ ok: true, json: () => ({ success: true, data: { rows: [[1, 42]] } }) });
                ${code}
            })();`;
            return { status: 200, headers: {}, data: { chartID: id, style, jsCodeAssets: ['/assets/' + id + '.js'] } };
        };
        jest.spyOn(scriptRegistry, 'appendScriptAlways').mockImplementation(async () => { new Function(script)(); });
        jest.spyOn(console, 'error').mockImplementation(() => {});
        const download = jest.fn().mockResolvedValue({ ok: true, text: async () => script });
        global.fetch = download;
        const scene = (end: number, manual = false) => <RecoilRoot><Chart pIsActiveTab pPanelInfo={panel} pParentWidth={600}
            pBoardInfo={board} pChartVariableId="b" pModifyState={{ state: false }} onQuerySuccess={publish}
            pBoardTimeMinMax={{ min: end - 1000, max: end, autoRefresh: !manual && end > 2000 }} /></RecoilRoot>;
        return { scene, publish, response, download };
    };
    afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });
    test.each(['original 500', 'original throw', 'retry 500', 'retry throw', 'success before original failure', 'success before retry failure'])('%s during overlap', async order => {
        jest.useFakeTimers();
        const { scene, publish, response } = setup();
        const replies: ((success: boolean) => void)[] = [];
        mockConfig.mockReset().mockImplementation((query: string) => new Promise((resolve, reject) => {
            replies.push(success => {
                if (success) resolve(response(query));
                else if (order.endsWith('throw')) reject(new Error('offline'));
                else resolve({ status: 500, data: { reason: 'bad response' } });
            });
        }));
        const view = render(scene(2000));
        const root = screen.getByTestId('chart');
        const host = screen.getByTestId('chart-host');
        expect(mountedCharts.has(root)).toBe(true);
        await act(async () => { await jest.advanceTimersByTimeAsync(31000); });
        view.rerender(scene(3000));
        expect(replies).toHaveLength(2);
        const winner = order.includes('original') ? 1 : 0;
        for (const success of [order.startsWith('success'), !order.startsWith('success')]) {
            await act(async () => replies[success ? winner : 1 - winner](success));
            expect(screen.queryByTestId('chart-host')).toBe(host);
            expect(mountedCharts.has(root)).toBe(true);
        }
        expect(host).toHaveTextContent('painted');
        expect(host).toBeVisible();
        expect(publish).toHaveBeenCalledTimes(1);
        expect(publish).toHaveBeenCalledWith(expect.objectContaining({ end: winner ? 3000 : 2000, interval: expect.any(Object) }));
        mockConfig.mockResolvedValueOnce({ status: 500, data: { reason: 'failed again' } });
        view.rerender(scene(4000, true));
        await act(async () => {});
        expect(host).not.toBeVisible();
        expect(host.childElementCount).toBe(0);
        expect(root.dataset.processed).toBeUndefined();
        expect(screen.getAllByTestId('chart-error')).toHaveLength(1);
        view.unmount();
        expect(mountedCharts.has(root)).toBe(false);
    });
    test('a failed JS download keeps the hidden host for the next success', async () => {
        const { scene, response, download } = setup();
        mockConfig.mockReset().mockImplementation(response);
        download.mockResolvedValueOnce({ ok: false, status: 500 });
        const view = render(scene(2000));
        const host = screen.getByTestId('chart-host');
        await act(async () => {});
        expect(screen.queryByTestId('chart-host')).toBe(host);
        expect(host).not.toBeVisible();
        expect(screen.getAllByTestId('chart-error')).toHaveLength(1);
        view.rerender(scene(3000));
        await act(async () => {});
        expect(screen.getByTestId('chart-host')).toBe(host);
        expect(host).toHaveTextContent('painted');
        expect(host).toBeVisible();
    });
});
