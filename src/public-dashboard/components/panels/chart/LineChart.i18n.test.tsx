import { act, render, screen, waitFor } from '@testing-library/react';
import i18n from '@/i18n';
import { DashboardQueryParser } from '@/public-dashboard/utils/DashboardQueryParser';
import { DashboardChartOptionParser } from '@/public-dashboard/utils/DashboardChartOptionParser';
import LineChart from './LineChart';
import { getTqlChart, getTqlScripts } from '@/public-dashboard/api/repository/machiot';

jest.mock('@/public-dashboard/utils/DashboardQueryParser', () => ({ ...jest.requireActual('@/public-dashboard/utils/DashboardQueryParser'), DashboardQueryParser: jest.fn() }));
jest.mock('@/public-dashboard/utils/DashboardChartOptionParser', () => ({ DashboardChartOptionParser: jest.fn() }));
jest.mock('@/public-dashboard/api/repository/machiot', () => ({ getTqlScripts: jest.fn(), getTqlChart: jest.fn(), fetchBlockTimeMinMax: jest.fn() }));
jest.mock('recoil', () => { const actual = jest.requireActual('recoil'); return { ...actual, useRecoilValue: () => [] }; });
jest.mock('@/public-dashboard/components/worksheet/Markdown', () => ({ Markdown: () => null }));
jest.mock('@/public-dashboard/components/tql/ShowVisualization', () => ({ ShowVisualization: () => <span data-testid="map" /> }));

const props = { pIsActiveTab: false, pLoopMode: false, pChartVariableId: 'id', pPanelInfo: { id: 'p', type: 'Tql chart', w: 6, h: 6, blockList: [], timeRange: { refresh: 'Off' }, tqlInfo: { path: 'x.tql', params: [] }, chartOptions: {} }, pParentWidth: 1000, pIsHeader: true, pBoardTimeMinMax: { min: 1000, max: 2000 }, pBoardInfo: { dashboard: { variables: [] } } };

it('translates the empty prompt and switches languages without changing the panel', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const before = JSON.stringify(props.pPanelInfo);
        render(<LineChart {...props} />);
        expect(screen.getByText('쿼리를 설정하세요.')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getByText('Please set up a Query.')).toBeInTheDocument();
        expect(JSON.stringify(props.pPanelInfo)).toBe(before);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('keeps the same wording unchanged when it comes from the server', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        (getTqlScripts as jest.Mock).mockResolvedValue({ status: 400, headers: {}, data: { reason: 'Please set up a Query.' } });
        render(<LineChart {...props} pIsActiveTab />);
        await waitFor(() => expect(getTqlScripts).toHaveBeenCalled());
        expect(await screen.findByText('Please set up a Query.')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it.each([
    ['query', 'Cannot build the panel query', '패널 쿼리를 만들 수 없습니다'],
    ['options', 'Cannot apply the chart options', '차트 옵션을 적용할 수 없습니다'],
])('translates the %s failure in place and retains the exact reason', async (stage, en, ko) => {
    const reason = 'SQL {{name}} / No data available';
    const fail = () => { throw new Error(reason); };
    (DashboardQueryParser as jest.Mock).mockImplementation(stage === 'query' ? fail : () => [[], [], '']);
    (DashboardChartOptionParser as jest.Mock).mockImplementation(fail);
    render(<LineChart {...props} pIsActiveTab pPanelInfo={{ ...props.pPanelInfo, type: 'Line' }} />);
    try {
        const notice = await screen.findByText(en + ': ' + reason);
        const runs = (DashboardQueryParser as jest.Mock).mock.calls.length;
        for (const language of ['ko', 'en']) {
            await act(async () => { await i18n.changeLanguage(language); });
            expect(notice).toHaveTextContent((language === 'ko' ? ko : en) + ': ' + reason);
        }
        expect(DashboardQueryParser).toHaveBeenCalledTimes(runs);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it.each(['request', 'network'])('translates only the local public TQL %s prefix and preserves the raw diagnostic', async (kind) => {
    const originalFetch = global.fetch;
    const { getTqlScripts: request } = jest.requireActual('@/public-dashboard/api/repository/machiot');
    const raw = 'No data available {{tag}}';
    const http = kind === 'request';
    const headers = new Map([['content-type', 'text/plain']]);
    global.fetch = http
        ? jest.fn().mockResolvedValue({ ok: false, status: 403, headers, text: async () => raw })
        : jest.fn().mockRejectedValue(new TypeError(raw));
    try {
        const response = await request('x.tql');
        const reason = (http ? 'Request failed: ' : 'Network error: TypeError: ') + raw;
        expect(response).toMatchObject({ status: http ? 403 : 500, success: false, data: reason });
        (getTqlScripts as jest.Mock).mockResolvedValue(response);
        render(<LineChart {...props} pIsActiveTab />);
        const notice = await screen.findByText(reason);
        for (const language of ['ko', 'en']) {
            await act(async () => { await i18n.changeLanguage(language); });
            const korean = (http ? '요청 실패: ' : '네트워크 오류: TypeError: ') + raw;
            expect(notice.textContent).toBe(language === 'ko' ? korean : reason);
        }
        expect(global.fetch).toHaveBeenCalledTimes(1);
    } finally {
        global.fetch = originalFetch;
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

it('keeps public dashboard map and chart TQL strictly English-invariant across language changes', async () => {
    (DashboardQueryParser as jest.Mock).mockReturnValue([[], [], '']);
    (DashboardChartOptionParser as jest.Mock).mockReturnValue({});
    const request = (getTqlChart as jest.Mock).mockClear().mockResolvedValue({ status: 200, headers: {}, data: { geomapID: 'map' } });
    const panel = { ...props.pPanelInfo, type: 'Geomap', chartOptions: { marker: [] } };
    const view = render(<LineChart {...props} pIsActiveTab pPanelInfo={panel} />);
    await screen.findByTestId('map');
    expect(request.mock.calls[0][0]).toContain('No data available');
    expect(request.mock.calls[0][0]).not.toMatch(/data-neo-empty|__neo/);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(request).toHaveBeenCalledTimes(1);
        view.rerender(<LineChart {...props} pIsActiveTab pPanelInfo={panel} pBoardTimeMinMax={{ ...props.pBoardTimeMinMax, refresh: true }} />);
        await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
        // Each request must have a fresh asset ID. Only its sequence may change.
        const before: string = request.mock.calls[0][0];
        const after: string = request.mock.calls[1][0];
        const id = /geomapID\('(dashboard_[a-f0-9_]+_)(\d+)'\)/;
        const [, prefix, first] = before.match(id)!;
        const [, , second] = after.match(id)!;
        expect(second).not.toBe(first);
        const expected = before.replaceAll(prefix + first, prefix + second);
        expect(after).toBe(expected);
        expect(DashboardChartOptionParser).toHaveBeenLastCalledWith(panel, [], expect.any(Object));
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

it('translates an offline chart without issuing a second request or translating identical server text', async () => {
    const originalFetch = global.fetch;
    const { getTqlChart: request } = jest.requireActual('@/public-dashboard/api/repository/machiot');
    const detail = 'TypeError: offline {{tag}}';
    const english = 'Network error: ' + detail;
    global.fetch = jest.fn().mockRejectedValueOnce(new TypeError('offline {{tag}}'))
        .mockResolvedValueOnce({ ok: false, status: 503, headers: new Map(), text: async () => JSON.stringify({ reason: english }) });
    (DashboardQueryParser as jest.Mock).mockReturnValue([[], [], '']);
    (DashboardChartOptionParser as jest.Mock).mockReturnValue({});
    const panel = { ...props.pPanelInfo, type: 'Line' };
    try {
        for (const local of [true, false]) {
            (getTqlChart as jest.Mock).mockResolvedValue(await request('x'));
            const view = render(<LineChart {...props} pIsActiveTab pPanelInfo={panel} />);
            const notice = await screen.findByText(english);
            await act(async () => { await i18n.changeLanguage('ko'); });
            expect(notice.textContent).toBe(local ? '네트워크 오류: ' + detail : english);
            await act(async () => { await i18n.changeLanguage('en'); });
            expect(notice.textContent).toBe(english);
            view.unmount();
        }
        expect(global.fetch).toHaveBeenCalledTimes(2);
    } finally {
        global.fetch = originalFetch;
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
