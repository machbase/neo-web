import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { RecoilRoot } from 'recoil';
import request from '@/api/core';
import { getFiles } from '@/api/repository/fileTree';
import Panel from '@/components/dashboard/panels/StandalonePanel';
import PublicPanel from '@/public-dashboard/components/panels/Panel';
import PublicDashboardView from '@/public-dashboard/components/Dashboard/DashboardView';
import DashboardView from './DashboardView';

jest.mock('@/api/core', () => jest.fn());
jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn() }));
jest.mock('@/components/dashboard/panels/StandalonePanel', () => jest.fn(() => null));
jest.mock('@/public-dashboard/components/panels/Panel', () => jest.fn(() => null));

const originalFetch = global.fetch;
afterEach(() => {
    global.fetch = originalFetch;
    localStorage.removeItem('view');
    jest.clearAllMocks();
    jest.useRealTimers();
});

const surfaces = [
    { route: '/view', path: '/view/*', Viewer: DashboardView, panel: Panel },
    { route: '/board', path: '/*', Viewer: PublicDashboardView, panel: PublicPanel },
] as const;

test.each(surfaces)('$route retains untouched ms timestamps and passes numeric bounds to the panel', async ({ route, path, Viewer, panel }) => {
    const timeRange = { start: '1789992001163ms', end: '1789992001839ms', refresh: 'Off' };
    const block = { type: 'tag', table: 'SYS.T', name: 'NAME', time: 'TIME', timeType: 6, tag: 'A', value: 'VALUE', aggregator: 'avg' };
    const file = JSON.stringify({ dashboard: { panels: [{ id: 'line', type: 'Line', blockList: [block] }], timeRange, variables: [] } });
    const lookups: string[] = [];
    function reply(url: string) {
        if (decodeURIComponent(url).includes('min(')) lookups.push(url);
        return { success: true, data: { rows: [] } };
    }
    (getFiles as jest.Mock).mockResolvedValue(file);
    (request as unknown as jest.Mock).mockImplementation(async ({ url }) => reply(url));
    global.fetch = jest.fn().mockImplementation(async (url: string) => url.startsWith('/db/tql/')
        ? { ok: true, text: async () => file } : { ok: true, json: async () => reply(url) });
    render(<RecoilRoot>
        <MemoryRouter initialEntries={[`${route}/sensor.dsh`]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <Routes><Route path={path} element={<Viewer />} /></Routes>
        </MemoryRouter>
    </RecoilRoot>);
    await act(async () => {});
    const before = jest.mocked(panel).mock.calls.at(-1)![0];
    expect(before.pBoardInfo.dashboard.timeRange).toEqual(timeRange);
    fireEvent.click(screen.getByTestId(route === '/view' ? 'time-range' : 'time-edit'));
    const initial = lookups.length;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Apply' })); });
    expect(screen.queryByTestId('time-range-dialog')).toBeNull();
    const props = jest.mocked(panel).mock.calls.at(-1)![0];
    expect(props.pBoardInfo.dashboard.timeRange).toEqual(timeRange);
    expect(props.pBoardTimeMinMax).toMatchObject({ min: 1789992001163, max: 1789992001839 });
    expect(lookups).toHaveLength(initial);
    expect(before.pBoardInfo.dashboard.timeRange).toEqual(timeRange);
});

test.each(surfaces)('$route refreshes an empty time source with the timer off, skipping the distance gauge', async ({ route, path, Viewer, panel }) => {
    const hour = 3600e3;
    jest.useFakeTimers({ now: 18 * hour });
    const block = { type: 'tag', table: 'SYS.T', name: 'NAME', time: 'TIME', timeType: 6, tag: 'A', value: 'VALUE', aggregator: 'avg' };
    const distance = { ...block, table: 'SYS.V$D_STAT', tag: '', time: '', value: '', useCustom: true,
        tableInfo: [['NAME', 5], ['MIN_DISTANCE', 20], ['MAX_DISTANCE', 20]],
        filter: [{ useTyping: true, typingValue: "NAME = 'A'", value: '' }] };
    const panels = [{ id: 'gauge', type: 'Gauge', blockList: [distance] }, { id: 'line', type: 'Line', blockList: [block] }];
    const dashboard = { panels, timeRange: { start: 'last-1h', end: 'last', refresh: 'Off' }, variables: [] };
    const file = JSON.stringify({ dashboard });
    const queries: string[] = [];
    function reply(url: string) {
        const sql = decodeURIComponent(url);
        if (!sql.includes('min(')) return { success: true, data: { rows: [] } };
        queries.push(sql);
        return { success: true, data: { rows: sql.includes('V$D_STAT') ? [[0, 999990]] : [[null, null]] } };
    }
    (getFiles as jest.Mock).mockResolvedValue(file);
    (request as unknown as jest.Mock).mockImplementation(async ({ url }) => reply(url));
    global.fetch = jest.fn().mockImplementation(async (url: string) => url.startsWith('/db/tql/')
        ? { ok: true, text: async () => file } : { ok: true, json: async () => reply(url) });
    render(<RecoilRoot>
        <MemoryRouter initialEntries={[`${route}/sensor.dsh`]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <Routes><Route path={path} element={<Viewer />} /></Routes>
        </MemoryRouter>
    </RecoilRoot>);
    await act(async () => {});
    const current = () => jest.mocked(panel).mock.calls.at(-1)![0];
    const initial = current();
    jest.setSystemTime(19 * hour);
    await act(async () => { fireEvent.click(screen.getByTestId('refresh')); });
    expect(queries).toHaveLength(2);
    for (const sql of queries) expect(sql).toContain("from SYS.V$T_STAT where name in ('A')");
    expect(initial.pBoardTimeMinMax).toMatchObject({ min: 17 * hour, max: 18 * hour });
    expect(current().pBoardTimeMinMax).toMatchObject({ min: 18 * hour, max: 19 * hour, refresh: true });
    expect(current().pChartVariableId).not.toBe(initial.pChartVariableId);
    expect(current().pBoardInfo.dashboard).toMatchObject(dashboard);
});

test.each(surfaces)('$route only advances the clock after a successful read, including an older slow reply', async ({ route, path, Viewer, panel }) => {
    const hour = 3600e3;
    jest.useFakeTimers({ now: 18 * hour });
    const block = { type: 'tag', table: 'SYS.T', name: 'NAME', time: 'TIME', timeType: 6, tag: 'A', value: 'VALUE', aggregator: 'avg' };
    const panels = [{ id: 'line', type: 'Line', blockList: [block] }];
    const dashboard = { panels, timeRange: { start: 'last-1h', end: 'last', refresh: '5 seconds' }, variables: [] };
    const file = JSON.stringify({ dashboard });
    const queries: string[] = [];
    async function reply(url: string) {
        const sql = decodeURIComponent(url);
        if (!sql.includes('min(')) return { success: true, data: { rows: [] } };
        const n = queries.push(sql);
        if (n === 2) await new Promise(resolve => setTimeout(resolve, 8000));
        if (n === 3 || n === 4) return { success: false, reason: 'Failed' };
        if (n === 5) return { success: true, data: { rows: [[null, null]] } };
        return { success: true, data: { rows: [[0, (n === 1 ? 10 : 14) * 3600e9]] } };
    }
    (getFiles as jest.Mock).mockResolvedValue(file);
    (request as unknown as jest.Mock).mockImplementation(async ({ url }) => {
        const body = await reply(url);
        return body.success ? body : { status: 500, data: body };
    });
    global.fetch = jest.fn().mockImplementation(async (url: string) => {
        if (url.startsWith('/db/tql/')) return { ok: true, text: async () => file };
        const body = await reply(url);
        return { ok: body.success, status: body.success ? 200 : 500, json: async () => body };
    });
    render(<RecoilRoot>
        <MemoryRouter initialEntries={[`${route}/sensor.dsh`]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <Routes><Route path={path} element={<Viewer />} /></Routes>
        </MemoryRouter>
    </RecoilRoot>);
    const current = () => jest.mocked(panel).mock.calls.at(-1)![0];
    const step = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
    await step(100);
    const initial = current();
    expect(initial.pBoardTimeMinMax).toMatchObject({ min: 9 * hour, max: 10 * hour });
    await step(10000);
    expect(queries).toHaveLength(4);
    expect(queries[3]).toContain('min(TIME)');
    expect(current().pBoardTimeMinMax).toBe(initial.pBoardTimeMinMax);
    await step(3000);
    const updated = current().pBoardTimeMinMax;
    expect(updated).toMatchObject({ min: 13 * hour, max: 14 * hour, autoRefresh: true });
    await step(2000);
    expect(queries).toHaveLength(5);
    expect(current().pBoardTimeMinMax).toBe(updated);
    expect(current().pBoardInfo.dashboard).toEqual(initial.pBoardInfo.dashboard);
    expect(current().pBoardInfo.dashboard).toMatchObject(dashboard);
});
