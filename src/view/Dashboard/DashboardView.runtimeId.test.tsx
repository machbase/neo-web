import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { RecoilRoot } from 'recoil';
import { getFiles } from '@/api/repository/fileTree';
import Panel from '@/components/dashboard/panels/Panel';
import PublicPanel from '@/public-dashboard/components/panels/Panel';
import PublicDashboardView from '@/public-dashboard/components/Dashboard/DashboardView';
import DashboardView from './DashboardView';

jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn() }));
jest.mock('@/public-dashboard/api/repository/machiot', () => ({ executeQuery: jest.fn().mockResolvedValue({ success: false }) }));
jest.mock('@/components/dashboard/panels/Panel', () => jest.fn(() => null));
jest.mock('@/public-dashboard/components/panels/Panel', () => jest.fn(() => null));

const originalFetch = global.fetch;
afterEach(() => {
    global.fetch = originalFetch;
    localStorage.removeItem('view');
    jest.clearAllMocks();
});

// Use the same file through both real loaders. Observe the board passed to each panel,
// independently of the chart ID that changes on every refresh.
describe.each([
    { route: '/view', path: '/view/*', Viewer: DashboardView, panel: Panel },
    { route: '/board', path: '/*', Viewer: PublicDashboardView, panel: PublicPanel },
])('$route dashboard ID', ({ route, path, Viewer, panel }) => {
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
        expect(board.dashboard.timeRange).toEqual(dashboard.timeRange);
        const read = route === '/view' ? getFiles : global.fetch;
        expect(read).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledWith(route === '/view' ? '/site.2.DSH/site.2.DSH' : '/db/tql/site.2.DSH/site.2.DSH');
    });
});
