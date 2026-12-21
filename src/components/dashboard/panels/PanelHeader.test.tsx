import i18n from '@/i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { sqlOriginDataDownloader } from '@/utils/sqlOriginDataDownloader';
import { fetchBlockTimeMinMax } from '@/api/repository/machiot';
import PanelHeader from './PanelHeader';
import { createTagAnalyzerBoardFromDashboard } from '@/components/tagAnalyzer/application/adapters';

// The hand-off is stubbed at its own boundary: asserting on this mock is the difference between
// "the entry did nothing" and "the entry was not there", and only the second is the guarantee here.
jest.mock('@/components/tagAnalyzer/application/adapters', () => ({
    createTagAnalyzerBoardFromDashboard: jest.fn(() => ({ id: 'taz-board-1', name: 'panel.taz' })),
}));

jest.mock('@/components/modal/SaveDashboardModal', () => ({
    SaveDashboardModal: ({ ownerTabId, pDashboardTime }: any) => <div data-testid="export-owner">{ownerTabId} {pDashboardTime.start}</div>,
}));
jest.mock('@/utils/sqlOriginDataDownloader', () => ({
    ...jest.requireActual('@/utils/sqlOriginDataDownloader'),
    sqlOriginDataDownloader: jest.fn(),
}));
jest.mock('@/utils/DashboardQueryParser', () => ({
    ...jest.requireActual('@/utils/DashboardQueryParser'),
    DashboardQueryParser: () => [[{ sql: 'SELECT * FROM EXAMPLE' }], [{ name: 'sensor-1', useQuery: true }], ''],
}));
jest.mock('@/api/repository/machiot', () => ({ fetchBlockTimeMinMax: jest.fn(async () => []) }));

// The panel's time-range tooltip positions itself after mount, which is state this test never reads
// and jsdom cannot measure — it only turns the run's output into act() warnings.
jest.mock('react-tooltip', () => ({ Tooltip: () => null }));

const openTagAnalyzerBoard = createTagAnalyzerBoardFromDashboard as jest.Mock;

// Menu.Content observes itself to reposition, and jsdom has no ResizeObserver.
class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
}

const BOARD_ID = 'board-1';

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

// issue-1544 r13: the child board link goes through the one share-link rule (toDshPath), like ShareModal —
// split('.')[0] cut `v1.2.dsh` to `v1` and rebuilt `X.DSH` as `X.dsh` in the view.
// #1576: it opens the logged-in view (/web/ui/view), not the shared link (/web/ui/board), which a server with
// HTTP token auth on answers with 401.
describe('PanelHeader child board link (share-link rule)', () => {
    test.each([
        ['d/X.DSH', '/web/ui/view/d/X.DSH'],
        ['v1.2.dsh', '/web/ui/view/v1.2.dsh'],
        ['d/old', '/web/ui/view/d/old.dsh'],
        ['/TEST/d#1.dsh', '/web/ui/view/TEST/d%231.dsh'],
    ])('childBoard %s → %s', (childBoard, expected) => {
        const sOpen = jest.spyOn(window, 'open').mockImplementation(() => null);
        const { container } = renderHeader(createPanel([createBlock()], { type: 'Video', chartOptions: { childBoard, source: {} } }));
        openPanelMenu(container);
        fireEvent.click(screen.getByRole('button', { name: 'Child board' }));
        expect(sOpen).toHaveBeenCalledWith(window.location.origin + expected);
        sOpen.mockRestore();
    });

    // r15: an empty child board made '.../board/undefined' (before) / '.../board/.dsh' (toDshPath) — no link at all now
    test.each([[''], ['  '], [undefined]])('childBoard %p → no window opened', (childBoard) => {
        const sOpen = jest.spyOn(window, 'open').mockImplementation(() => null);
        const { container } = renderHeader(createPanel([createBlock()], { type: 'Video', chartOptions: { childBoard, source: {} } }));
        openPanelMenu(container);
        fireEvent.click(screen.getByRole('button', { name: 'Child board' }));
        expect(sOpen).not.toHaveBeenCalled();
        sOpen.mockRestore();
    });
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

test('translates the video panel menu while preserving the child board path', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    const open = jest.spyOn(window, 'open').mockImplementation(() => null);
    try {
        const panel = createPanel([createBlock()], { type: 'Video', chartOptions: { childBoard: 'd/X.DSH', source: {} } });
        const original = JSON.stringify(panel);
        const { container } = renderHeader(panel);
        openPanelMenu(container);
        expect(screen.getByRole('button', { name: '설정' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '하위 Dashboard' }));
        expect(open).toHaveBeenCalledWith(window.location.origin + '/web/ui/view/d/X.DSH');
        expect(JSON.stringify(panel)).toBe(original);
    } finally {
        open.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
