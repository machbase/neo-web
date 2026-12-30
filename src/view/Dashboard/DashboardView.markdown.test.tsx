import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { RecoilRoot } from 'recoil';
import Panel from '@/components/dashboard/panels/StandalonePanel';
import { getFiles } from '@/api/repository/fileTree';
import { rpcMarkdownRender } from '@/api/repository/markdown';
import { rpcMarkdownRender as renderPublic } from '@/public-dashboard/api/repository/api';
import PublicDashboardView from '@/public-dashboard/components/Dashboard/DashboardView';
import DashboardView from './DashboardView';

jest.mock('../../assets/md/md.css?inline', () => '', { virtual: true });
jest.mock('@/plugin/mermaid', () => ({ __esModule: true, default: jest.fn(), redrawMermaid: jest.fn() }));
jest.mock('@/public-dashboard/plugin/mermaid', () => jest.fn());
jest.mock('@/api/repository/markdown', () => ({ rpcMarkdownRender: jest.fn() }));
jest.mock('@/public-dashboard/api/repository/api', () => ({ rpcMarkdownRender: jest.fn() }));
jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn() }));
jest.mock('react-tooltip', () => ({ Tooltip: () => null }));
jest.mock('@/api/repository/machiot', () => ({ fetchRollupVersion: async () => 'RECENT',
    getRollupTableList: async () => ({ tables: [], version: 'RECENT', db: 'MACHBASEDB' }), getTqlScripts: (path: string) => mockSink(path) }));
jest.mock('@/public-dashboard/api/repository/machiot', () => ({
    executeQuery: jest.fn().mockResolvedValue({ success: false }),
    getTqlScripts: (path: string) => mockSink(path),
}));

// A fresh RecoilRoot initializes each atom on its first get/set, including
// transaction and selector access. Observe both namespaces without seeding either.
const mockAccess = jest.fn();
jest.mock('recoil', () => {
    const actual = jest.requireActual('recoil');
    return {
        ...actual,
        atom: (options: any) => actual.atom({
            ...options,
            effects: [...(options.effects ?? []), ({ trigger, onSet }: any) => {
                mockAccess(options.key, trigger);
                onSet(() => mockAccess(options.key, 'set'));
            }],
        }),
    };
});

const mockSink = async (path: string) => path.includes('mrk.tql')
    ? { status: 200, headers: { 'content-type': 'text/markdown' }, data: '# Heading' }
    : { status: 200, headers: { 'content-type': 'application/xhtml+xml' }, data: '<b>HTML result</b>' };

const originalFetch = global.fetch;
afterEach(() => {
    global.fetch = originalFetch;
    localStorage.removeItem('view');
    jest.clearAllMocks();
});

it.each([
    { route: '/view', pattern: '/view/*', Viewer: DashboardView, rpc: rpcMarkdownRender },
    { route: '/board', pattern: '/*', Viewer: PublicDashboardView, rpc: renderPublic },
])('$route renders real MRK and XHTML panels without any tab atom access', async ({ route, pattern, Viewer, rpc }) => {
    const panels = ['mrk', 'xhtml'].map((id, i) => ({
        id, type: 'Tql chart', title: id, theme: 'dark', x: i * 7, y: 0, w: 7, h: 7,
        chartOptions: {}, xAxisOptions: [{ type: 'time' }], yAxisOptions: [{}], blockList: [],
        timeRange: { refresh: 'Off' }, tqlInfo: { path: id + '.tql', params: [] },
    }));
    const value = { id: 'v1', type: 'CSV', value: 'TestValue' };
    const variables = [{ id: 'v', type: 'SELECT', key: '{{tag}}', label: 'Tag', use: value, valueList: [value] }];
    const file = JSON.stringify({ dashboard: { title: 'Test', panels, variables, timeRange: { start: 'now-1h', end: 'now', refresh: 'Off' } } });
    (getFiles as jest.Mock).mockResolvedValue(file);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => file });
    jest.mocked(rpc).mockResolvedValue('<div>Markdown result</div>');
    render(
        <RecoilRoot>
            <MemoryRouter initialEntries={[route + '/sub.DSH/sub%202.DSH']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                <Routes><Route path={pattern} element={<Viewer />} /></Routes>
            </MemoryRouter>
        </RecoilRoot>
    );
    const result = (id: string) => {
        const panel = screen.getByTestId('panel-' + id);
        const shadow = Array.from(panel.querySelectorAll('div')).find(node => node.shadowRoot)?.shadowRoot;
        return (shadow ?? panel).querySelector('article')?.textContent;
    };
    await waitFor(() => expect(result('mrk')).toBe('Markdown result'));
    expect(result('xhtml')).toBe('HTML result');
    if (route === '/view') {
        fireEvent.click(screen.getByTestId('variable-chip-v'));
        expect(await screen.findByTestId('variables-apply')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('variables-apply'));
        fireEvent.click(screen.getByTestId('time-range'));
        expect(await screen.findByTestId('time-range-dialog')).toBeInTheDocument();
    }
    // The real chart always reads this non-tab atom. It also proves the recorder is live.
    expect(mockAccess).toHaveBeenCalledWith(route === '/view' ? 'gRollupTableList' : 'publicDashboard_gRollupTableList', 'get');
    expect(mockAccess.mock.calls.filter(([key]) => /^(publicDashboard_)?g(BoardList|SelectedTab|SelectedBoard|TabAdapterMeta)$/.test(key))).toEqual([]);
    expect(rpc).toHaveBeenCalledWith('# Heading', expect.any(Boolean), window.location.origin + '/web/api/tql/sub.DSH/sub%202.DSH');
});

it('uses the draft root until the panel owner has a directory and follows a move without matching by content', async () => {
    const panel = {
        id: 'mrk', type: 'Tql chart', title: 'result', w: 7, h: 7, blockList: [],
        timeRange: { refresh: 'Off' }, tqlInfo: { path: 'mrk.tql', params: [] },
    };
    const bounds = { min: 1000, max: 2000 };
    const chart = (path: string) => (
        <RecoilRoot>
            <Panel pPanelInfo={panel} pBoardInfo={{ id: 'owner', path, name: 'file #1.dsh', dashboard: { variables: [] } }}
                pIsView pIsActiveTab pBoardTimeMinMax={bounds} pModifyState={{ state: false, id: '' }}
                pChartVariableId="chart" pSetModifyState={jest.fn()} pParentWidth={1000} />
        </RecoilRoot>
    );
    const root = window.location.origin + '/web/api/tql';
    const rpc = jest.mocked(rpcMarkdownRender).mockResolvedValue('<div>Markdown result</div>');
    const { rerender } = render(chart(''));
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    rerender(chart('/folder/'));
    rerender(chart('/moved/'));
    await waitFor(() => expect(rpc.mock.calls.map(call => call[2])).toEqual([
        root, root + '/folder/file%20%231.dsh', root + '/moved/file%20%231.dsh',
    ]));
});
