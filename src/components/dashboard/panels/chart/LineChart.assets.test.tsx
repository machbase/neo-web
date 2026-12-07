import { act, render, screen } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import Main from './LineChart';
import Public from '@/public-dashboard/components/panels/chart/LineChart';
import { DefaultChartOption, DefaultGeomapOpntion, DefaultTagTableOption } from '@/utils/eChartHelper';

const mockQuery = jest.fn();
const mockConfig = jest.fn();
jest.mock('@/api/repository/machiot', () => ({ getTqlScripts: (...args: any[]) => mockQuery(...args), getTqlChart: (...args: any[]) => mockConfig(...args) }));
jest.mock('@/public-dashboard/api/repository/machiot', () => ({ getTqlScripts: (...args: any[]) => mockQuery(...args), getTqlChart: (...args: any[]) => mockConfig(...args) }));
jest.mock('@/plugin/echartsRuntime', () => ({ ...jest.requireActual('@/plugin/echartsRuntime'), getEcharts: () => undefined, loadEcharts: async () => undefined }));
jest.mock('@/components/worksheet/Markdown', () => ({ Markdown: () => null }));
jest.mock('@/public-dashboard/components/worksheet/Markdown', () => ({ Markdown: () => null }));

const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });
const style = { width: '300px', height: '130px' };
const surfaces = [['main', Main], ['public', Public]] as const;

describe.each(surfaces)('%s visual refresh', (surface, Chart) => {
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
