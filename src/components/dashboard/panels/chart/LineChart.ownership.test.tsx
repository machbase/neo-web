import { act, fireEvent, render, screen } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Main from '../Panel';
import Public from '@/public-dashboard/components/panels/Panel';
import PublicDashboardView from '@/public-dashboard/components/Dashboard/DashboardView';

const mockQuery = jest.fn();
jest.mock('@/api/repository/machiot', () => ({ getTqlScripts: (...args: any[]) => mockQuery(...args) }));
jest.mock('@/public-dashboard/api/repository/machiot', () => ({
    executeQuery: jest.fn(async () => ({ success: false })),
    getTqlScripts: (...args: any[]) => mockQuery(...args),
}));
jest.mock('@/plugin/echartsRuntime', () => ({ ...jest.requireActual('@/plugin/echartsRuntime'), getEcharts: () => undefined, loadEcharts: async () => undefined }));
jest.mock('mermaid', () => ({ initialize: jest.fn(), run: jest.fn() }));

const originalFetch = global.fetch;
beforeEach(() => {
    mockQuery.mockReset();
    jest.useFakeTimers();
});
afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
});
const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const delayed = (ms: number, response: unknown) => () => new Promise(resolve => setTimeout(() => resolve(response), ms));
const style = { width: '300px', height: '130px' };
const panel = { id: 'p', type: 'Tql chart', w: 5, h: 5, chartOptions: {}, blockList: [],
    timeRange: { refresh: '5 seconds' }, tqlInfo: { path: 'p.tql', params: [] } };

function mountPanel(Chart: typeof Main | typeof Public, id = 'p') {
    const board = { id: 'b', dashboard: { variables: [], timeRange: { start: 1000, end: 2000, refresh: 'Off' } } };
    const scene = (refresh = false) => <RecoilRoot><Chart pIsActiveTab pLoopMode pBoardInfo={board} pPanelInfo={{ ...panel, id }}
        pChartVariableId={refresh ? 'new' : 'b'} pParentWidth={600} pModifyState={{ state: false }} pSetModifyState={jest.fn()}
        pBoardTimeMinMax={{ min: 1000, max: 2000, refresh }} /></RecoilRoot>;
    const view = render(scene());
    return { root: view.container.querySelector<HTMLElement>('.chart-form')!, manual: () => view.rerender(scene(true)) };
}

test.each([['main', Main], ['public', Public]] as const)('%s keeps typed HTML through a late automatic success and remounts on manual refresh', async (_, Chart) => {
    const response = { status: 200, headers: { 'content-type': 'text/html' }, data: '<form><input name="city" value="default" /></form>' };
    // Even a transport ignoring abort can deliver this retry after the user starts typing.
    mockQuery.mockImplementationOnce(delayed(31_000, response)).mockImplementationOnce(delayed(20_000, response)).mockResolvedValue(response);
    const { root, manual } = mountPanel(Chart);
    await advance(31_000);
    expect(mockQuery).toHaveBeenCalledTimes(2);
    const input = () => root.querySelector<HTMLInputElement>('input[name=city]') ??
        Array.from(root.querySelectorAll('*')).map(node => node.shadowRoot?.querySelector<HTMLInputElement>('input[name=city]')).find(Boolean)!;
    const first = input();
    fireEvent.input(first, { target: { value: 'Seoul' } });
    await advance(20_000);
    expect(input()).toBe(first);
    expect(input()).toHaveValue('Seoul');
    expect(mockQuery).toHaveBeenCalledTimes(2);
    manual();
    await advance(0);
    expect(mockQuery).toHaveBeenCalledTimes(3);
    expect(input()).not.toBe(first);
    expect(input()).toHaveValue('default');
});

const chart = (chartID: string, code?: string) => ({ status: 200, headers: { 'x-chart-type': 'echarts' },
    data: { chartID, style, jsCodeAssets: code ? ['/assets/' + code + '.js'] : [] } });
async function nativeEvent(code: string, event: 'load' | 'error') {
    const script = Array.from(document.querySelectorAll('script[src="/assets/' + code + '.js"]')).at(-1)!;
    expect(script).toBeInTheDocument();
    await act(async () => { script.dispatchEvent(new Event(event)); });
}

test.each(['error', 'load'] as const)('a native retry replaces the 31s chart only after execution (%s)', async event => {
    mockQuery.mockImplementationOnce(delayed(31_000, chart('first', 'first')))
        .mockImplementationOnce(delayed(2000, chart('retry', 'retry'))).mockResolvedValue(chart('next'));
    global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '' });
    const { root } = mountPanel(Main);
    await advance(31_000);
    await nativeEvent('first', 'load');
    const first = document.getElementById('first')!;
    expect(root).toContainElement(first);
    const owner = root.dataset.chartRequest;
    await advance(1000);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    const stillVisible = first.isConnected && root.dataset.chartRequest === owner;
    const retry = document.getElementById('retry')!;
    // A successful prefetch can still be followed by a 404 on the external script.
    await nativeEvent('retry', event);
    expect(stillVisible).toBe(true);
    expect(root).toContainElement(event === 'error' ? first : retry);
    expect(event === 'error' ? retry : first).not.toBeInTheDocument();
    expect(root.dataset.chartRequest === owner).toBe(event === 'error');
    expect(root.dataset.chartAssetPending).toBeUndefined();
    expect(root.dataset.processed).toBe('true');
    await advance(3000);
    expect(root).toContainElement(document.getElementById('next'));
});

test('a failed native retry keeps the slower first response eligible', async () => {
    mockQuery.mockImplementationOnce(delayed(34_000, chart('slow')))
        .mockResolvedValueOnce(chart('bad', 'bad'));
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => '' });
    const { root } = mountPanel(Main);
    await advance(30_000);
    await nativeEvent('bad', 'error');
    await advance(4000);
    expect(root).toContainElement(document.getElementById('slow'));
    expect(root).not.toHaveClass('chart-message-error');
});

test.each([false, true])('board ticks keep zoom and applying a new city resets it (same initial position: %s)', async samePosition => {
    const seoul = { lat: 37.56, lng: 126.99 };
    const cities = { seoul, busan: samePosition ? seoul : { lat: 35.16, lng: 129.06 } };
    const create = jest.fn((city: keyof typeof cities) => {
        let center = cities[city];
        let zoom = 8;
        return { city, remove: jest.fn(), getCenter: () => center, getZoom: () => zoom,
            setView: (next: typeof center, level: number) => { center = next; zoom = level; } };
    });
    Reflect.set(window, 'createCityMap', create);
    try {
        const item = { ...panel, title: 'Map', x: 0, y: 0, w: 8, h: 7, timeRange: { refresh: 'Off' },
            tqlInfo: { path: 'city.tql', params: [{ name: '{{city}}', value: 'city' }] } };
        const values = Object.keys(cities).map(value => ({ id: value, value }));
        const variable = { id: 'v', label: 'Location', key: '{{city}}', valueList: values, use: values[0] };
        const file = JSON.stringify({ dashboard: { title: 'Map', panels: [item], variables: [variable],
            timeRange: { start: 'now-1h', end: 'now', refresh: '30 seconds' } } });
        global.fetch = jest.fn(async (url: string) => ({ ok: true, text: async () => url.endsWith('.js')
            ? 'var cityMap = { map: window.createCityMap("' + url.slice(1, -3) + '") };' : file })) as jest.Mock;
        mockQuery.mockImplementation(async (path: string) => ({ status: 200, headers: { 'x-chart-type': 'geomap' },
            data: { geomapID: 'cityMap', style, jsCodeAssets: ['/' + path.split('=').at(-1) + '.js'] } }));
        render(<RecoilRoot><MemoryRouter initialEntries={['/board/live.dsh']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <Routes><Route path="/*" element={<PublicDashboardView />} /></Routes>
        </MemoryRouter></RecoilRoot>);
        await advance(500);
        const current = () => create.mock.results.at(-1)!.value;
        const first = current();
        expect(first.city).toBe('seoul');
        const moved = { lat: 37.51, lng: 127.1 };
        first.setView(moved, 15);
        await advance(30_000);
        expect(current()).not.toBe(first);
        expect([current().getCenter(), current().getZoom()]).toEqual([moved, 15]);
        fireEvent.click(screen.getByText('seoul'));
        fireEvent.click(screen.getAllByText('seoul').at(-1)!);
        fireEvent.click(screen.getByText('busan'));
        fireEvent.click(screen.getByText(/^Apply$/i));
        await advance(500);
        expect([current().city, current().getCenter(), current().getZoom()]).toEqual(['busan', cities.busan, 8]);
    } finally {
        Reflect.deleteProperty(window, 'createCityMap');
        localStorage.removeItem('view');
    }
});

test('a native retry cannot cancel a fresh download started by the 31s response', async () => {
    mockQuery.mockImplementationOnce(delayed(31_000, chart('firstDownload', 'firstDownload')))
        .mockImplementationOnce(delayed(2000, chart('failed', 'failed')));
    const download = jest.fn().mockImplementationOnce(delayed(2000, { ok: true, text: async () => '' }))
        .mockResolvedValue({ ok: true, text: async () => '' });
    global.fetch = download;
    const { root } = mountPanel(Main);
    await advance(31_000);
    await advance(1000);
    await nativeEvent('failed', 'error');
    await advance(1000);
    expect(download.mock.calls[0][1].signal.aborted).toBe(false);
    await nativeEvent('firstDownload', 'load');
    expect(root).toContainElement(document.getElementById('firstDownload'));
});

test('a manual refresh wins while another panel continues using the retry chart ID', async () => {
    mockQuery.mockImplementationOnce(delayed(31_000, chart('beforeManual')))
        .mockImplementationOnce(delayed(31_000, chart('sharedName')))
        .mockImplementationOnce(delayed(2000, chart('sharedName', 'lateRetry')))
        .mockImplementationOnce(delayed(2000, chart('peerReady', 'peerReady')))
        .mockResolvedValue(chart('manualWinner'));
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => '' });
    const first = mountPanel(Main, 'first');
    const peer = mountPanel(Main, 'second');
    await advance(31_000);
    const original = document.getElementById('beforeManual')!;
    expect(first.root).toContainElement(original);
    expect(peer.root).toContainElement(document.getElementById('sharedName'));
    await advance(1000);
    const candidate = document.getElementById('sharedName')!;
    await nativeEvent('peerReady', 'load');
    expect(peer.root).toContainElement(document.getElementById('peerReady'));
    expect(first.root).toContainElement(original);
    first.manual();
    await advance(0);
    const manual = document.getElementById('manualWinner')!;
    expect(first.root).toContainElement(manual);
    await nativeEvent('lateRetry', 'load');
    expect(first.root).toContainElement(manual);
    expect(candidate).not.toBeInTheDocument();
    expect(peer.root).toContainElement(document.getElementById('peerReady'));
});

test.each(['error', 'load'] as const)('a native retry with the same ID leaves a slow download eligible until execution (%s)', async event => {
    mockQuery.mockResolvedValueOnce(chart('sharedChart', 'originalAsset')).mockResolvedValueOnce(chart('sharedChart', 'retryAsset'));
    const ok = { ok: true, text: async () => '' };
    const download = jest.fn().mockImplementationOnce(delayed(34_000, ok)).mockResolvedValue(ok);
    global.fetch = download;
    const { root } = mountPanel(Main);
    await advance(0);
    const owner = root.dataset.chartRequest;
    await advance(30_000);
    const candidate = document.getElementById('sharedChart');
    const cancelledEarly = download.mock.calls[0][1].signal.aborted;
    await nativeEvent('retryAsset', event);
    await advance(4000);
    if (event === 'error') await nativeEvent('originalAsset', 'load');
    expect(cancelledEarly).toBe(false);
    expect(download.mock.calls[0][1].signal.aborted).toBe(event === 'load');
    expect(root.dataset.chartRequest === owner).toBe(event === 'error');
    expect(root).toContainElement(document.getElementById('sharedChart'));
    expect(candidate === document.getElementById('sharedChart')).toBe(event === 'load');
    expect(root.dataset.processed).toBe('true');
    expect(root.dataset.chartAssetPending).toBeUndefined();
});

test.each(['error', 'load'] as const)('a native map retry transfers the node and map together only after both tags execute (%s)', async event => {
    const id = 'trackedMap';
    const response = (name: string) => ({ status: 200, headers: { 'x-chart-type': 'geomap' },
        data: { geomapID: id, style, jsCodeAssets: ['/assets/' + name + '_opt.js', '/assets/' + name + '.js'] } });
    mockQuery.mockImplementationOnce(delayed(31_000, response('originalMap')))
        .mockImplementationOnce(delayed(2000, response('replacementMap')));
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => '' });
    const { root } = mountPanel(Main);
    await advance(31_000);
    const original = { map: { remove: jest.fn(), getZoom: () => 4, getCenter: () => ({ lat: 30, lng: 120 }) } };
    Reflect.set(window, id, original);
    await nativeEvent('originalMap_opt', 'load');
    await nativeEvent('originalMap', 'load');
    const first = document.getElementById(id)!;
    expect(root).toContainElement(first);
    const owner = root.dataset.chartRequest;
    await advance(1000);
    const second = document.getElementById(id)!;
    const replacement = { map: { ...original.map, remove: jest.fn() } };
    Reflect.set(window, id, replacement);
    await nativeEvent('replacementMap_opt', 'load');
    const keptFirst = root.contains(first) && root.dataset.chartRequest === owner;
    await nativeEvent('replacementMap', event);
    expect(keptFirst).toBe(true);
    expect(root).toContainElement(event === 'load' ? second : first);
    expect(document.getElementById(id)).toBe(event === 'load' ? second : first);
    expect(Reflect.get(window, id)).toBe(event === 'load' ? replacement : original);
    expect(original.map.remove).toHaveBeenCalledTimes(event === 'load' ? 1 : 0);
    expect(replacement.map.remove).toHaveBeenCalledTimes(event === 'error' ? 1 : 0);
    expect(root.dataset.processed).toBe('true');
});

test('a reassigned script URL can still recover the original after a failed tag', async () => {
    mockQuery.mockResolvedValueOnce(chart('oldFileOwner', 'reusedFile')).mockResolvedValueOnce(chart('newFileOwner', 'reusedFile'));
    const download = jest.fn().mockImplementationOnce((_url, { signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    })).mockResolvedValue({ ok: true, text: async () => '' });
    global.fetch = download;
    const { root } = mountPanel(Main);
    await advance(0);
    await advance(30_000);
    expect(download.mock.calls[0][1].signal.aborted).toBe(true);
    expect(download).toHaveBeenCalledTimes(2);
    await nativeEvent('reusedFile', 'error');
    await nativeEvent('reusedFile', 'load');
    expect(root).toContainElement(document.getElementById('oldFileOwner'));
    expect(document.getElementById('newFileOwner')).toBeNull();
    expect(root.dataset.processed).toBe('true');
});
