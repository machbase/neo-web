/**
 * Refresh policy regression tests for TQL panels whose sink is markdown/text/csv — i.e. whose response
 * content-type is not a visualization.
 *
 * - A manual refresh (the dashboard Refresh button, which changes chartVariableId) must re-render the
 *   sink even when the response is byte-identical to the previous one. Sink results are strings, so
 *   without a render key React bails out of the state update and the panel stays as it was.
 * - Dashboard auto-refresh ticks (boardTimeMinMax.autoRefresh) must NOT re-query these panels, while
 *   visualization TQL panels keep auto-refreshing as before.
 * - A JSON text result is indented, unless it is nested too deeply to print back — then the raw text
 *   is shown instead of the panel failing to render (#1553).
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import { cloneElement } from 'react';
import i18n from '@/i18n';
import RuntimePanel from '../RuntimePanel';
import { authenticatedPanel } from '../authenticatedPanel';
import { PanelTimer } from '../PanelShell';
import { TqlPanelBody } from '../../panelTypes/TqlPanelBody';
import { getTqlChart } from '@/api/repository/machiot';

const mockGetTqlScripts = jest.fn();
const mockMarkdownMount = jest.fn();

jest.mock('@/api/repository/machiot', () => ({
    getTqlScripts: (...args: any[]) => mockGetTqlScripts(...args),
    getTqlChart: jest.fn(),
    fetchTimeMinMax: jest.fn(),
    fetchMountTimeMinMax: jest.fn(),
}));

jest.mock('recoil', () => {
    const actual = jest.requireActual('recoil');
    return { ...actual, useRecoilValue: () => [], useRecoilState: () => [[], jest.fn()] };
});

jest.mock('@/components/worksheet/Markdown', () => {
    const { useEffect } = jest.requireActual('react');
    return {
        Markdown: ({ pContents }: any) => {
            useEffect(() => {
                mockMarkdownMount();
            }, []);
            return <div data-testid="mrk">{String(pContents)}</div>;
        },
    };
});

jest.mock('@/components/tql/ShowVisualization', () => ({
    ShowVisualization: ({ pOnAssetsSettled, pData }: { pOnAssetsSettled?: () => void; pData?: unknown }) => {
        const { useEffect } = jest.requireActual('react');
        useEffect(() => { pOnAssetsSettled?.(); }, [pOnAssetsSettled]);
        return pData ? <div data-testid="visual" /> : null;
    },
}));

jest.mock('@/design-system/components', () => ({
    CommonTable: () => <div data-testid="table" />,
    Toast: { error: jest.fn(), info: jest.fn(), success: jest.fn() },
}));

const MARKDOWN_RES = { status: 200, headers: { 'content-type': 'text/markdown' }, data: '## same content every time' };
const VISUAL_RES = {
    status: 200,
    headers: { 'x-chart-type': 'echarts' },
    data: { chartID: 'chart-1', jsCodeAssets: [], theme: 'dark' },
};

const PANEL = {
    id: 'panel-1',
    type: 'Tql chart',
    theme: 'dark',
    w: 6,
    h: 6,
    useCustomTime: false,
    timeRange: { start: '', end: '', refresh: 'Off' },
    tqlInfo: { path: 'sink.tql', params: [] },
    blockList: [],
    chartOptions: {},
};

const BOARD_INFO = { id: 'board-1', dashboard: { variables: [] } };

const chart = (aChartVariableId: string, aBoardTimeMinMax: any) => (
    <RuntimePanel
        {...authenticatedPanel('main')}
        EditorHeader={() => null}
        pIsActiveTab
        pLoopMode={false}
        pChartVariableId={aChartVariableId}
        pPanelInfo={PANEL}
        pType={undefined}
        pInsetDraging={false}
        pDragStat={false}
        pModifyState={{ id: '', state: false }}
        pSetModifyState={jest.fn()}
        pParentWidth={1200}
        pIsHeader
        pBoardTimeMinMax={aBoardTimeMinMax}
        pBoardInfo={BOARD_INFO}
        pOnResolveTheme={jest.fn()}
    />
);

describe('TQL sink panel refresh policy', () => {
    beforeEach(() => {
        mockGetTqlScripts.mockReset();
        mockMarkdownMount.mockReset();
    });

    it('re-renders the markdown sink on a manual refresh even when the response is unchanged', async () => {
        mockGetTqlScripts.mockResolvedValue(MARKDOWN_RES);

        const { rerender } = render(chart('id-1', { min: 1000, max: 2000 }));
        await waitFor(() => expect(screen.getByTestId('mrk')).toBeInTheDocument());
        const sMountsBefore = mockMarkdownMount.mock.calls.length;
        const sFetchesBefore = mockGetTqlScripts.mock.calls.length;

        // Refresh button: new chartVariableId + refresh flag (never autoRefresh)
        rerender(chart('id-2', { min: 1000, max: 2000, refresh: true }));

        await waitFor(() => expect(mockGetTqlScripts.mock.calls.length).toBeGreaterThan(sFetchesBefore));
        await waitFor(() => expect(mockMarkdownMount.mock.calls.length).toBeGreaterThan(sMountsBefore));
    });

    it('does not re-query a markdown sink panel on an auto refresh tick', async () => {
        mockGetTqlScripts.mockResolvedValue(MARKDOWN_RES);

        const { rerender } = render(chart('id-1', { min: 1000, max: 2000 }));
        await waitFor(() => expect(screen.getByTestId('mrk')).toBeInTheDocument());
        const sFetchesBefore = mockGetTqlScripts.mock.calls.length;

        // Auto refresh tick: same chartVariableId, a new time object carrying only the autoRefresh flag
        rerender(chart('id-1', { min: 1000, max: 2000, autoRefresh: true }));

        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(mockGetTqlScripts.mock.calls.length).toBe(sFetchesBefore);
    });

    it('keeps re-querying a visualization TQL panel on an auto refresh tick', async () => {
        mockGetTqlScripts.mockResolvedValue(VISUAL_RES);

        const { rerender } = render(chart('id-1', { min: 1000, max: 2000 }));
        await waitFor(() => expect(screen.getByTestId('visual')).toBeInTheDocument());
        const sFetchesBefore = mockGetTqlScripts.mock.calls.length;

        rerender(chart('id-1', { min: 1000, max: 2000, autoRefresh: true }));

        await waitFor(() => expect(mockGetTqlScripts.mock.calls.length).toBeGreaterThan(sFetchesBefore));
    });
});

describe('TQL text sink panel with a JSON result', () => {
    const textResponse = (aBody: string) => ({ status: 200, headers: { 'content-type': 'text/plain' }, data: aBody });
    const sinkText = () => document.querySelector('pre')?.textContent;

    beforeEach(() => mockGetTqlScripts.mockReset());

    it('indents a JSON result', async () => {
        mockGetTqlScripts.mockResolvedValue(textResponse('{"a":[1]}'));
        render(chart('id-1', { min: 1000, max: 2000 }));
        await waitFor(() => expect(sinkText()).toBe(JSON.stringify({ a: [1] }, null, 4)));
    });

    it('shows a JSON result nested too deeply to indent as the raw text', async () => {
        const sDeep = '['.repeat(8000) + ']'.repeat(8000);
        mockGetTqlScripts.mockResolvedValue(textResponse(sDeep));
        render(chart('id-1', { min: 1000, max: 2000 }));
        await waitFor(() => expect(sinkText()).toBe(sDeep));
    });
});

it('translates the empty query prompt and switches language without changing the panel', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const panel = { ...PANEL, type: 'Line', blockList: [] };
        render(cloneElement(chart('id-empty', { min: 1000, max: 2000 }), { pPanelInfo: panel }));
        expect(await screen.findByTestId('chart-message')).toHaveTextContent('쿼리를 설정하세요.');
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByTestId('chart-message')).toHaveTextContent('Please set up a Query.');
        expect(panel.blockList).toEqual([]);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('preserves an identical message when it comes from the server', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        mockGetTqlScripts.mockResolvedValue({ status: 400, headers: {}, data: { reason: 'Please set up a Query.' } });
        render(chart('id-error', { min: 1000, max: 2000 }));
        expect(await screen.findByTestId('chart-error')).toHaveTextContent('Please set up a Query.');
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it.each([false, true])('translates empty-reason chart load fallback while preserving identical server reason (server=%s)', async (server) => {
    const parser = jest.spyOn(await import('@/utils/DashboardQueryParser'), 'parseDashboardSeries').mockReturnValue({ slots: [], injection: '' });
    const options = jest.spyOn(await import('@/utils/DashboardChartOptionParser'), 'DashboardChartOptionParser').mockReturnValue({});
    const code = jest.spyOn(await import('@/utils/DashboardChartCodeParser'), 'DashboardChartCodeParser').mockReturnValue('');
    (getTqlChart as jest.Mock).mockClear().mockResolvedValue({
        status: 500,
        statusText: '',
        headers: {},
        data: { success: false, reason: server ? 'Failed to load the chart.' : '' },
    });
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(cloneElement(chart('id-empty-reason', { min: 1000, max: 2000 }), {
            pPanelInfo: { ...PANEL, type: 'Line', blockList: [{}] },
        }));
        expect(await screen.findByTestId('chart-error')).toHaveTextContent(
            server ? 'Failed to load the chart.' : '차트를 불러오지 못했습니다.'
        );
    } finally {
        parser.mockRestore();
        options.mockRestore();
        code.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('changes the chart option error prefix in place, preserving the parser reason', async () => {
    const parser = jest.spyOn(await import('@/utils/DashboardQueryParser'), 'parseDashboardSeries').mockReturnValue({ slots: [], injection: '' });
    const options = jest.spyOn(await import('@/utils/DashboardChartOptionParser'), 'DashboardChartOptionParser').mockImplementation(() => {
        throw new Error('SQL {{name}}');
    });
    try {
        render(cloneElement(chart('test', { min: 1000, max: 2000 }), { pPanelInfo: { ...PANEL, type: 'Line', blockList: [{}] } }));
        const notice = await screen.findByTestId('chart-error');
        expect(notice).toHaveTextContent('Cannot apply the chart options: SQL {{name}}');
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(notice).toHaveTextContent('차트 옵션을 적용할 수 없습니다: SQL {{name}}');
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(notice).toHaveTextContent('Cannot apply the chart options: SQL {{name}}');
    } finally {
        parser.mockRestore();
        options.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('clears a previous TQL error and shows the query-required prompt when switching to an empty blockList', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        mockGetTqlScripts.mockResolvedValue({ status: 400, headers: {}, data: { reason: 'Server error' } });
        const view = render(chart('id-recover', { min: 1000, max: 2000 }));
        expect(await screen.findByTestId('chart-error')).toHaveTextContent('Server error');
        view.rerender(cloneElement(chart('id-recover', { min: 1000, max: 2000 }), {
            pPanelInfo: { ...PANEL, type: 'Line', blockList: [] },
            pModifyState: 'next',
        }));
        expect(await screen.findByTestId('chart-message')).toHaveTextContent('쿼리를 설정하세요.');
        expect(screen.queryByTestId('chart-error')).not.toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('keeps dashboard chart TQL strictly English-invariant across language changes and refreshes', async () => {
    const parser = jest.spyOn(await import('@/utils/DashboardQueryParser'), 'parseDashboardSeries').mockReturnValue({ slots: [], injection: '' });
    const options = jest.spyOn(await import('@/utils/DashboardChartOptionParser'), 'DashboardChartOptionParser').mockReturnValue({});
    const request = (getTqlChart as jest.Mock).mockClear().mockResolvedValue({ ...VISUAL_RES, data: { ...VISUAL_RES.data, jsCodeAssets: ['/chart-1.js'] } });
    const panel = { ...PANEL, type: 'Line', blockList: [{}] };
    const range = { min: 1000, max: 2000 };
    const renderPanel = (id: string) => cloneElement(chart(id, range), { pPanelInfo: panel });
    try {
        const view = render(renderPanel('same'));
        await screen.findByTestId('visual');
        expect(request.mock.calls[0][0]).toContain('No data available');
        expect(request.mock.calls[0][0]).not.toMatch(/globalThis|__neo/);
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(request).toHaveBeenCalledTimes(1);
        view.rerender(cloneElement(chart('same', { min: 1000, max: 2000 }), { pPanelInfo: panel, pModifyState: 'next' }));
        await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
        // Each request must have a fresh asset ID. Only its sequence may change.
        const before: string = request.mock.calls[0][0];
        const after: string = request.mock.calls[1][0];
        const id = /chartID\('(dashboard-[a-f0-9-]+-)(\d+)'\)/;
        const [, prefix, first] = before.match(id)!;
        const [, , second] = after.match(id)!;
        expect(second).not.toBe(first);
        const expected = before.replaceAll(prefix + first, prefix + second)
            .replaceAll(`dataset.chartRequest !== '${first}'`, `dataset.chartRequest !== '${second}'`)
            .replaceAll(`dataset.chartRequest === "${first}"`, `dataset.chartRequest === "${second}"`)
            .replaceAll(`dataset.chartSeriesPending = "${first}"`, `dataset.chartSeriesPending = "${second}"`)
            .replaceAll(`dataset.chartSeriesPending === "${first}"`, `dataset.chartSeriesPending === "${second}"`);
        expect(after).toBe(expected);
        expect(options).toHaveBeenLastCalledWith(panel, [], expect.any(Object), expect.objectContaining({ surface: 'main', barMaxWidth: 50 }));
    } finally {
        parser.mockRestore();
        options.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test.each([
    [1789992001163, 1789992001839],
    [3123, 6456],
    [3123.125, 3456.5],
])('an ungrouped TQL chart keeps the resolved board window %s to %s', async (min, max) => {
    const tqlInfo = { path: 'exact.tql', params: [
        { name: '$from_ms', value: 'start' }, { name: '$to_ms', value: 'end' },
        { name: '$from_s', value: 'sec' },
    ] };
    mockGetTqlScripts.mockReset().mockResolvedValue(MARKDOWN_RES);
    render(cloneElement(chart('view', { min, max }), { pPanelInfo: { ...PANEL, tqlInfo } }));
    await screen.findByTestId('mrk');
    expect(mockGetTqlScripts.mock.calls[0][0]).toBe(`exact.tql?start=${min}&end=${max}&sec=${Math.floor(min / 1000)}`);
});

test.each([MARKDOWN_RES, { status: 200, headers: { 'content-type': 'text/csv' }, data: 'NAME,VALUE\nA,1' },
    { status: 200, headers: { 'content-type': 'application/json' }, data: { success: true } },
    { status: 500, headers: {}, data: { reason: 'error' } }])('TQL resets the previous theme for non-visual response %#', async last => {
    const resolve = jest.fn();
    const scene = (id: number) => (
        <PanelTimer>
            <TqlPanelBody {...chart('theme-' + id, { min: 1000, max: 2000 }).props} pOnResolveTheme={resolve} />
        </PanelTimer>
    );
    const visual = (theme?: string) => ({ ...VISUAL_RES, data: { ...VISUAL_RES.data, theme } });
    mockGetTqlScripts.mockReset().mockResolvedValueOnce(visual('dark')).mockResolvedValueOnce(visual())
        .mockResolvedValueOnce(visual('vintage')).mockResolvedValueOnce(visual('dark')).mockResolvedValueOnce(last);
    const view = render(scene(1));
    await act(async () => {});
    for (let i = 2; i <= 5; i++) {
        view.rerender(scene(i));
        await act(async () => {});
    }
    expect(resolve.mock.calls.map(([value]) => value)).toEqual(['dark', 'white', 'vintage', 'dark', undefined]);
});
