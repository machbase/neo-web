import i18n from '@/i18n';
import { act, render, screen } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import PanelShell from '@/components/dashboard/panels/PanelShell';
import { PreviewPanel, type PreviewBoard } from './DashboardCharts';

const mockPanel = jest.fn<JSX.Element, [any]>(() => <div data-testid="mock-panel" />);
jest.mock('@/components/dashboard/panels/Panel', () => ({
    __esModule: true,
    default: (props: any) => mockPanel(props),
}));

const BOARD: PreviewBoard = {
    dashboard: { title: 'Board', timeRange: { start: 'now-1h', end: 'now', refresh: 'Off' }, panels: [], variables: [] },
    range: { min: 1_700_000_000_000, max: 1_700_003_600_000 },
    chartId: 'chart-1',
};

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
