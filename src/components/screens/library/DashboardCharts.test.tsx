import i18n from '@/i18n';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import request from '@/api/core';
import { invalidateRequestSession } from '@/api/core/requestSession';
import { __resetCurrentDatabaseResolver } from '@/api/repository/currentDatabase';
import { resetCurrentDatabase } from '@/utils/currentDatabaseState';
import { usePanelRollup } from '@/dashboardRuntime/boardStartup';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import PanelShell from '@/components/dashboard/panels/PanelShell';
import { PreviewPanel, usePreviewBoard, type PreviewBoard } from './DashboardCharts';
import { partsOf } from './documentParts';

jest.mock('@/api/core', () => jest.fn());
const mockPanel = jest.fn<JSX.Element, [any]>(() => <div data-testid="mock-panel" />);
jest.mock('@/components/dashboard/panels/Panel', () => ({
    __esModule: true,
    default: (props: any) => mockPanel(props),
}));

const BOARD = {
    dashboard: { title: 'Board', timeRange: { start: 'now-1h', end: 'now', refresh: 'Off' }, panels: [], variables: [] },
    range: { min: 1_700_000_000_000, max: 1_700_003_600_000 },
    startup: null,
    chartId: 'chart-1',
} satisfies PreviewBoard;

const renderPreview = (panel: any, name = 'Panel A') =>
    render(
        <TabsTestRoot>
            <PreviewPanel panel={panel} board={BOARD} name={name} />
        </TabsTestRoot>,
    );

const originalResizeObserver = window.ResizeObserver;

beforeEach(() => {
    mockPanel.mockClear();
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 400 });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 240 });
    window.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
    } as any;
});

afterEach(async () => {
    window.ResizeObserver = originalResizeObserver;
    await act(async () => {
        await i18n.changeLanguage('en');
    });
});

it('shows a dashboard-only notice for an Extension panel without mounting Panel', async () => {
    renderPreview({ id: 'p-ext', type: 'Extension', title: 'Blackbox', extension: { installName: 'video-ext', typeId: 'player' } }, 'Blackbox');
    expect(screen.getByText('Blackbox: an extension panel is shown only in the dashboard.')).toBeInTheDocument();
    expect(mockPanel).not.toHaveBeenCalled();

    await act(async () => {
        await i18n.changeLanguage('ko');
    });
    expect(screen.getByText('Blackbox: 확장 패널은 대시보드에서만 볼 수 있습니다.')).toBeInTheDocument();
});

it('localizes panel load errors (including removed legacy Video panels) instead of rendering [object Object]', async () => {
    renderPreview({ id: 'p-vid', type: 'Video', title: 'Camera 1' }, 'Camera 1');
    expect(screen.getByText(/Unknown chart type: 'Video'/)).toBeInTheDocument();
    expect(screen.queryByText(/\[object Object\]/)).not.toBeInTheDocument();
    expect(mockPanel).not.toHaveBeenCalled();

    await act(async () => {
        await i18n.changeLanguage('ko');
    });
    expect(screen.getByText(/알 수 없는 차트 유형: 'Video'/)).toBeInTheDocument();
});

it('passes preview option adjustment and chart callback to Panel for built-in charts', () => {
    renderPreview({ id: 'p-line', type: 'Line', title: 'CPU', theme: 'dark', blockList: [] }, 'CPU');
    expect(screen.getByTestId('mock-panel')).toBeInTheDocument();
    expect(mockPanel).toHaveBeenCalledWith(
        expect.objectContaining({
            pIsView: true,
            pIsHeader: false,
            pAdjustOption: expect.any(Function),
            pOnChart: expect.any(Function),
        }),
    );
});

it('exposes data-chart-theme on PanelShell for My Workspace dark-well styling', () => {
    render(
        <PanelShell
            contribution={{ Body: () => null, chrome: ({ panel }) => ({ theme: panel.theme }) }}
            env={{ surface: 'standalone' } as any}
            header={() => null}
            bodyProps={{ pPanelInfo: { id: 'p1', type: 'Line', theme: 'dark' } }}
        />,
    );
    expect(screen.getByTestId('wrap')).toHaveAttribute('data-chart-theme', 'dark');
});

const line = (id: string, block: object = {}) => ({
    id, title: id, type: 'Line', x: 0, y: 0, w: 7, h: 7,
    blockList: [{
        id, type: 'tag', table: 'SYS.T', name: 'NAME', tag: id, time: 'TIME', timeType: 6, value: 'VALUE',
        tableInfo: [['NAME', 5], ['TIME', 6], ['VALUE', 20]], aggregator: 'value', diff: 'none', filter: [], values: [], ...block,
    }],
});
const extension = { type: 'Extension', id: 'ext', title: 'Player', extension: { installName: 'video-ext', typeId: 'player' } };
const last = { start: 'last-1h', end: 'last', refresh: '5s' };
const boardOf = (panels: object[], variables: unknown = [], timeRange = last) => ({ panels, variables, timeRange });
const ok = (rows: unknown[][]) => ({ success: true, data: { rows } });
const timeRows = ok([[BOARD.range.min * 1e6, BOARD.range.max * 1e6]]);
const extent = jest.fn<Promise<any>, [string]>();
const rollups = jest.fn<Promise<any>, []>();
const version = jest.fn(async () => ok([[1]]));

function Preview({ dashboard }: { dashboard: ReturnType<typeof boardOf> }) {
    const board = usePreviewBoard(dashboard);
    return <>{dashboard.panels.map((panel: any) => <PreviewPanel key={panel.id} panel={panel} board={board} name={panel.title} />)}</>;
}
const preview = (dashboard: ReturnType<typeof boardOf>) => render(<TabsTestRoot><Preview dashboard={dashboard} /></TabsTestRoot>);
const flush = () => act(async () => {});
const rendered = (id: string) => mockPanel.mock.calls.find(([props]) => props.pPanelInfo.id === id)?.[0];

function RollupStatus({ panel }: { panel: any }) {
    const { state, retry } = usePanelRollup(panel, []);
    return <button onClick={() => void retry?.()}>{state?.kind ?? 'missing'}</button>;
}

describe('the preview board', () => {
    beforeEach(() => {
        invalidateRequestSession();
        extent.mockReset().mockResolvedValue(timeRows);
        version.mockClear();
        rollups.mockReset().mockResolvedValue(ok([['SYS', 'FACTORY.T', 60000, 'VALUE', 1]]));
        (request as unknown as jest.Mock).mockReset().mockImplementation(async ({ url }) => {
            const sql = decodeURIComponent(url);
            if (sql.includes('V$DATABASES')) return ok([[1, 'FACTORY', 'ACTIVE', 'READ_WRITE', 1, 1]]);
            if (/count\(DATABASE_ID\)/i.test(sql)) return version();
            if (/v\$rollup/i.test(sql)) return rollups();
            return extent(sql);
        });
    });

    afterEach(() => {
        mockPanel.mockImplementation(() => <div data-testid="mock-panel" />);
        __resetCurrentDatabaseResolver();
        resetCurrentDatabase();
        localStorage.clear();
        jest.restoreAllMocks();
    });

    it('keeps visual order for the list and saved order for the first time source', async () => {
        const saved = boardOf([{ ...line('A'), y: 7 }, line('B')]);
        const { parts, dashboard } = partsOf('dsh', JSON.stringify({ type: 'dsh', dashboard: saved }));
        expect(parts.map(part => part.id)).toEqual(['B', 'A']);
        preview(dashboard);
        await flush();
        expect(extent).toHaveBeenCalledWith(expect.stringContaining("where name in ('A')"));
        expect(dashboard.panels.map((panel: any) => panel.id)).toEqual(['A', 'B']);
        expect(rendered('B').pBoardTimeMinMax).toEqual(BOARD.range);
    });

    it('uses the normalized legacy tag in the statistics query without rewriting the document', async () => {
        const saved = boardOf([line('A', { tableInfo: [], tag: "'T2'" })]);
        const original = structuredClone(saved);
        preview(saved);
        await flush();
        expect(extent).toHaveBeenCalledWith(expect.stringContaining("where name in ('T2')"));
        expect(rendered('A').pBoardInfo.dashboard.timeRange.refresh).toBe('Off');
        expect(saved).toEqual(original);
    });

    it('skips a variable tag for time lookup while expanding the same key in titles', async () => {
        preview(boardOf([{ ...line('A', { tag: 'CSV_TAG' }), title: 'CSV_TAG' }, line('B')], [{ key: 'CSV_TAG', use: { value: 'Pump' } }]));
        await flush();
        expect(extent).toHaveBeenCalledTimes(1);
        expect(extent).toHaveBeenCalledWith(expect.stringContaining("where name in ('B')"));
        expect(screen.getByRole('heading', { name: 'Pump' })).toBeInTheDocument();
    });

    it('continues to the next source when the first statistics view turns out to contain distances', async () => {
        extent.mockResolvedValueOnce({ status: 500, data: { success: false, reason: 'MACHCLI-ERR-2056, Column name (MIN_TIME) not found.' } })
            .mockResolvedValueOnce(ok([[10, 90]]));
        preview(boardOf([line('A'), line('B', { table: 'SYS.SECOND' })]));
        await flush();
        expect(extent.mock.calls.map(([sql]) => sql)).toEqual([
            expect.stringContaining('MIN_TIME'), expect.stringContaining('MIN_DISTANCE'), expect.stringContaining('V$SECOND_STAT'),
        ]);
        expect(rendered('A').pBoardTimeMinMax).toEqual(BOARD.range);
    });

    it('uses the default hour on an empty successful read', async () => {
        jest.spyOn(Date, 'now').mockReturnValue(BOARD.range.max);
        extent.mockResolvedValue(ok([[null, null]]));
        preview(boardOf([line('A')]));
        await flush();
        expect(rendered('A').pBoardTimeMinMax).toEqual(BOARD.range);
        expect(screen.queryByText(i18n.t('viewer-controls.time-base-failed.error'))).toBeNull();
    });

    it.each(['failed', 'rejected'])('shows a %s time lookup only on panels that need the board time', async mode => {
        if (mode === 'failed') extent.mockResolvedValue({ success: false, reason: 'unavailable' });
        else extent.mockRejectedValue(new Error('offline'));
        const distance = {
            ...line('Distance', { time: '{{axis}}', tableInfo: [['OD', 20, 0, 0, 0x01000000]] }),
            useCustomDistance: true, distanceRange: { start: 10, end: 80 },
        };
        const custom = { ...line('Custom'), useCustomTime: true, timeRange: { start: 10, end: 20 } };
        const variables = [{ key: '{{axis}}', use: { value: 'OD' } }, { key: '{{label}}', use: { value: 'Player' } }];
        preview(boardOf([line('Time'), distance, custom, { ...extension, title: '{{label}}' }], variables));
        await flush();
        expect(rendered('Time')).toBeUndefined();
        const time = within(screen.getByRole('region', { name: 'Time' }));
        expect(time.getByText(i18n.t('viewer-controls.time-base-failed.error'))).toBeInTheDocument();
        expect(rendered('Distance').pPanelInfo.distanceRange).toEqual(distance.distanceRange);
        expect(rendered('Custom').pPanelInfo.useCustomTime).toBe(true);
        expect(rendered('ext')).toBeUndefined();
        expect(screen.getByText('Player: an extension panel is shown only in the dashboard.')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(time.getByText(i18n.t('viewer-controls.time-base-failed.error'))).toBeInTheDocument();
    });

    it.each([{}, 'legacy'])('uses an empty variable array throughout a preview of malformed variables %p', async variables => {
        const saved = boardOf([{ ...line('A', { aggregator: 'avg' }), title: 'End {{to_ms}}' }, extension], variables);
        const original = structuredClone(saved);
        preview(saved);
        await flush();
        expect(rendered('A').pBoardInfo.dashboard.variables).toEqual([]);
        expect(screen.getByRole('heading', { name: 'End ' + BOARD.range.max })).toBeInTheDocument();
        expect(extent).toHaveBeenCalledTimes(1);
        expect(rollups).toHaveBeenCalledTimes(1);
        expect(rendered('ext')).toBeUndefined();
        expect(saved).toEqual(original);
    });

    it.each(['raw', 'extension'])('does not query the server for a wall-clock %s preview', async kind => {
        preview(boardOf([kind === 'raw' ? line('A') : extension], {}, { ...last, start: 'now-1h', end: 'now' }));
        await flush();
        if (kind === 'raw') expect(rendered('A')).toBeDefined();
        else {
            expect(screen.getByText('Player: an extension panel is shown only in the dashboard.')).toBeInTheDocument();
            expect(mockPanel).not.toHaveBeenCalled();
        }
        expect(request).not.toHaveBeenCalled();
    });

    it('shares a single rollup read and retry across eligible panels', async () => {
        mockPanel.mockImplementation(props => <RollupStatus panel={props.pPanelInfo} />);
        rollups.mockResolvedValueOnce({ status: 500, data: { success: false, reason: 'temporary outage' } });
        const panels = [line('A', { aggregator: 'avg' }), line('B', { aggregator: 'sum' })];
        preview(boardOf(panels));
        await flush();
        expect(version).toHaveBeenCalledTimes(1);
        expect(rollups).toHaveBeenCalledTimes(1);
        const retry = screen.getAllByRole('button', { name: 'failed' });
        expect(retry).toHaveLength(2);
        fireEvent.click(retry[0]);
        await flush();
        expect(rollups).toHaveBeenCalledTimes(2);
        expect(screen.getAllByRole('button', { name: 'ready' })).toHaveLength(2);
    });

    it('keeps the two sides of a version comparison independent', async () => {
        const before = boardOf([line('A', { aggregator: 'avg' })]);
        const after = boardOf([line('B', { aggregator: 'avg' })]);
        render(<TabsTestRoot><Preview dashboard={before} /><Preview dashboard={after} /></TabsTestRoot>);
        await flush();
        expect(rollups).toHaveBeenCalledTimes(2);
        expect(rendered('A').pChartVariableId).not.toBe(rendered('B').pChartVariableId);
    });

    it('ignores late time rows after switching previews', async () => {
        let finish!: (reply: typeof timeRows) => void;
        extent.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        const view = preview(boardOf([line('A')]));
        await flush();
        expect(mockPanel).not.toHaveBeenCalled();
        view.rerender(<TabsTestRoot><Preview dashboard={boardOf([line('B')])} /></TabsTestRoot>);
        await flush();
        await act(async () => finish(ok([[0, 1e6]])));
        expect(rendered('A')).toBeUndefined();
        expect(screen.getByTestId('mock-panel')).toBeInTheDocument();
        expect(rendered('B').pBoardTimeMinMax).toEqual(BOARD.range);
    });
});
