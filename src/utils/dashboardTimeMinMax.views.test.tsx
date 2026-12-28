import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { RecoilRoot } from 'recoil';
import { getFiles } from '@/api/repository/fileTree';
import { fetchBlockTimeMinMax as readStandalone } from '@/api/repository/machiot';
import { fetchBlockTimeMinMax as readPublic } from '@/public-dashboard/api/repository/machiot';
import DashboardView from '@/view/Dashboard/DashboardView';
import PublicDashboardView from '@/public-dashboard/components/Dashboard/DashboardView';
import Panel from '@/components/dashboard/panels/StandalonePanel';
import PublicPanel from '@/public-dashboard/components/panels/Panel';
import { buildFullTypingQuery } from './fullTypingDateBin';
import Dashboard from '@/components/dashboard';
import { useTabBoards } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { CheckDataCompatibility } from './CheckDataCompatibility';

jest.mock('@/api/repository/fileTree', () => ({ getFiles: jest.fn() }));
jest.mock('@/api/repository/machiot', () => ({ fetchBlockTimeMinMax: jest.fn(),
    fetchRollupVersion: async () => 'RECENT', getRollupTableList: async () => ({ db: 'MACHBASEDB', version: 'RECENT', tables: [] }),
}));
jest.mock('@/public-dashboard/api/repository/machiot', () => ({
    executeQuery: jest.fn().mockResolvedValue({ success: false }), fetchBlockTimeMinMax: jest.fn(),
}));
jest.mock('@/components/dashboard/panels/StandalonePanel', () => jest.fn(() => null));
jest.mock('@/public-dashboard/components/panels/Panel', () => jest.fn(() => null));
jest.mock('@/components/dashboard/panels/Panel', () => () => null);
jest.mock('@/hooks/useShareAvailability', () => ({ useShareAvailability: () => false }));

const originalFetch = global.fetch;
afterEach(() => {
    global.fetch = originalFetch;
    localStorage.removeItem('view');
    jest.clearAllMocks();
});

const surfaces = [
    { route: '/view', path: '/view/*', Viewer: DashboardView, panel: Panel, read: readStandalone },
    { route: '/board', path: '/*', Viewer: PublicDashboardView, panel: PublicPanel, read: readPublic },
] as const;

describe.each(['main', 'public'])('%s variable distance controls', surface => {
    function Board() {
        const board = useTabBoards()[0];
        return <Dashboard pInfo={board} pWidth={900} pDragStat={false} pSetIsSaveModal={jest.fn()} />;
    }

    async function open(filter?: object[]) {
        const block = { type: 'tag', table: 'SYS.T', name: 'NAME', time: '{{axis}}', timeType: 20, timeBaseTime: true,
            tableInfo: [['NAME', 5], ['TIME', 6], ['OD', 20, 0, 1, 16777216], ['VALUE', 5], ['READING', 20]], tag: 'A', value: 'READING', aggregator: 'avg',
            ...(filter && { useCustom: true, filter, values: [{ value: 'READING', aggregator: 'avg' }] }) };
        const panels = [{ id: 'line', type: 'Line', blockList: [block] }];
        const variables = [['axis', 'OD'], ['kind', 'idle'], ['limit', '5']].map(([id, value]) => {
            const selected = { id, type: 'CSV', value };
            return { id, type: 'SELECT', label: id, key: '{{' + id + '}}', use: selected, valueList: [selected] };
        });
        const distanceRange = { start: 'last-10', end: 'last' };
        const dashboard = { panels, timeRange: { start: 'now-1h', end: 'now', refresh: 'Off' }, variables, distanceRange };
        const file = JSON.stringify({ id: 'd', name: 'source.dsh', type: 'dsh', path: '/', dashboard });
        const read = surface === 'main' ? readStandalone : readPublic;
        jest.mocked(read).mockResolvedValue([[7, 92]]);
        global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => file });
        if (surface === 'main') {
            render(<TabsTestRoot initialBoards={[CheckDataCompatibility(file, 'dsh')]}><Board /></TabsTestRoot>);
        } else {
            render(<RecoilRoot>
                <MemoryRouter initialEntries={['/board/source.dsh']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                    <Routes><Route path="/*" element={<PublicDashboardView />} /></Routes>
                </MemoryRouter>
            </RecoilRoot>);
        }
        await screen.findByTestId('panel-line');
        expect(read).not.toHaveBeenCalled();
        return read;
    }

    const tag = { column: 'NAME', operator: '=', value: 'A', useFilter: true };
    const typed = (typingValue: string) => ({ ...tag, useTyping: true, typingValue });
    test.each([
        [tag, { ...tag, column: 'VALUE', value: '{{kind}}' }],
        [tag, typed("VALUE = '{{kind}}'")],
        [tag, typed('VALUE = "{{kind}}"')],
        [tag, typed('VALUE IN ("{{kind}}")')],
        [tag, typed('VALUE IN ("{{kind}}", "NAME")')],
        [tag, { useTyping: true, useFilter: false, typingValue: '' }],
        [tag, { useTyping: true, useFilter: false, typingValue: '   ' }],
        [typed("NAME = 'A' AND VALUE = '{{kind}}'")],
        [typed("READING > {{limit}} AND NAME = 'A'")],
    ])('the modal and arrow measure the same fixed tag with a variable filter (%#)', async (...filter) => {
        const read = await open(filter);
        await act(async () => { fireEvent.click(screen.getByTestId('distance-edit')); });
        expect(read).toHaveBeenCalledWith(expect.objectContaining({ time: 'OD' }), 'A');
        expect(screen.getByTestId('distance-readout-value')).toHaveTextContent('82–92');
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        await act(async () => { fireEvent.click(within(screen.getByTestId('distance-edit')).getByTestId('shift-forward')); });
        expect(read).toHaveBeenCalledTimes(2);
        expect(screen.getByTestId('distance-edit')).toHaveTextContent('87 ~ 97');
    });

    test('the right arrow shifts the measured 82–92 window by five', async () => {
        const read = await open();
        await act(async () => { fireEvent.click(within(screen.getByTestId('distance-edit')).getByTestId('shift-forward')); });
        expect(read).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledWith(expect.objectContaining({ time: 'OD', tag: 'A' }), undefined);
        expect(screen.getByTestId('distance-edit')).toHaveTextContent('87 ~ 97');
    });

    test('the modal measures the same axis and displays both anchored edges', async () => {
        const read = await open();
        await act(async () => { fireEvent.click(screen.getByTestId('distance-edit')); });
        expect(read).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledWith(expect.objectContaining({ time: 'OD', tag: 'A' }), undefined);
        expect(screen.getByTestId('distance-readout-value')).toHaveTextContent('82–92');
        fireEvent.change(screen.getByTestId('from-input'), { target: { value: '81' } });
        expect(screen.getByTestId('from-input')).toHaveValue('81');
        expect(read).toHaveBeenCalledTimes(1);
    });
});

const incomplete = [
    { useTyping: true, typingValue: 'READING >' },
    { useTyping: true, typingValue: '(READING BETWEEN 1)' },
    { useTyping: true, typingValue: 'READING IN (1 2)' },
    { useFilter: true, column: 'READING', operator: '=', value: '' },
    { useFilter: true, column: 'READING', operator: 'in', value: '' },
];
test.each(surfaces.flatMap(surface => ['stale SQL', 'tag variable', ...incomplete].map(scenario => ({ ...surface, scenario }))))('$route $scenario reads the first usable source on load and refresh, keeping the original panels', async ({ route, path, Viewer, panel, read, scenario }) => {
    const block = { type: 'tag', table: 'SYS.T', name: 'NAME', time: 'TIME', timeType: 6, tag: 'A', value: 'VALUE', aggregator: 'avg', alias: '' };
    const first = scenario === 'tag variable' ? { ...block, tag: '{{tag}}' } : block;
    const text = buildFullTypingQuery(first).replace("'A'", "'B'");
    const panels = [
        ...(typeof scenario === 'string' ? [{ id: 'bad', type: 'Unsupported', blockList: [{ type: 'tag', useCustom: true, filter: [{ useTyping: true, typingValue: "NAME='A'" }] }] }] : []),
        { id: 'sql', type: 'Line', blockList: [typeof scenario === 'string'
            ? { ...first, customFullTyping: { use: true, text, dirty: false } }
            : { ...block, tag: '', useCustom: true, tableInfo: [['NAME', 5], ['TIME', 6], ['READING', 20]],
                filter: [{ useTyping: true, typingValue: "NAME = 'A'" }, scenario] }] },
        { id: 'good', type: 'Line', blockList: [{ ...block, useCustom: true, filter: [{ useTyping: true, typingValue: "NAME='B'" }] }] },
    ];
    const dashboard = { panels, timeRange: { start: 'last-1h', end: 'last', refresh: 'Off' }, variables: [] };
    const file = JSON.stringify({ dashboard });
    (getFiles as jest.Mock).mockResolvedValue(file);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => file });
    jest.mocked(read).mockResolvedValueOnce([[0, 14 * 3600e9]]).mockResolvedValueOnce([[0, 15 * 3600e9]]);
    render(<RecoilRoot>
        <MemoryRouter initialEntries={[route + '/source.dsh']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <Routes><Route path={path} element={<Viewer />} /></Routes>
        </MemoryRouter>
    </RecoilRoot>);
    await screen.findByTestId('panel-good');
    const current = () => jest.mocked(panel).mock.calls.at(-1)?.[0];
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ table: 'SYS.T', useCustom: true }), 'B', 'board');
    expect(current()?.pBoardTimeMinMax).toMatchObject({ min: 13 * 3600e3, max: 14 * 3600e3 });
    fireEvent.click(screen.getByTestId('refresh'));
    await waitFor(() => expect(current()?.pBoardTimeMinMax).toMatchObject({ min: 14 * 3600e3, max: 15 * 3600e3 }));
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenLastCalledWith(expect.objectContaining({ table: 'SYS.T', useCustom: true }), 'B', 'board');
    expect(current()?.pBoardInfo.dashboard).toMatchObject(dashboard);
});

test.each(surfaces)('$route loads and refreshes with the table in generated SQL, leaving both panels intact', async ({ route, path, Viewer, panel, read }) => {
    const block = { type: 'tag', table: 'T', userName: 'APP', name: 'NAME', time: 'TIME', timeType: 6, tag: 'A', value: 'VALUE', aggregator: 'avg', alias: '' };
    const text = buildFullTypingQuery(block);
    const panels = [
        { id: 'sql', type: 'Line', blockList: [{ ...block, customFullTyping: { use: true, text, dirty: false } }] },
        { id: 'good', type: 'Line', blockList: [{ ...block, table: 'SYS.T', userName: 'SYS' }] },
    ];
    const dashboard = { panels, timeRange: { start: 'last-1h', end: 'last', refresh: 'Off' }, variables: [] };
    const file = JSON.stringify({ dashboard });
    (getFiles as jest.Mock).mockResolvedValue(file);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => file });
    jest.mocked(read).mockImplementation(async target => [[0, (target.table === 'SYS.T' ? 10 : 14) * 3600e9]]);
    render(<RecoilRoot>
        <MemoryRouter initialEntries={[route + '/source.dsh']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <Routes><Route path={path} element={<Viewer />} /></Routes>
        </MemoryRouter>
    </RecoilRoot>);
    await screen.findByTestId('panel-good');
    const current = () => jest.mocked(panel).mock.calls.at(-1)?.[0];
    expect(current()?.pBoardTimeMinMax).toMatchObject({ min: 9 * 3600e3, max: 10 * 3600e3 });
    fireEvent.click(screen.getByTestId('refresh'));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(read).toHaveBeenLastCalledWith(expect.objectContaining({ table: 'SYS.T', customFullTyping: { use: true, text, dirty: false } }), undefined, 'board');
    expect(current()?.pBoardInfo.dashboard).toMatchObject(dashboard);
});

async function renderShiftBoard({ route, path, Viewer, panel, read }: typeof surfaces[number], start: string) {
    const block = { type: 'tag', table: 'SYS.T', name: 'NAME', time: 'TIME', timeType: 6, tag: 'A', value: 'VALUE', aggregator: 'avg' };
    const panels = [{ id: 'line', type: 'Line', blockList: [block] }];
    const dashboard = { panels, timeRange: { start, end: 'now', refresh: 'Off' }, variables: [] };
    const file = JSON.stringify({ dashboard });
    (getFiles as jest.Mock).mockResolvedValue(file);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => file });
    jest.mocked(read).mockResolvedValue([[0, 10 * 3600e9]]);
    render(<RecoilRoot>
        <MemoryRouter initialEntries={[route + '/source.dsh']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <Routes><Route path={path} element={<Viewer />} /></Routes>
        </MemoryRouter>
    </RecoilRoot>);
    await act(async () => {});
    const current = () => jest.mocked(panel).mock.calls.at(-1)![0];
    return { current, initial: current(), dashboard };
}

test.each(surfaces)('$route shifts a new six-hour wall clock selection without starting a data read', async surface => {
    const hour = 3_600_000;
    jest.useFakeTimers({ now: 14 * hour });
    try {
        const { current, initial, dashboard } = await renderShiftBoard(surface, 'now-1h');
        expect(initial.pBoardTimeMinMax).toMatchObject({ min: 13 * hour, max: 14 * hour });
        fireEvent.click(screen.getByTestId(surface.route === '/view' ? 'time-range' : 'time-edit'));
        fireEvent.change(screen.getByTestId('from-input'), { target: { value: 'now-6h' } });
        expect(surface.read).not.toHaveBeenCalled();
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Apply' })); });
        expect(current().pBoardInfo.dashboard.timeRange.start).toBe('now-6h');
        jest.setSystemTime(14 * hour + 1000);
        await act(async () => { fireEvent.click(screen.getByTestId('shift-forward')); });
        expect(surface.read).not.toHaveBeenCalled();
        expect(current().pBoardTimeMinMax).toMatchObject({ min: 11 * hour, max: 17 * hour });
        expect(current().pBoardInfo.dashboard.panels).toEqual(initial.pBoardInfo.dashboard.panels);
        expect(initial.pBoardInfo.dashboard).toMatchObject(dashboard);
    } finally { jest.useRealTimers(); }
});

test.each(surfaces)('$route shifts a new six-hour selection before the previous read completes', async surface => {
    const hour = 3_600_000;
    jest.useFakeTimers({ now: 14 * hour });
    let finish!: (rows: number[][]) => void;
    try {
        const { current, initial, dashboard } = await renderShiftBoard(surface, 'last-1h');
        expect(initial.pBoardTimeMinMax).toMatchObject({ min: 9 * hour, max: 14 * hour });
        fireEvent.click(screen.getByTestId(surface.route === '/view' ? 'time-range' : 'time-edit'));
        fireEvent.change(screen.getByTestId('from-input'), { target: { value: 'last-2h' } });
        jest.mocked(surface.read).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Apply' })); });
        expect(current().pBoardInfo.dashboard.timeRange.start).toBe('last-2h');
        expect(surface.read).toHaveBeenCalledTimes(2);
        jest.setSystemTime(14 * hour + 1000);
        await act(async () => { fireEvent.click(screen.getByTestId('shift-forward')); });
        await act(async () => { finish([[0, 7 * 3600e9]]); });
        expect(current().pBoardTimeMinMax).toMatchObject({ min: 11 * hour, max: 17 * hour });
        expect(current().pBoardInfo.dashboard.panels).toEqual(initial.pBoardInfo.dashboard.panels);
        expect(initial.pBoardInfo.dashboard).toMatchObject(dashboard);
    } finally { jest.useRealTimers(); }
});

test.each(surfaces)('$route shifts the resolved five-hour mixed window and keeps both anchors in the original file', async surface => {
    const hour = 3_600_000;
    jest.useFakeTimers({ now: 14 * hour });
    try {
        const { current, initial, dashboard } = await renderShiftBoard(surface, 'last-1h');
        expect(initial.pBoardTimeMinMax).toMatchObject({ min: 9 * hour, max: 14 * hour });
        await act(async () => { await jest.advanceTimersByTimeAsync(1000); });
        await act(async () => { fireEvent.click(screen.getByTestId('shift-forward')); });
        expect(current().pBoardTimeMinMax).toMatchObject({ min: 11.5 * hour, max: 16.5 * hour });
        expect(current().pBoardInfo.dashboard.panels).toEqual(initial.pBoardInfo.dashboard.panels);
        expect(initial.pBoardInfo.dashboard).toMatchObject(dashboard);
    } finally { jest.useRealTimers(); }
});
