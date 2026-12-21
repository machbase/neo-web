import { act, render, screen, waitFor } from '@testing-library/react';
import i18n from '@/i18n';
import { getTqlChart } from '@/api/repository/machiot';
import { EventSyncChart } from './EventSyncChart';

jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));
jest.mock('@/plugin/echartsRuntime', () => ({ getEcharts: () => ({ getInstanceByDom: () => ({ setOption: jest.fn() }) }) }));
jest.mock('@/utils/TQL/TqlResParser', () => ({ E_TQL_SCR: { DSH: 'dsh' }, TqlResType: { VISUAL: 'visual' }, DetermineTqlResultType: (_kind: unknown, result: any) => ({ parsedType: 'visual', parsedData: result.data }) }));
jest.mock('@/components/tql/ShowVisualization', () => ({
    ShowVisualization: ({ pData }: any) => <div id={pData.chartId}>chart</div>,
}));

const props = {
    cameraId: 'CAM_SQL', eventTimestamp: new Date('2026-01-01T00:00:00Z'), currentTime: null,
    isPlaying: false, onSeek: jest.fn(), cameraDetail: { table: 'SENSOR' } as any,
    event: { usedCountsSnapshot: { person: 2 } } as any,
    rangeStart: new Date('2025-12-31T23:59:00Z'), rangeEnd: new Date('2026-01-01T00:01:00Z'), baseUrl: '/camera',
};

beforeEach(() => {
    jest.clearAllMocks();
    (getTqlChart as jest.Mock).mockImplementation(async (query: string) => ({ status: 200, data: { chartId: /chartID\('([^']+)'\)/.exec(query)![1] } }));
});

test('updates a client load error without retrying or changing the input', async () => {
    (getTqlChart as jest.Mock).mockRejectedValue(new Error('network'));
    render(<EventSyncChart {...props} />);
    try {
        await screen.findByText('Failed to load detection data');
        await act(async () => { await i18n.changeLanguage('ko'); });
        await waitFor(() => expect(screen.getByText('감지 데이터를 불러오지 못했습니다')).toBeInTheDocument());
        expect(getTqlChart).toHaveBeenCalledTimes(1);
        expect(props.event.usedCountsSnapshot).toEqual({ person: 2 });
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('sends identical English TQL across language changes without rerunning queries', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    try {
        const enView = render(<EventSyncChart {...props} />);
        expect(await screen.findByText('chart')).toBeInTheDocument();
        const enQuery = (getTqlChart as jest.Mock).mock.calls[0][0];
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(getTqlChart).toHaveBeenCalledTimes(1);
        enView.unmount();

        const koView = render(<EventSyncChart {...props} />);
        expect(await screen.findByText('chart')).toBeInTheDocument();
        const koQuery = (getTqlChart as jest.Mock).mock.calls[1][0];
        koView.unmount();

        expect(koQuery).toBe(enQuery);
        expect(koQuery).toContain('SENSOR_LOG');
        expect(koQuery).toContain('CAM_SQL');
        expect(koQuery).toContain('"Detection Count"');
        expect(koQuery).toContain('"Event"');
    } finally {
        now.mockRestore();
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
