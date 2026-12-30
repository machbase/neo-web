import i18n from '@/i18n';
import { ChartThemeBackgroundColor } from '@/utils/constants';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useTabBoards, useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { sqlOriginDataDownloader } from '@/utils/sqlOriginDataDownloader';
import { fetchBlockTimeMinMax } from '@/api/repository/machiot';
import PanelHeader from './EditorPanelHeader';
import RuntimePanel from './RuntimePanel';
import { createTagAnalyzerBoardFromDashboard } from '@/components/tagAnalyzer/application/adapters';

// The hand-off is stubbed at its own boundary: asserting on this mock is the difference between
// "the entry did nothing" and "the entry was not there", and only the second is the guarantee here.
jest.mock('@/components/tagAnalyzer/application/adapters', () => ({
    createTagAnalyzerBoardFromDashboard: jest.fn(() => ({ id: 'taz-board-1', name: 'panel.taz' })),
}));

jest.mock('@/components/modal/SaveDashboardModal', () => ({
    SaveDashboardModal: ({ ownerTabId, pDashboardTime }: any) => <><div data-testid="export-owner">{ownerTabId} {pDashboardTime.start}</div><output data-testid="tql-range">{JSON.stringify(pDashboardTime)}</output></>,
}));
jest.mock('@/utils/sqlOriginDataDownloader', () => ({
    ...jest.requireActual('@/utils/sqlOriginDataDownloader'),
    sqlOriginDataDownloader: jest.fn(),
}));
jest.mock('@/utils/DashboardQueryParser', () => ({
    ...jest.requireActual('@/utils/DashboardQueryParser'),
    parseDashboardSeries: (...args: any[]) => args[6]?.exactMilliseconds ? jest.requireActual('@/utils/DashboardQueryParser').parseDashboardSeries(...args) : ({ slots: [{ origin: { kind: 'block', index: 0 }, visible: true, query: { sql: 'SELECT * FROM EXAMPLE' }, alias: { name: 'sensor-1', useQuery: true } }], injection: '' } as any),
}));
jest.mock('@/api/repository/machiot', () => ({ fetchBlockTimeMinMax: jest.fn(async () => []) }));

// The panel's time-range tooltip positions itself after mount, which is state this test never reads
// and jsdom cannot measure — it only turns the run's output into act() warnings.
jest.mock('react-tooltip', () => ({ Tooltip: () => null }));
jest.mock('@/plugin/echartsRuntime', () => ({ ...jest.requireActual('@/plugin/echartsRuntime'), loadEcharts: async () => undefined }));

const openTagAnalyzerBoard = createTagAnalyzerBoardFromDashboard as jest.Mock;

// Menu.Content observes itself to reposition, and jsdom has no ResizeObserver.
class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
}

const BOARD_ID = 'board-1';

test('a minimal extension panel without chart fields or a time range has a usable header', () => {
    const { container } = renderHeader({ id: 'p', type: 'Extension', extension: { installName: 'field-note', typeId: 'note', settings: {} } });
    openPanelMenu(container);
    expect(screen.getByTestId('duplicate')).toBeInTheDocument();
    expect(screen.getByTestId('setting')).toBeInTheDocument();
    expect(screen.queryByTestId('download-data')).toBeNull();
    expect(screen.queryByTestId('child-board')).toBeNull();
});

test.each(['   ', null, 42])('hides the linked board action without a file name (%p)', value => {
    const { container } = renderHeader({ id: 'p', type: 'Extension', childBoard: value });
    openPanelMenu(container);
    expect(screen.queryByTestId('child-board')).toBeNull();
});

test('the linked board item uses the same encoded file URL as the SDK', () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    try {
        const { container } = renderHeader({ id: 'p', type: 'Extension', childBoard: '  group/Range #2.DSH  ' });
        openPanelMenu(container);
        fireEvent.click(screen.getByTestId('child-board'));
        expect(open).toHaveBeenCalledWith(window.location.origin + '/web/ui/view/group/Range%20%232.DSH', '_blank', 'noopener,noreferrer');
    } finally { open.mockRestore(); }
});

const createBlock = (overrides: Record<string, any> = {}) => ({
    id: 'block-1',
    type: 'tag',
    useCustom: false,
    isVisible: true,
    customFullTyping: { use: false, text: '' },
    userName: 'SYS',
    table: 'EXAMPLE',
    tag: 'sensor-1',
    alias: '',
    name: 'NAME',
    time: 'TIME',
    value: 'VALUE',
    tableInfo: [
        ['NAME', 5, 0, 0, 0],
        ['TIME', 6, 0, 1, 0],
        ['VALUE', 20, 0, 2, 0],
    ],
    ...overrides,
});

const createPanel = (blockList: any[], overrides: Record<string, any> = {}) => ({
    id: 'panel-1',
    title: 'panel',
    type: 'Line',
    theme: 'dark',
    useCustomTime: false,
    useCustomDistance: false,
    timeRange: { start: 'now-1h', end: 'now', refresh: 'Off' },
    chartOptions: {},
    blockList,
    ...overrides,
});

const createBoard = (panel: any, id = BOARD_ID) => ({
    id, type: 'dsh', path: '', name: id,
    dashboard: { timeRange: { start: id === BOARD_ID ? 'now-1h' : 'now-2h', end: 'now', refresh: 'Off' }, variables: [], panels: [panel] },
});

const renderHeader = (panel: any) => {
    const board = createBoard(panel);
    const other = createBoard(panel, 'other');
    let commands!: ReturnType<typeof useTabRuntimeCommands>;
    let read!: ReturnType<typeof useReadTabsTransaction>;
    function Header() {
        commands = useTabRuntimeCommands();
        read = useReadTabsTransaction();
        return <PanelHeader pShowEditPanel={jest.fn()} pPanelInfo={panel} pBoardInfo={board} pIsView={false} pIsHeader={false} pType={undefined} />;
    }
    const view = render(<TabsTestRoot initialBoards={[board, other] as any}><Header /></TabsTestRoot>);
    return { ...view, read, commands, board, other };
};

const openPanelMenu = (container: HTMLElement) => {
    const trigger = container.querySelector('.menu__trigger');
    if (!trigger) throw new Error('panel menu trigger not found');
    fireEvent.click(trigger);
};

test.each([['Tql chart', false], ['Line', true]] as const)('%s editor portal follows the shell dark flag', (type, dark) => {
    const panel = createPanel([], { type, theme: 'dark' });
    const board = createBoard(panel);
    const { container } = render(<TabsTestRoot initialBoards={[board] as any}>
        <RuntimePanel env={{ surface: 'main' }} EditorHeader={PanelHeader} pPanelInfo={panel}
            pBoardInfo={board} pIsActiveTab={false} pChartVariableId="board" />
    </TabsTestRoot>);
    openPanelMenu(container);
    expect(screen.getByTestId('wrap').classList.contains('neo-dark-island')).toBe(dark);
    expect(screen.getByTestId('dashboard-panel-menu').classList.contains('neo-dark-island')).toBe(dark);
});

test('the editor passes distance edges without a time precision switch', () => {
    const panel = createPanel([createBlock({ time: 'ODOMETER', timeType: 20, timeBaseTime: true })]);
    const board = createBoard(panel);
    const { container } = render(<TabsTestRoot initialBoards={[board] as any}>
        <PanelHeader pPanelInfo={panel} pBoardInfo={board} queryRange={{ start: 1, end: 300 }} />
    </TabsTestRoot>);
    openPanelMenu(container);
    fireEvent.click(screen.getByTestId('save-to-tql'));
    expect(JSON.parse(screen.getByTestId('tql-range').textContent!)).toEqual({ axis: 'distance', start: 1, end: 300 });
});

beforeAll(() => {
    (global as any).ResizeObserver = (global as any).ResizeObserver ?? ResizeObserverStub;
});

beforeEach(() => {
    jest.clearAllMocks();
});

// The Tag Analyzer charts one series per tag name. Until now the entry was drawn for every chart
// panel, so a panel built on v8.7's tagless types offered a door that only ever answered with an
// error toast — the type has no tag column for a series to name.
describe('PanelHeader Tag Analyzer entry', () => {
    test('a tag panel offers it, and it opens a board', () => {
        const { container } = renderHeader(createPanel([createBlock()]));
        openPanelMenu(container);

        const entry = screen.getByRole('button', { name: 'Show Taganalyzer' });
        fireEvent.click(entry);

        expect(openTagAnalyzerBoard).toHaveBeenCalledTimes(1);
    });

    test.each(['view', 'transaction'])('a %s panel does not offer it at all', (type) => {
        // The shape a real tagless block carries: repairDashboardBlockForTableColumns forces
        // useCustom on, because there is no tag column to collapse onto.
        const { container } = renderHeader(createPanel([createBlock({ type, useCustom: true })]));
        openPanelMenu(container);

        expect(screen.queryByRole('button', { name: 'Show Taganalyzer' })).toBeNull();
        // The rest of the menu is untouched.
        expect(screen.getByRole('button', { name: 'Download data' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Setting' })).toBeInTheDocument();
    });

    test('a panel mixing a tagless block with a tag one keeps it', () => {
        const { container } = renderHeader(createPanel([createBlock({ id: 'block-2', type: 'view', useCustom: true }), createBlock()]));
        openPanelMenu(container);

        expect(screen.getByRole('button', { name: 'Show Taganalyzer' })).toBeInTheDocument();
    });
});

test.each(['Extension', 'Tql chart'])('a %s menu ignores non-array legacy blocks', type => {
    const panel = { id: 'p', type, blockList: { length: 3 }, transformBlockList: {} };
    const { container } = renderHeader(panel);
    openPanelMenu(container);
    expect(screen.getByTestId('setting')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show Taganalyzer' })).toBeNull();
    expect(panel.blockList).toEqual({ length: 3 });
});

test('duplicating makes a fresh ID and deleting the source drops its empty group', () => {
    const panel = { id: 'p', type: 'Extension', title: 'Source', extension: { installName: 'notes', typeId: 'note', settings: { count: 2 } } };
    const board = { ...createBoard(panel), path: '', dashboard: { ...createBoard(panel).dashboard, panels: [panel], syncGroups: [{ id: 'A', name: 'First', panelIds: ['p'] }] } };
    function Contents() {
        const current = useTabBoards()[0];
        return <><output data-testid="board-data">{JSON.stringify(current.dashboard)}</output>
            {current.dashboard.panels.some((item: any) => item.id === panel.id) &&
                <PanelHeader pPanelInfo={panel} pBoardInfo={current} pIsView={false} />}</>;
    }
    const { container } = render(<TabsTestRoot initialBoards={[board] as any}><Contents /></TabsTestRoot>);
    const data = () => JSON.parse(screen.getByTestId('board-data').textContent!);
    openPanelMenu(container);
    fireEvent.click(screen.getByTestId('duplicate'));
    const copy = data().panels[1];
    expect(copy.id).not.toBe(panel.id);
    expect(copy).toEqual({ ...panel, id: copy.id });
    expect(data().syncGroups).toEqual(board.dashboard.syncGroups);
    openPanelMenu(container);
    fireEvent.click(screen.getByTestId('delete'));
    fireEvent.click(screen.getByTestId('confirm'));
    expect(data().syncGroups).toEqual([]);
    expect(data().panels).toEqual([copy]);
});

test('toggling Geomap zoom preserves the panel ID and its time group', () => {
    const panel = createPanel([], { type: 'Geomap', chartOptions: { useZoomControl: false } });
    const groups = [{ id: 'A', name: 'First', panelIds: [panel.id] }];
    const board = { ...createBoard(panel), path: '', dashboard: { ...createBoard(panel).dashboard, panels: [panel], syncGroups: groups } };
    const onPanelEdited = jest.fn();
    function Contents() {
        const current = useTabBoards()[0];
        return <><output>{JSON.stringify(current.dashboard)}</output>
            <PanelHeader pPanelInfo={current.dashboard.panels[0]} pBoardInfo={current} onPanelEdited={onPanelEdited} /></>;
    }
    const { container } = render(<TabsTestRoot initialBoards={[board] as any}><Contents /></TabsTestRoot>);
    openPanelMenu(container);
    fireEvent.click(screen.getByTestId('geomap-zoom'));
    const updated = JSON.parse(screen.getByRole('status').textContent!);
    expect(updated.panels).toEqual([{ ...panel, chartOptions: { useZoomControl: true } }]);
    expect(updated.syncGroups).toEqual(groups);
    expect(onPanelEdited).toHaveBeenCalledWith(panel.id);
});

import { BoardTimeGroups } from '../extensions/BoardTimeGroups';
import { usePanelTime } from '../extensions/usePanelTime';
import { DefaultTagTableOption } from '@/utils/eChartHelper';

function renderGroupedPanel(panel: ReturnType<typeof createPanel>) {
    const board = createBoard(panel);
    function Sender() {
        const time = usePanelTime('sender');
        return <button onClick={() => time!.setRange({ start: 3123.5, end: 6456.5 })}>Set range</button>;
    }
    const groups = [{ id: 'g', name: 'g', panelIds: ['sender', panel.id] }];
    const { container } = render(<TabsTestRoot initialBoards={[board] as any}>
        <BoardTimeGroups groups={groups}><Sender /><PanelHeader pPanelInfo={panel} pBoardInfo={board} /></BoardTimeGroups>
    </TabsTestRoot>);
    fireEvent.click(screen.getByText('Set range'));
    openPanelMenu(container);
}

test.each([false, true])('Download data exports the active fractional time-group range (custom SQL=%s)', async customSql => {
    const block = { ...DefaultTagTableOption, ...createBlock(), aggregator: 'avg',
        customFullTyping: { use: customSql, text: 'SELECT {{from_ns}}, {{to_ns}}' } };
    renderGroupedPanel(createPanel([block], {
        w: 4, xAxisOptions: [{ useBlockList: [0] }], transformBlockList: [], useCustomTime: true,
        timeRange: { start: 1000, end: 2000, refresh: 'Off' },
    }));
    fireEvent.click(screen.getByTestId('download-data'));
    await waitFor(() => expect(sqlOriginDataDownloader).toHaveBeenCalledTimes(1));
    const query = new URL(jest.mocked(sqlOriginDataDownloader).mock.calls[0][0]).searchParams.get('$');
    expect(query).toContain(customSql ? 'SELECT 3123500000, 6456500000' : 'BETWEEN 3123500000 AND 6456500000');
});

test.each(['tag-analyzer', 'save-to-tql'])('%s uses the group range before the saved custom range', action => {
    renderGroupedPanel(createPanel([createBlock()], { useCustomTime: true }));
    fireEvent.click(screen.getByTestId(action));
    const range = action === 'tag-analyzer' ? openTagAnalyzerBoard.mock.calls[0][0].timeRange
        : JSON.parse(screen.getByTestId('tql-range').textContent!);
    expect(range).toMatchObject({ start: 3123.5, end: 6456.5 });
});

describe('panel menu ownership', () => {
    const panel = createPanel([createBlock()], { timeRange: { start: '', end: '', refresh: '5 seconds' } });

    it('opens TQL export with the dashboard that owns the panel', () => {
        const { container } = renderHeader(panel);
        openPanelMenu(container);
        fireEvent.click(screen.getByTestId('save-to-tql'));
        expect(screen.getByTestId('export-owner')).toHaveTextContent(BOARD_ID + ' now-1h');
    });

    it('changes refresh and deletes only the owner panel even with duplicate panel IDs', () => {
        const { read, container, other } = renderHeader(panel);
        fireEvent.click(screen.getByTestId('auto-refresh'));
        fireEvent.click(screen.getByTestId('option-Off'));
        expect(read.getBoards()[0].dashboard.panels[0].timeRange.refresh).toBe('Off');
        expect(read.getBoards()[1]).toBe(other);
        openPanelMenu(container);
        fireEvent.click(screen.getByTestId('delete'));
        fireEvent.click(screen.getByTestId('confirm'));
        expect(read.getBoards()[0].dashboard.panels).toEqual([]);
        expect(read.getBoards()[1]).toBe(other);
    });

    it('builds CSV from the owner and opens the analyzer with its range', async () => {
        const { container, read } = renderHeader(panel);
        openPanelMenu(container);
        fireEvent.click(screen.getByTestId('download-data'));
        await waitFor(() => expect(sqlOriginDataDownloader).toHaveBeenCalledTimes(1));
        expect(sqlOriginDataDownloader).toHaveBeenCalledWith(expect.stringContaining('SELECT'), expect.anything(), 'sensor-1');
        openPanelMenu(container);
        fireEvent.click(screen.getByTestId('tag-analyzer'));
        expect(openTagAnalyzerBoard).toHaveBeenCalledWith(expect.objectContaining({ timeRange: expect.objectContaining({ start: 'now-1h' }) }));
        expect(read.getBoards()).toHaveLength(3);
        expect(read.getSelectedTabId()).toBe(read.getBoards()[2].id);
    });

    it.each(['switch', 'close', 'replace'])('rejects all five stale menu actions on %s', async action => {
        const { container, commands, read } = renderHeader(panel);
        const original = read.getBoards()[0];
        act(() => {
            if (action === 'switch') commands.selectTabAt(1);
            else if (action === 'close') commands.closeTab(BOARD_ID);
            else {
                commands.replaceTabById(BOARD_ID, { ...original, type: 'new' });
                commands.replaceTabById(BOARD_ID, original);
            }
        });
        const before = read.getBoards();
        const selected = read.getSelectedTabId();
        fireEvent.click(screen.getByTestId('auto-refresh'));
        fireEvent.click(screen.getByTestId('option-Off'));
        for (const id of ['delete', 'save-to-tql', 'tag-analyzer', 'download-data']) {
            openPanelMenu(container);
            fireEvent.click(screen.getByTestId(id));
        }
        await act(async () => {});
        expect(screen.queryByTestId('dashboard-panel-delete-confirm')).toBeNull();
        expect(screen.queryByTestId('export-owner')).toBeNull();
        expect(openTagAnalyzerBoard).not.toHaveBeenCalled();
        expect(fetchBlockTimeMinMax).not.toHaveBeenCalled();
        expect(sqlOriginDataDownloader).not.toHaveBeenCalled();
        expect(read.getBoards()).toBe(before);
        expect(read.getSelectedTabId()).toBe(selected);
    });

    it('drops a CSV download already in progress when the body is replaced', async () => {
        const { commands, container, read } = renderHeader(panel);
        const original = read.getBoards()[0];
        openPanelMenu(container);
        fireEvent.click(screen.getByTestId('download-data'));
        expect(fetchBlockTimeMinMax).toHaveBeenCalledTimes(1);
        await act(async () => {
            commands.replaceTabById(BOARD_ID, { ...original, type: 'new' });
            commands.replaceTabById(BOARD_ID, original);
        });
        expect(sqlOriginDataDownloader).not.toHaveBeenCalled();
    });
});

test('translates an extension panel menu while preserving its settings', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const panel = createPanel([createBlock()], { type: 'Extension', extension: { installName: 'notes', typeId: 'note', settings: { path: 'd/X.DSH' } } });
        const original = JSON.stringify(panel);
        const { container } = renderHeader(panel);
        openPanelMenu(container);
        expect(screen.getByRole('button', { name: '설정' })).toBeInTheDocument();
        expect(screen.queryByTestId('child-board')).toBeNull();
        expect(JSON.stringify(panel)).toBe(original);
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('a direct Pie CSV only downloads B and T1 with NAME and VALUE', async () => {
    const blocks = ['A', 'B'].map((tag, i) => ({ ...DefaultTagTableOption, ...createBlock(), id: tag, tag, alias: tag, isVisible: !!i }));
    renderGroupedPanel(createPanel(blocks, { w: 4, type: 'Pie', xAxisOptions: [], transformBlockList: [
        { alias: 'bad', value: 'C', valid: true, selectedBlockIdxList: [2], isVisible: true },
        { alias: 'T1', value: 'A - A', valid: true, selectedBlockIdxList: [0], isVisible: true },
    ] }));
    fireEvent.click(screen.getByTestId('download-data'));
    await waitFor(() => expect(sqlOriginDataDownloader).toHaveBeenCalledTimes(1));
    const wrapper = new URL(jest.mocked(sqlOriginDataDownloader).mock.calls[0][0]).searchParams.get('$')!;
    expect(wrapper).toContain("$.yield('NAME', 'VALUE')");
    const requests = Array.from(wrapper.matchAll(/\$\.request\("([^"]+)"/g), match => new URL(match[1]).searchParams.get('$')!);
    expect(requests).toHaveLength(2);
    expect(requests[0]).toContain('PUSHVALUE(0, "B"');
    expect(requests[1]).toContain('PUSHVALUE(0, "T1"');
    expect(requests[1]).toContain('$.values[0].value');
    expect(requests.join('')).not.toContain('round(value');
});

test.each(['main', 'standalone', 'public'])('%s follows the actual TQL theme through the shell, header and chart', async surface => {
    const panel = createPanel([], { type: 'Tql chart', theme: 'dark', tqlInfo: { path: 'chart.tql', params: [] } });
    const board = createBoard(panel);
    const themes = ['dark', undefined, 'vintage', 'dark'] as const;
    let step = 0;
    const getTqlScripts = jest.fn(async () => {
        const index = step++;
        return { status: 200, headers: { 'x-chart-type': 'echarts' },
            data: { chartID: 'chart' + index, theme: themes[index], jsCodeAssets: [] } };
    });
    const scene = (index: number) => <TabsTestRoot initialBoards={[board] as any}>
        <RuntimePanel env={{ surface, getTqlScripts }} EditorHeader={surface === 'main' ? PanelHeader : undefined} pPanelInfo={panel}
            pBoardInfo={board} pIsActiveTab pIsHeader pChartVariableId={'board' + index} pParentWidth={600} pBoardTimeMinMax={{ min: 1000, max: 2000 }} />
    </TabsTestRoot>;
    const view = render(scene(0));
    const shell = screen.getByTestId('wrap');
    for (const [index, theme] of themes.entries()) {
        if (index) view.rerender(scene(index));
        await act(async () => {});
        const backgroundColor = ChartThemeBackgroundColor[theme ?? 'white'];
        const dark = theme === 'dark';
        expect(screen.getByTestId('wrap')).toBe(shell);
        expect(shell.classList.contains('neo-dark-island')).toBe(dark);
        expect(shell).toHaveStyle({ backgroundColor });
        expect(screen.getByTestId('header').classList.contains('panel-theme-white')).toBe(!dark);
        expect(screen.getByTestId('chart-host').firstElementChild).toHaveStyle({ backgroundColor });
        if (surface === 'main') {
            if (!screen.queryByTestId('dashboard-panel-menu')) openPanelMenu(view.container);
            expect(screen.getByTestId('dashboard-panel-menu').classList.contains('neo-dark-island')).toBe(dark);
        }
    }
    expect(getTqlScripts).toHaveBeenCalledTimes(themes.length);
});
