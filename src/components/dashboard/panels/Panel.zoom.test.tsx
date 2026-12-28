import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { getTqlChart } from '@/api/repository/machiot';
import { useTabBoards } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { isBoardContentSaved } from '@/utils/boardSaveStatus';
import { appendScriptAlways } from '@/assets/ts/ScriptRegister';
import Panel from './Panel';

jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));
jest.mock('@/assets/ts/ScriptRegister', () => ({ appendScriptOnce: jest.fn(async () => {}), appendScriptAlways: jest.fn() }));
jest.mock('@/components/worksheet/Markdown', () => ({ Markdown: () => null }));
jest.mock('react-tooltip', () => ({ Tooltip: () => null }));
jest.mock('@/utils/DashboardQueryParser', () => ({
    ...jest.requireActual('@/utils/DashboardQueryParser'),
    parseDashboardSeries: () => ({ slots: [{ origin: { kind: 'block', index: 0 }, visible: true, query: { sql: 'SELECT lat,lon FROM map' }, alias: { name: 'map', useQuery: true } }], injection: '' } as any),
}));
jest.mock('@/utils/DashboardChartCodeParser', () => ({ DashboardChartCodeParser: () => '' }));
jest.mock('@/utils/DashboardChartOptionParser', () => ({ DashboardChartOptionParser: () => ({}) }));

const panel = {
    id: 'A', type: 'Geomap', title: 'map', w: 7, h: 7, timeRange: { refresh: 'Off' },
    blockList: [{}], chartOptions: { coorLat: [0], coorLon: [1], marker: [{ shape: 'circle', radius: 1 }], useZoomControl: false },
};
const dashboard = { title: 'Edited', timeRange: { start: 1000, end: 2000, refresh: 'Off' }, panels: [panel], variables: [] };
const board = {
    id: 'tab', type: 'dsh', path: '/', name: 'map.dsh', dashboard,
    savedCode: JSON.stringify({ ...dashboard, title: 'Saved' }),
};
const style = { height: '100px', width: '250px' };
const bounds = { min: 1000, max: 2000 };
const other = { state: true, id: '$chart_B' };
const originalFetch = global.fetch;
const ids: string[] = [];
const enable = jest.fn();
const disable = jest.fn();

beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn(async () => ({ ok: true, text: async () => '' } as Response));
    jest.mocked(appendScriptAlways).mockImplementation(async url => {
        if (!url.endsWith('_opt.js')) return;
        const id = url.slice(0, -7);
        const control = { enable, disable };
        (window as any)[id] = { map: {
            invalidateSize: jest.fn(), remove: jest.fn(), getSize: () => ({ x: 250, y: 100 }),
            touchZoom: control, doubleClickZoom: control, scrollWheelZoom: control,
            boxZoom: control, keyboard: control, dragging: control,
        } };
    });
    (getTqlChart as jest.Mock).mockImplementation(async (query: string) => {
        const geomapID = query.match(/geomapID\('([^']+)'\)/)![1];
        ids.push(geomapID);
        return { status: 200, data: {
            geomapID, style, jsAssets: ['leaflet.js'], jsCodeAssets: [geomapID + '_opt.js', geomapID + '.js'],
        } };
    });
});

afterEach(() => {
    global.fetch = originalFetch;
    for (const id of ids.splice(0)) delete (window as any)[id];
});

function setup() {
    let current!: typeof board;
    let modify!: typeof other;
    let pending!: (state: typeof other) => void;
    function MapPanel() {
        current = useTabBoards()[0] as unknown as typeof board;
        [modify, pending] = useState<typeof other>({ state: false, id: '' });
        return <Panel pPanelInfo={current.dashboard.panels[0]} pBoardInfo={current} pModifyState={modify} pSetModifyState={pending}
            pIsActiveTab pChartVariableId="chart" pBoardTimeMinMax={bounds} pParentWidth={1000} />;
    }
    render(<TabsTestRoot initialBoards={[board] as any}><MapPanel /></TabsTestRoot>);
    const zoom = () => {
        fireEvent.click(screen.getByTestId('menu-trigger'));
        fireEvent.click(screen.getByTestId('geomap-zoom'));
    };
    return { zoom, current: () => current, modify: () => modify, pending };
}

it('remounts the map with a clean parent, reloads both scripts once and preserves the draft and panel B', async () => {
    const view = setup();
    // In the Phase 3e runtime, savedCode holds the dashboard's saved baseline.
    const savedBaseline = view.current().savedCode;
    expect(isBoardContentSaved(view.current())).toBe(false);
    const first = screen.getByTestId('chart');
    await waitFor(() => expect(first).toHaveAttribute('data-processed', 'true'));
    expect(disable).toHaveBeenCalled();
    act(() => view.pending(other));
    view.zoom();
    const second = screen.getByTestId('chart');
    expect(second).not.toBe(first);
    expect(second).not.toHaveAttribute('data-processed');
    await waitFor(() => expect(second).toHaveAttribute('data-processed', 'true'));
    expect(enable).toHaveBeenCalled();
    expect(view.modify()).toBe(other);
    expect(ids).toHaveLength(2);
    expect(ids[1]).not.toBe(ids[0]);
    expect(jest.mocked(appendScriptAlways).mock.calls.map(([url]) => url)).toEqual(ids.flatMap(id => [id + '_opt.js', id + '.js']));
    expect(view.current().dashboard.panels).toBe(dashboard.panels);
    expect(view.current().dashboard.panels[0].id).toBe('A');
    expect(view.current().savedCode).toBe(savedBaseline);
    expect(isBoardContentSaved(view.current())).toBe(false);
    expect(view.current()).toBe(board);
});

it('keeps delayed script work on the previous ID across repeated zooms', async () => {
    let release!: () => void;
    jest.mocked(appendScriptAlways).mockImplementationOnce(scripts =>
        new Promise<void>(resolve => {
            const target = scripts.slice(0, -7);
            release = () => {
                document.getElementById(target)?.setAttribute('data-stale', 'true');
                resolve();
            };
        })
    );
    const view = setup();
    await waitFor(() => expect(release).toBeDefined());
    view.zoom();
    await waitFor(() => expect(screen.getByTestId('chart')).toHaveAttribute('data-processed'));
    view.zoom();
    await waitFor(() => expect(screen.getByTestId('chart')).toHaveAttribute('data-processed'));
    expect(new Set(ids).size).toBe(3);
    const latest = document.getElementById(ids[2]);
    expect(latest).toBeInTheDocument();
    disable.mockClear();
    await act(async () => release());
    expect(document.getElementById(ids[0])).toBeNull();
    expect(latest).not.toHaveAttribute('data-stale');
    expect(disable).not.toHaveBeenCalled();
});

it('clears its own modify flag exactly once and keeps a later edit pending', async () => {
    const view = setup();
    await waitFor(() => expect(screen.getByTestId('chart')).toHaveAttribute('data-processed'));
    const own = { state: true, id: '$chart_A' };
    await act(async () => view.pending(own));
    expect(view.modify()).toEqual({ state: false, id: '' });
    expect(getTqlChart).toHaveBeenCalledTimes(2);

    let release!: () => void;
    (getTqlChart as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {
        release = () => resolve({ status: 200, data: { geomapID: ids[0], style, jsCodeAssets: [] } });
    }));
    act(() => view.pending(own));
    act(() => view.pending(other));
    await act(async () => release());
    expect(view.modify()).toBe(other);
});

it('keeps the base panel ID addressable across Geomap zoom remounts', async () => {
    const view = setup();
    await waitFor(() => expect(screen.getByTestId('chart')).toHaveAttribute('data-processed'));
    const dom = document.getElementById('$chart_A');
    expect(dom).toBeInTheDocument();
    expect(ids[0]).not.toBe('$chart_A');

    view.zoom();
    await waitFor(() => expect(screen.getByTestId('chart')).toHaveAttribute('data-processed'));
    expect(document.getElementById('$chart_A')).toBeInTheDocument();
});
