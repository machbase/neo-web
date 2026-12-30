import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { RecoilRoot } from 'recoil';
import { getFiles } from '@/api/repository/fileTree';
import { ExtensionPanelProvider } from '@/extensions/host/ExtensionPanelProvider';
import { usePanel } from '@machbase/neo-web';
import Panel from '@/components/dashboard/panels/StandalonePanel';
import PublicPanel from '@/public-dashboard/components/panels/Panel';
import PublicDashboardView from '@/public-dashboard/components/Dashboard/DashboardView';
import DashboardView from './DashboardView';

jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn() }));
jest.mock('@/api/repository/machiot', () => ({
    fetchRollupVersion: async () => 'RECENT',
    getRollupTableList: async () => ({ tables: [], version: 'RECENT', db: 'MACHBASEDB' }),
}));
jest.mock('@/public-dashboard/api/repository/machiot', () => ({ executeQuery: jest.fn().mockResolvedValue({ success: false }) }));
jest.mock('@/components/dashboard/panels/StandalonePanel', () => jest.fn(() => null));
jest.mock('@/public-dashboard/components/panels/Panel', () => jest.fn(() => null));

function BoardId() {
    return <output data-testid="extension-board-id">{usePanel().board.id ?? 'absent'}</output>;
}

const originalFetch = global.fetch;
afterEach(() => {
    global.fetch = originalFetch;
    localStorage.removeItem('view');
    jest.clearAllMocks();
});

it.each([{ start: { year: 2026, month: 1 } }, { start: [2026, 1, 1] }])('opens a legacy standalone time value $start without losing the board', async ({ start }) => {
    const dashboard = { title: 'Legacy board', panels: [], variables: [], timeRange: { start, end: 1800000000000, refresh: 'Off' } };
    (getFiles as jest.Mock).mockResolvedValue(JSON.stringify({ dashboard }));
    render(<RecoilRoot>
        <MemoryRouter initialEntries={['/view/legacy.DSH']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <Routes><Route path="/view/*" element={<DashboardView />} /></Routes>
        </MemoryRouter>
    </RecoilRoot>);
    await waitFor(() => expect(screen.getByTestId('title')).toHaveTextContent('Legacy board'));
    expect(screen.getByTestId('time-range')).toHaveTextContent('2026-02-01');
});

// Use the same file through both real loaders. Observe the board passed to each panel,
// independently of the chart ID that changes on every refresh.
describe.each([
    { route: '/view', path: '/view/*', Viewer: DashboardView, panel: Panel },
    { route: '/board', path: '/*', Viewer: PublicDashboardView, panel: PublicPanel },
])('$route dashboard ID', ({ route, path, Viewer, panel }) => {
    it('keeps duplicate IDs intact in the document, with unique read-only cards', async () => {
        const ids = ['same', 'same', 'duplicate-0'];
        const panels = ids.map((id, idx) => ({ id, type: 'Text', x: idx * 7, y: 0, w: 7, h: 7,
            chartOptions: {}, xAxisOptions: [{ type: 'time' }], yAxisOptions: [{}], blockList: [] }));
        const file = JSON.stringify({ dashboard: { panels, variables: [], timeRange: { start: 'now-1h', end: 'now', refresh: 'Off' } } });
        (getFiles as jest.Mock).mockResolvedValue(file);
        global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => file });
        render(<RecoilRoot>
            <MemoryRouter initialEntries={[route + '/same.dsh']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                <Routes><Route path={path} element={<Viewer />} /></Routes>
            </MemoryRouter>
        </RecoilRoot>);
        const calls = jest.mocked(panel).mock.calls;
        await waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(3));
        expect(calls[0][0].pBoardInfo.dashboard.panels.map((entry: any) => entry.id)).toEqual(ids);
        const runtimeIds = calls.slice(0, 3).map(([props]) => props.pPanelInfo.id);
        expect(new Set(runtimeIds).size).toBe(3);
        expect(runtimeIds[2]).toBe('duplicate-0');
        for (const id of runtimeIds.slice(0, 2)) {
            expect(screen.getByTestId('panel-' + id)).toHaveAttribute('aria-readonly', 'true');
        }
    });

    it.each([undefined, 'legacy-id'])('keeps one ID across panels and refreshes with file ID %s', async (id) => {
        const panels = ['p1', 'p3'].map((panelId, index) => ({
            id: panelId,
            type: 'Text',
            title: panelId,
            x: index * 7,
            y: 0,
            w: 7,
            h: 7,
            chartOptions: {},
            xAxisOptions: [{ type: 'time' }],
            yAxisOptions: [{}],
            blockList: [],
        }));
        const dashboard = { title: 'Sensors', panels, variables: [], timeRange: { start: 'now-1h', end: 'now', refresh: 'Off' } };
        const file = JSON.stringify({ id, dashboard });
        (getFiles as jest.Mock).mockResolvedValue(file);
        global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => file });
        render(
            <RecoilRoot>
                <MemoryRouter initialEntries={[`${route}/site.2.DSH/site.2.DSH`]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                    <Routes>
                        <Route path={path} element={<Viewer />} />
                    </Routes>
                </MemoryRouter>
            </RecoilRoot>
        );

        const calls = jest.mocked(panel).mock.calls;
        await waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(2));
        const board = calls[0][0].pBoardInfo;
        expect(board.id).toEqual(id ?? expect.stringMatching(/\S/));
        expect(screen.getByTestId('title')).toHaveTextContent('Sensors');
        expect(board.dashboard).toMatchObject(dashboard);
        expect(board.dashboard).not.toHaveProperty('id');

        fireEvent.click(screen.getByTestId('refresh'));
        await waitFor(() => expect(calls.some(([props]) => props.pBoardTimeMinMax?.refresh)).toBe(true));
        fireEvent.click(screen.getByTestId('shift-forward'));
        await waitFor(() => expect(calls.some(([props]) => typeof props.pBoardInfo.dashboard.timeRange.start === 'number')).toBe(true));
        expect(new Set(calls.map(([props]) => props.pPanelInfo.id))).toEqual(new Set(['p1', 'p3']));
        expect(new Set(calls.map(([props]) => props.pBoardInfo.id))).toEqual(new Set([board.id]));
        render(<ExtensionPanelProvider board={calls[calls.length - 1][0].pBoardInfo} panel={{ id: 'p' }}
            surface={route === '/view' ? 'standalone' : 'public'}><BoardId /></ExtensionPanelProvider>);
        expect(screen.getByTestId('extension-board-id')).toHaveTextContent(id ?? 'absent');
        expect(board.dashboard.timeRange).toEqual(dashboard.timeRange);
        const read = route === '/view' ? getFiles : global.fetch;
        expect(read).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledWith(route === '/view' ? '/site.2.DSH/site.2.DSH' : '/db/tql/site.2.DSH/site.2.DSH');
    });
});
