import { act, render, screen } from '@testing-library/react';
import { ShowVisualization as Main } from './ShowVisualization';
import { ShowVisualization as Public } from '@/public-dashboard/components/tql/ShowVisualization';
import { appendScriptAlways, appendScriptOnce } from '@/assets/ts/ScriptRegister';
import * as echarts from 'echarts';
import { createRef } from 'react';
import { geomapRequestId } from '@/components/dashboard/extensions/useChartRequest';

jest.mock('@/plugin/echartsRuntime', () => ({ ...jest.requireActual('@/plugin/echartsRuntime'), loadEcharts: async () => undefined }));
jest.mock('@/assets/ts/ScriptRegister', () => ({
    ...jest.requireActual('@/assets/ts/ScriptRegister'),
    appendScriptOnce: jest.fn(),
    appendScriptAlways: jest.fn(),
}));
const surfaces = [['main', Main], ['public', Public]] as const;
const style = { width: '200px', height: '100px' };
const originalFetch = global.fetch;
beforeEach(() => {
    jest.mocked(appendScriptOnce).mockResolvedValue(undefined);
    jest.mocked(appendScriptAlways).mockImplementation(async (url: string) => {
        // Simulate browser <script src={url}> reading from the HTTP cache populated by fetch(cache:'reload').
        const response = await global.fetch(url, { cache: 'default' } as RequestInit);
        const source = await response.text();
        (0, eval)(source);
    });
});
afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
    Reflect.deleteProperty(window, 'echarts');
    Reflect.deleteProperty(window, 'createTestMap');
    Reflect.deleteProperty(window, 'finishOldChart');
});

test.each(surfaces)('%s ignores an older theme that finishes after the next chart', async (_, Visual) => {
    let finish!: () => void;
    const slow = new Promise<void>(resolve => { finish = resolve; });
    jest.mocked(appendScriptOnce).mockImplementation(url => url === 'old.js' ? slow : Promise.resolve());
    const scene = (id: string) => <Visual pLoopMode={false} pData={{ chartID: id, jsAssets: [id + '.js'], style }} />;
    const view = render(scene('old'));
    await act(async () => {});
    view.rerender(scene('new'));
    await act(async () => {});
    const element = screen.getByTestId('chart-host').firstElementChild;
    expect(element?.id).toBe('new');
    await act(async () => finish());
    expect(screen.getByTestId('chart-host').firstElementChild).toBe(element);
});

test.each(surfaces)('%s ignores a late script body even if both responses have the same map ID', async (_, Visual) => {
    let finish!: (code: string) => void;
    const slow = new Promise<string>(resolve => { finish = resolve; });
    let phase = 0;
    global.fetch = jest.fn((_url: string, init?: RequestInit) => {
        if (init?.cache === 'default') return Promise.resolve({ ok: true, text: async () => 'document.body.dataset.mapDraw = "new"' });
        phase += 1;
        return Promise.resolve(phase === 1
            ? { ok: true, text: () => slow }
            : { ok: true, text: async () => 'document.body.dataset.mapDraw = "new"' });
    }) as jest.Mock;
    const scene = () => <Visual pLoopMode pPanelType="Tql chart" pPanelId="panel" pData={{ geomapID: 'map', jsCodeAssets: ['/map.js'], style }} />;
    const view = render(scene());
    await act(async () => {});
    view.rerender(scene());
    await act(async () => {});
    expect(document.body.dataset.mapDraw).toBe('new');
    await act(async () => finish('document.body.dataset.mapDraw = "old"'));
    expect(document.body.dataset.mapDraw).toBe('new');
    delete document.body.dataset.mapDraw;
});

// Neo's _opt.js declares a global with var. Its draw script creates the Leaflet map and
// tiles only if the options have no map yet, just like mods/codec/internal/geomap.
function mapResponse(id: string, tile: string) {
    const optionUrl = '/' + id + '_opt.js';
    const drawUrl = '/' + id + '.js';
    global.fetch = jest.fn(async url => ({
        ok: true,
        text: async () => url === optionUrl ? `var ${id} = {};`
            : `if (!${id}.map) ${id}.map = window.createTestMap(document.getElementById("${id}"), "${tile}");`,
    })) as jest.Mock;
    return { geomapID: id, jsCodeAssets: [optionUrl, drawUrl], style };
}

function createTestMap(element: HTMLElement, tile: string) {
    const control = document.createElement('button');
    control.className = 'leaflet-control-zoom';
    element.appendChild(control);
    const handler = () => ({ enable: jest.fn(), disable: jest.fn() });
    return { element, tile, dragging: handler(), keyboard: handler(), doubleClickZoom: handler(), scrollWheelZoom: handler(),
        remove: jest.fn(() => control.remove()), invalidateSize: jest.fn() };
}

describe.each(surfaces)('%s TQL response', (surface, Visual) => {
    test.each([undefined, 'Tql chart'])('map for panel type %s keeps Leaflet controls, replaces tiles and releases its globals', async panelType => {
        Reflect.set(window, 'createTestMap', createTestMap);
        const prefix = 'Map_' + surface + (panelType ? '_panel' : '_editor');
        const ids = [prefix + '1', prefix + '2'];
        const globals = () => ids.filter(id => Reflect.get(window, id)?.map);
        const scene = (id: string, tile: string) => <Visual pLoopMode pPanelType={panelType} pChartOpt={{ useZoomControl: false }}
            pPanelId="panel" pData={mapResponse(id, tile)} />;
        const view = render(scene(ids[0], 'first.png'));
        await act(async () => {});
        const first = Reflect.get(window, ids[0]).map;
        expect(globals()).toEqual([ids[0]]);
        expect(first.tile).toBe('first.png');
        view.rerender(scene(ids[1], 'second.png'));
        await act(async () => {});
        const second = Reflect.get(window, ids[1]).map;
        const control = second.element.querySelector('.leaflet-control-zoom');
        expect(globals()).toEqual([ids[1]]);
        expect(second.tile).toBe('second.png');
        expect(control.style.visibility).toBe('');
        view.unmount();
        expect(globals()).toEqual([]);
        for (const map of [first, second]) {
            expect(map.remove).toHaveBeenCalledTimes(1);
            for (const key of ['dragging', 'keyboard', 'doubleClickZoom', 'scrollWheelZoom']) {
                expect(map[key].enable).not.toHaveBeenCalled();
                expect(map[key].disable).not.toHaveBeenCalled();
            }
        }
    });

    test.each([true, false])('two maps with the same ID keep the surviving map (close first owner: %s)', async closeFirst => {
        const create = jest.fn(createTestMap);
        Reflect.set(window, 'createTestMap', create);
        const id = 'Map_shared_' + surface;
        const scene = (tile: string) => <Visual pLoopMode pData={mapResponse(id, tile)} />;
        const first = render(scene('first.png'));
        await act(async () => {});
        const options = Reflect.get(window, id);
        const peer = render(scene('second.png'));
        await act(async () => {});
        const second = create.mock.results[1].value;
        expect(peer.container).toContainElement(second.element);
        expect(second.tile).toBe('second.png');
        expect(Reflect.get(window, id)).toBe(options);
        const [closing, remaining] = closeFirst ? [first, peer] : [peer, first];
        const [closed, survivor] = closeFirst ? [options.map, second] : [second, options.map];
        closing.unmount();
        expect(closed.remove).toHaveBeenCalledTimes(1);
        expect(Reflect.get(window, id)?.map).toBe(survivor);
        expect(document.getElementById(id)).toBe(survivor.element);
        expect(survivor.remove).not.toHaveBeenCalled();
        remaining.unmount();
        expect(Reflect.get(window, id)).toBeUndefined();
    });

    test('a new response with the same ID reads the newly generated tile script', async () => {
        Reflect.set(window, 'createTestMap', createTestMap);
        const id = 'Map_fixed_' + surface;
        let tile = 'first.png';
        const data = mapResponse(id, tile);
        // Neo can overwrite the same URL within its Last-Modified header's one-second resolution.
        const cache = new Map<string, string>();
        global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
            const source = url.endsWith('_opt.js') ? `var ${id} = {};`
                : `${id}.map ??= window.createTestMap(document.getElementById("${id}"), "${tile}");`;
            if (init?.cache === 'no-store' || init?.cache === 'reload' || !cache.has(url)) cache.set(url, source);
            return { ok: true, text: async () => cache.get(url) };
        }) as jest.Mock;
        const scene = () => <Visual pLoopMode pData={{ ...data }} />;
        const view = render(scene());
        await act(async () => {});
        expect(Reflect.get(window, id).map.tile).toBe('first.png');
        tile = 'second.png';
        view.rerender(scene());
        await act(async () => {});
        expect(Reflect.get(window, id).map.tile).toBe('second.png');
        view.unmount();
        expect(Reflect.get(window, id)).toBeUndefined();
    });

    test('only a built-in map reuses the view and applies the explicit zoom toggle', async () => {
        Reflect.set(window, 'createTestMap', createTestMap);
        const panel = createRef<HTMLDivElement>();
        const scene = (request: number, zoom: boolean) => <div ref={panel} data-chart-request={request}>
            <Visual pPanelType="Geomap" pPanelRef={panel} pChartRequest={request} pLoopMode pChartOpt={{ useZoomControl: zoom }}
                pData={mapResponse(geomapRequestId(request), 'tiles.png')} />
        </div>;
        const view = render(scene(1, false));
        await act(async () => {});
        const map = Reflect.get(window, geomapRequestId(1)).map;
        expect(map.dragging.disable).toHaveBeenCalledTimes(1);
        view.rerender(scene(2, true));
        await act(async () => {});
        expect(Reflect.get(window, geomapRequestId(2)).map).toBe(map);
        expect(Reflect.get(window, geomapRequestId(1))).toBeUndefined();
        expect(map.dragging.enable).toHaveBeenCalledTimes(1);
        view.unmount();
        expect(Reflect.get(window, geomapRequestId(2))).toBeUndefined();
        expect(map.remove).toHaveBeenCalledTimes(1);
    });

    test('releasing a map preserves a newer owner of the same global', async () => {
        Reflect.set(window, 'createTestMap', createTestMap);
        const id = 'Map_owner_' + surface;
        const view = render(<Visual pLoopMode={false} pData={mapResponse(id, 'first.png')} />);
        await act(async () => {});
        const original = Reflect.get(window, id).map;
        const peer = { map: { remove: jest.fn() } };
        Reflect.set(window, id, peer);
        view.unmount();
        expect(original.remove).toHaveBeenCalledTimes(1);
        expect(Reflect.get(window, id)).toBe(peer);
        expect(peer.map.remove).not.toHaveBeenCalled();
        Reflect.deleteProperty(window, id);
    });

    test.each([undefined, 'Tql chart'])('a delayed setOption cannot update the next chart for panel type %s', async panelType => {
        Reflect.set(window, 'echarts', echarts);
        const id = 'chart_' + surface;
        const chartInit = `const chart = echarts.init(document.getElementById("${id}"), null, { renderer: "svg", width: 200, height: 100 });`;
        global.fetch = jest.fn(async url => ({ ok: true, text: async () => `(() => {
            ${chartInit}
            ${url === '/old.js' ? 'window.finishOldChart = () => chart.setOption({ animationDuration: 1 });' : 'chart.setOption({ animationDuration: 2 });'}
        })()` })) as jest.Mock;
        const scene = (url: string) => <Visual pLoopMode pPanelType={panelType} pPanelId="panel" pData={{ chartID: id, jsCodeAssets: [url], style }} />;
        const view = render(scene('/old.js'));
        await act(async () => {});
        const first = echarts.getInstanceByDom(document.getElementById(id)!)!;
        view.rerender(scene('/new.js'));
        await act(async () => {});
        const second = echarts.getInstanceByDom(document.getElementById(id)!)!;
        Reflect.get(window, 'finishOldChart')();
        expect(second.getOption().animationDuration).toBe(2);
        expect(first.isDisposed()).toBe(true);
        view.unmount();
        expect(second.isDisposed()).toBe(true);
    });
});

test('main executes jsCodeAssets via external <script src> without inline script tags (CSP & currentScript.src parity)', async () => {
    const url = '/web/api/tql-assets/source_report.js';
    global.fetch = jest.fn(async () => ({ ok: true, text: async () => 'window.__shouldNotInline = true;' })) as jest.Mock;
    const appendSpy = jest.spyOn(document.head, 'appendChild');
    jest.mocked(appendScriptAlways).mockResolvedValue(undefined);
    render(<Main pLoopMode pPanelType="Tql chart" pPanelId="panel" pData={{ chartID: 'source_report', jsCodeAssets: [url], style }} />);
    await act(async () => {});
    expect(global.fetch).toHaveBeenCalledWith(url, expect.objectContaining({ cache: 'reload' }));
    expect(appendScriptAlways).toHaveBeenCalledWith(url, { waitForExecution: true });
    const inlineScripts = appendSpy.mock.calls
        .map(([node]) => node)
        .filter((node): node is HTMLScriptElement => node instanceof HTMLScriptElement && !node.src && Boolean(node.textContent));
    expect(inlineScripts).toHaveLength(0);
    appendSpy.mockRestore();
});

function delayExternal(url: string) {
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    const execute = jest.mocked(appendScriptAlways).getMockImplementation()!;
    jest.mocked(appendScriptAlways).mockImplementation(async source => {
        if (source === url) await wait;
        await execute(source);
    });
    return release;
}

test('a fixed chart runs the last update after the in-flight external tag and skips the middle update', async () => {
    const id = 'chartBurst';
    global.fetch = jest.fn(async url => ({
        ok: true, text: async () => `document.getElementById('${id}').dataset.value = '${url}'`,
    })) as jest.Mock;
    const scene = (url: string) => <Main pLoopMode pData={{ chartID: id, jsCodeAssets: [url], style }} />;
    const release = delayExternal('/a.js');
    const view = render(scene('/a.js'));
    await act(async () => {});
    view.rerender(scene('/b.js'));
    await act(async () => {});
    view.rerender(scene('/c.js'));
    await act(async () => {});
    await act(async () => release());
    expect(jest.mocked(appendScriptAlways).mock.calls.map(([url]) => url)).toEqual(['/a.js', '/c.js']);
    expect(document.getElementById(id)?.dataset.value).toBe('/c.js');
});

test('a reused map keeps the latest marker and ID after an older external tag arrives', async () => {
    const create = jest.fn(createTestMap);
    Reflect.set(window, 'createTestMap', create);
    global.fetch = jest.fn(async (url: string) => {
        const id = url.slice(1).split(/[._]/)[0];
        return { ok: true, text: async () => url.endsWith('_opt.js') ? `var ${id} = {};`
            : `${id}.map ??= window.createTestMap(document.getElementById("${id}"), "tile"); ${id}.map.element.dataset.marker = "${id}";` };
    }) as jest.Mock;
    const scene = (id: string) => <Main pPanelType="Geomap" pLoopMode pData={{ geomapID: id, jsCodeAssets: ['/' + id + '_opt.js', '/' + id + '.js'], style }} />;
    const release = delayExternal('/mapB.js');
    const view = render(scene('mapA'));
    await act(async () => {});
    view.rerender(scene('mapB'));
    await act(async () => {});
    view.rerender(scene('mapC'));
    await act(async () => {});
    await act(async () => release());
    const map = create.mock.results[0].value;
    expect(create).toHaveBeenCalledTimes(1);
    expect(map.element.id).toBe('mapC');
    expect(map.element.dataset.marker).toBe('mapC');
    expect(map.remove).not.toHaveBeenCalled();
});

test('a map borrower keeps the name if the previous owner closes during its external draw', async () => {
    const create = jest.fn(createTestMap);
    Reflect.set(window, 'createTestMap', create);
    const id = 'mapBorrow';
    const scene = () => <Main pLoopMode pData={mapResponse(id, 'tile')} />;
    const owner = render(scene());
    await act(async () => {});
    const release = delayExternal('/mapBorrow.js');
    const borrower = render(scene());
    await act(async () => {});
    owner.unmount();
    await act(async () => release());
    const survivor = create.mock.results[1].value;
    expect(document.getElementById(id)).toBe(survivor.element);
    expect(Reflect.get(window, id).map).toBe(survivor);
    borrower.unmount();
    expect(Reflect.get(window, id)).toBeUndefined();
});

test.each(['Tql chart', 'Line'])('a closing %s keeps its own target until the external tag completes', async panelType => {
    Reflect.set(window, 'echarts', echarts);
    const id = 'retireDuringDraw';
    const seen: (HTMLElement | null)[] = [];
    let finish!: () => void;
    const slow = new Promise<void>(resolve => { finish = resolve; });
    global.fetch = jest.fn(async () => ({ ok: true, text: async () => '' })) as jest.Mock;
    jest.mocked(appendScriptAlways).mockImplementation(async url => {
        if (url === '/old.js') await slow;
        const element = document.getElementById(id);
        seen.push(element);
        if (element) echarts.init(element, undefined, { renderer: 'svg', width: 200, height: 100 });
    });
    const scene = (url: string) => <Main pLoopMode pPanelType={panelType} pData={{ chartID: id, jsCodeAssets: [url], style }} />;
    const first = render(scene('/old.js'));
    await act(async () => {});
    const old = document.getElementById(id)!;
    first.unmount();
    const parked = old.parentElement === document.body && old.style.visibility === 'hidden';
    const peer = render(scene('/next.js'));
    await act(async () => {});
    const callsBeforeLoad = jest.mocked(appendScriptAlways).mock.calls.length;
    await act(async () => finish());
    const next = document.getElementById(id)!;
    peer.unmount();
    expect(parked).toBe(true);
    expect(callsBeforeLoad).toBe(1);
    expect(seen).toEqual([old, next]);
    expect(next).not.toBe(old);
    expect(old.isConnected).toBe(false);
    expect(echarts.getInstanceByDom(old)).toBeUndefined();
    expect(echarts.getInstanceByDom(next)).toBeUndefined();
});

test.each(surfaces)('%s keeps the values in two mounted chart hosts with the same ID', async (_, Visual) => {
    const id = 'twoChartHosts';
    global.fetch = jest.fn(async (url: string) => ({ ok: true, text: async () => `document.getElementById('${id}').dataset.value='${url}'` })) as jest.Mock;
    const scene = (url: string) => <Visual pLoopMode pData={{ chartID: id, jsCodeAssets: [url], style }} />;
    const first = render(scene('/a.js'));
    await act(async () => {});
    const peer = render(scene('/b.js'));
    await act(async () => {});
    const element = (view: typeof first) => view.container.querySelector<HTMLElement>('.chart_container > div')!;
    expect([element(first).dataset.value, element(peer).dataset.value]).toEqual(['/a.js', '/b.js']);
    expect(document.querySelectorAll('#' + id)).toHaveLength(1);
    first.unmount();
    expect(document.getElementById(id)).toBe(element(peer));
    peer.unmount();
});

test.each(['failed', 'detached'])('a %s map cannot acquire the ID of a later successful map', async state => {
    const id = 'mapOwnerAfter' + state;
    Reflect.set(window, 'createTestMap', createTestMap);
    if (state === 'failed') jest.mocked(appendScriptAlways).mockRejectedValueOnce(new Error('HTTP 404'));
    const scene = () => <Main pLoopMode pData={mapResponse(id, 'tile')} />;
    const first = render(scene());
    await act(async () => {});
    if (state === 'detached') first.container.remove();
    const second = render(scene());
    await act(async () => {});
    const element = second.container.querySelector('.leaflet-control-zoom')!.parentElement!;
    const owner = document.getElementById(id);
    const options = Reflect.get(window, id);
    first.unmount();
    second.unmount();
    expect(owner).toBe(element);
    expect(options?.map?.element).toBe(element);
    expect(options?.map?.remove).toHaveBeenCalledTimes(1);
});

test('a refused map global preserves the previous reusable map and its teardown', async () => {
    const id = 'keptMap';
    const locked = 'mapReadonlyForTest';
    Object.defineProperty(window, locked, { value: 21, configurable: false, writable: false });
    Reflect.set(window, 'createTestMap', createTestMap);
    const scene = (name: string) => <Main pLoopMode pPanelType="Geomap" pData={mapResponse(name, 'tile')} />;
    const view = render(scene(id));
    await act(async () => {});
    const options = Reflect.get(window, id);
    view.rerender(scene(locked));
    await act(async () => {});
    const current = Reflect.get(window, id);
    const element = document.getElementById(id);
    view.unmount();
    expect(current).toBe(options);
    expect(element).toBe(options.map.element);
    expect(Reflect.get(window, locked)).toBe(21);
    expect(options.map.remove).toHaveBeenCalledTimes(1);
});

test('changing chart kind during execution redraws even if the response object is reused', async () => {
    const id = 'sameResponseNewKind';
    const data = { chartID: id, jsCodeAssets: ['/kind.js'], style };
    const visits: (HTMLElement | null)[] = [];
    let unblock!: () => void;
    const first = new Promise<void>(resolve => { unblock = resolve; });
    let started = false;
    global.fetch = jest.fn(async () => ({ ok: true, text: async () => '' })) as jest.Mock;
    jest.mocked(appendScriptAlways).mockImplementation(async () => {
        if (!started) {
            started = true;
            await first;
        }
        visits.push(document.getElementById(id));
    });
    const scene = (kind: string) => <Main pLoopMode pPanelType={kind} pData={data} />;
    const view = render(scene('Tql chart'));
    await act(async () => {});
    const previous = document.getElementById(id);
    view.rerender(scene('Line'));
    await act(async () => unblock());
    const current = view.container.querySelector('.chart_container > div');
    expect(current).not.toBeNull();
    expect(current).not.toBe(previous);
    expect(visits).toEqual([previous, current]);
});

test.each([true, false])('a map and chart sharing an ID keep the map name paired (map first: %s)', async mapFirst => {
    const id = 'mapAndChart';
    Reflect.set(window, 'createTestMap', createTestMap);
    const map = <Main pLoopMode pData={mapResponse(id, 'tile')} />;
    const chart = <Main pLoopMode pData={{ chartID: id, style }} />;
    const first = render(mapFirst ? map : chart);
    await act(async () => {});
    const peer = render(mapFirst ? chart : map);
    await act(async () => {});
    const elements = document.querySelectorAll('#' + id);
    const mapElement = Reflect.get(window, id)?.map?.element;
    const mapView = mapFirst ? first : peer;
    const chartView = mapFirst ? peer : first;
    mapView.unmount();
    const ownerAfterClose = document.getElementById(id);
    const chartElement = chartView.container.querySelector('.chart_container > div');
    chartView.unmount();
    expect(elements).toHaveLength(1);
    expect(elements[0]).toBe(mapElement);
    expect(ownerAfterClose).toBe(chartElement);
});

test.each(surfaces)('%s fits a chart first painted in a hidden panel without downloading it again', async (_, Visual) => {
    let width = 0, height = 0;
    const panel = document.createElement('section');
    Object.defineProperties(panel, { clientWidth: { get: () => width }, clientHeight: { get: () => height } });
    document.body.appendChild(panel);
    const original = global.ResizeObserver;
    const callbacks = new Set<() => void>();
    global.ResizeObserver = class {
        constructor(private callback: ResizeObserverCallback) {}
        private update = () => this.callback([], this);
        observe() { callbacks.add(this.update); }
        unobserve() { callbacks.delete(this.update); }
        disconnect() { callbacks.delete(this.update); }
    };
    Reflect.set(window, 'echarts', echarts);
    const data = { chartID: 'firstHidden', style, jsCodeAssets: ['/hidden.js'] };
    global.fetch = jest.fn(async () => ({ ok: true, text: async () => `(() => {
        const chart = echarts.init(document.getElementById('firstHidden'), null, {renderer: 'svg'});
        chart.setOption({ series: [{type: 'pie', data: [{name: 'proof', value: 8}]}] });
    })()` })) as jest.Mock;
    try {
        const view = render(<Visual pData={data} pPanelType="Tql chart" pPanelId="one" pPanelRef={{ current: panel }} pLoopMode={false} />, { container: panel });
        await act(async () => {});
        const el = document.getElementById(data.chartID)!;
        const chart = echarts.getInstanceByDom(el)!;
        const calls = jest.mocked(global.fetch).mock.calls.length;
        width = 343;
        height = 180;
        act(() => callbacks.forEach(update => update()));
        const size = [chart.getWidth(), chart.getHeight()];
        const series = chart.getOption().series as { data: unknown[] }[];
        view.unmount();
        expect(callbacks.size).toBe(0);
        expect(size).toEqual([343, 180]);
        expect(series[0].data).toEqual([{ name: 'proof', value: 8 }]);
        expect(global.fetch).toHaveBeenCalledTimes(calls);
    } finally { global.ResizeObserver = original; panel.remove(); }
});

describe.each(surfaces)('%s legend across a board refresh', (_, Visual) => {
    test.each([false, true])('one reset, then another toggle survives panel ticks (loop %s)', async loop => {
        Reflect.set(window, 'echarts', { ...echarts, init: (element: HTMLElement, theme?: string) => echarts.init(element, theme, { renderer: 'svg' }) });
        const id = 'legendCycle';
        global.fetch = jest.fn(async () => ({ ok: true, text: async () => `(() => {
            const chart = echarts.init(document.getElementById('${id}'));
            chart.setOption({ animation: false, legend: { data: ['proof'] }, series: [{ type: 'pie', data: [{ name: 'proof', value: 8 }] }] });
        })()` })) as jest.Mock;
        const scene = (key: string) => <Visual pLoopMode={loop} pPanelId={key} pPanelType="Line" pData={{ chartID: id, style, jsCodeAssets: ['/legend.js'] }} />;
        const view = render(scene('board-1'));
        await act(async () => {});
        const chart = () => echarts.getInstanceByDom(document.getElementById(id)!)!;
        const toggle = () => chart().dispatchAction({ type: 'legendToggleSelect', name: 'proof' });
        const selected = () => (chart().getOption().legend as { selected?: Record<string, boolean> }[])[0].selected?.proof !== false;
        const update = async (key: string) => { view.rerender(scene(key)); await act(async () => {}); };
        toggle();
        await update('board-1');
        expect(selected()).toBe(false);
        await update('board-2');
        expect(selected()).toBe(true);
        toggle();
        await update('board-2');
        await update('board-2');
        expect(selected()).toBe(false);
    });
});

test.each([true, false])('an external element reconnects with its unique ID (chart still open %s)', async stillOpen => {
    const id = 'externalLabel';
    const peer = document.createElement('label');
    peer.id = id;
    document.body.appendChild(peer);
    global.fetch = jest.fn(async () => ({ ok: true, text: async () => `document.getElementById('${id}').dataset.proof = '8'` })) as jest.Mock;
    const release = delayExternal('/external.js');
    const view = render(<Main pLoopMode pData={{ chartID: id, style, jsCodeAssets: ['/external.js'] }} />);
    try {
        await act(async () => {});
        peer.remove();
        await act(async () => release());
        expect(view.container.querySelector('[data-proof="8"]')).toBeTruthy();
        if (!stillOpen) view.unmount();
        document.body.appendChild(peer);
        expect([...document.querySelectorAll('#' + id)]).toEqual([peer]);
    } finally { view.unmount(); peer.remove(); }
});

test('a second draw keeps a detached external owner reserved until its script completes', async () => {
    const id = 'repeatedExternal';
    const peer = document.createElement('label');
    peer.id = id;
    document.body.appendChild(peer);
    global.fetch = jest.fn(async () => ({ ok: true, text: async () => `document.getElementById('${id}').dataset.drawn = 'yes'` })) as jest.Mock;
    const first = delayExternal('/first.js');
    const scene = (url: string) => <Main pLoopMode pData={{ chartID: id, style, jsCodeAssets: [url] }} />;
    const view = render(scene('/first.js'));
    try {
        await act(async () => {});
        peer.remove();
        await act(async () => first());
        const second = delayExternal('/second.js');
        view.rerender(scene('/second.js'));
        await act(async () => {});
        document.body.prepend(peer);
        await act(async () => second());
        expect(peer.dataset.drawn).toBeUndefined();
        expect(view.container.querySelector('[data-drawn="yes"]')).toBeTruthy();
        expect([...document.querySelectorAll('#' + id)]).toEqual([peer]);
    } finally { view.unmount(); peer.remove(); }
});

test.each(surfaces)('%s restores implicit TQL pie legend names after replacing the chart', async (_, Visual) => {
    Reflect.set(window, 'echarts', echarts);
    const id = 'tqlPie';
    global.fetch = jest.fn(async () => ({ ok: true, text: async () => `(() => {
        const chart = echarts.init(document.getElementById('${id}'), null, {renderer:'svg'});
        chart.setOption({ animation:false, legend:{}, series:[{type:'pie', data:[{name:'slice',value:8}]}] });
    })()` })) as jest.Mock;
    const scene = () => <Visual pPanelType="Tql chart" pPanelId="same" pLoopMode={false} pData={{ chartID:id, style, jsCodeAssets:['/pie.js'] }} />;
    const view = render(scene());
    await act(async () => {});
    const chart = () => echarts.getInstanceByDom(document.getElementById(id)!)!;
    chart().dispatchAction({ type:'legendToggleSelect', name:'slice' });
    view.rerender(scene());
    await act(async () => {});
    expect((chart().getOption().legend as { selected: Record<string, boolean> }[])[0].selected.slice).toBe(false);
});

describe.each(surfaces)('%s standalone visualization', (surface, Visual) => {
    // Public generated code is fetched and inlined. Only authenticated views insert an external code tag.
    const stages = surface === 'public' ? ['theme', 'fetch'] : ['theme', 'fetch', 'code tag'];
    test.each(stages)('reports the current %s failure once and ignores a superseded failure', async stage => {
        const onError = jest.fn();
        const failures: ((error: Error) => void)[] = [];
        const blocked = () => new Promise<never>((_, reject) => failures.push(reject));
        const ok = () => Promise.resolve({ ok: true, text: async () => '' });
        jest.mocked(appendScriptOnce).mockImplementation(url => url.includes('missing') ? blocked() : Promise.resolve());
        jest.mocked(appendScriptAlways).mockImplementation(url => url.includes('missing') ? blocked() : Promise.resolve());
        global.fetch = jest.fn(url => stage === 'fetch' && String(url).includes('missing') ? blocked() : ok()) as jest.Mock;
        const scene = (id: string) => <Visual pLoopMode={false} pOnAssetsError={onError} pData={{
            chartID: id, style, [stage === 'theme' ? 'jsAssets' : 'jsCodeAssets']: ['/' + id + '.js'],
        }} />;
        const view = render(scene('missingOld'));
        await act(async () => {});
        view.rerender(scene('healthy'));
        await act(async () => {});
        // A native tag keeps the container lease until its error arrives.
        if (stage !== 'code tag') expect(document.getElementById('healthy')).toBeInTheDocument();
        await act(async () => failures[0](new Error('HTTP 404 old')));
        expect(onError).not.toHaveBeenCalled();
        expect(document.getElementById('healthy')).toBeInTheDocument();
        view.rerender(scene('missingCurrent'));
        await act(async () => {});
        await act(async () => failures[1](new Error('HTTP 404 current')));
        expect(onError).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('alert')).toHaveTextContent('HTTP 404 current');
        expect(screen.queryByTestId('chart-host')).toBeNull();
        view.rerender(scene('recovered'));
        await act(async () => {});
        expect(document.getElementById('recovered')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

test.each(['prepend', 'append'] as const)('a fresh chart keeps a detached owner reserved when it returns via %s', async position => {
    const id = 'acrossBoards';
    const external = document.createElement('label');
    external.id = id;
    document.body.append(external);
    global.fetch = jest.fn(async url => ({ ok: true, text: async () => `document.getElementById('${id}').dataset.value = '${url}'` })) as jest.Mock;
    const open = (url: string) => render(<Main pLoopMode={false} pData={{ chartID: id, style, jsCodeAssets: [url] }} />);
    const releaseFirst = delayExternal('/first.js');
    const first = open('/first.js');
    try {
        await act(async () => {});
        external.remove();
        await act(async () => releaseFirst());
        expect(first.container.querySelector('[data-value="/first.js"]')).toBeTruthy();
        first.unmount();
        const releaseSecond = delayExternal('/second.js');
        const second = open('/second.js');
        try {
            await act(async () => {});
            document.body[position](external);
            const during = [...document.querySelectorAll('#' + id)];
            await act(async () => releaseSecond());
            const drawn = second.container.querySelector('[data-value="/second.js"]');
            expect(during).toEqual([drawn]);
            expect([...document.querySelectorAll('#' + id)]).toEqual([external]);
            expect(external.dataset.value).toBeUndefined();
        } finally { second.unmount(); }
    } finally { first.unmount(); external.remove(); }
});

test.each(surfaces)('%s keeps the current panel status when its previous asset fails before the new configuration arrives', async (_, Visual) => {
    const root = document.createElement('div');
    root.dataset.chartRequest = '1';
    root.dataset.processed = 'true';
    const onError = jest.fn();
    let reject!: (error: Error) => void;
    global.fetch = jest.fn(() => new Promise((_resolve, fail) => { reject = fail; })) as jest.Mock;
    render(<Visual pLoopMode pPanelRef={{ current: root }} pChartRequest={1} pData={{ chartID: 'previousRequest', jsCodeAssets: ['/pending.js'], style }}
        pOnAssetsError={onError} />);
    await act(async () => {});
    root.dataset.chartRequest = '2'; // Same mounted response and AbortSignal until the panel receives its new config.
    await act(async () => reject(new Error('HTTP 404 old request')));
    expect(onError).not.toHaveBeenCalled();
    expect(root.dataset.processed).toBe('true');
    expect(screen.queryByRole('alert')).toBeNull();
});

test('a chart does not restore a detached external ID after another element claims it', async () => {
    const id = 'transferredOwner';
    const firstOwner = document.createElement('input');
    firstOwner.type = 'checkbox';
    firstOwner.id = id;
    const secondOwner = document.createElement('input');
    secondOwner.type = 'checkbox';
    document.body.append(firstOwner);
    global.fetch = jest.fn(async url => ({ ok: true, text: async () => `document.getElementById('${id}').dataset.value = '${url}'` })) as jest.Mock;
    const open = (url: string) => render(<Main pLoopMode={false} pData={{ chartID: id, style, jsCodeAssets: [url] }} />);
    const releaseFirst = delayExternal('/first.js');
    const first = open('/first.js');
    try {
        await act(async () => {});
        firstOwner.remove();
        await act(async () => releaseFirst());
        expect(firstOwner.id).toBe(id);
        first.unmount();
        const releaseSecond = delayExternal('/second.js');
        const second = open('/second.js');
        try {
            await act(async () => {});
            firstOwner.removeAttribute('id');
            secondOwner.id = id;
            document.body.append(firstOwner, secondOwner);
            await act(async () => releaseSecond());
            expect(second.container.querySelector('[data-value="/second.js"]')).toBeTruthy();
        } finally { second.unmount(); }
        expect(firstOwner.id).toBe('');
        expect([...document.querySelectorAll('#' + id)]).toEqual([secondOwner]);
    } finally { first.unmount(); firstOwner.remove(); secondOwner.remove(); }
});
