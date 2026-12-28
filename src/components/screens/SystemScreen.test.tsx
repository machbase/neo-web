import { act, fireEvent, render, screen } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import { readMetrics, readSessions } from '@/api/repository/systemStatus';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { SystemScreen } from './SystemScreen';

jest.mock('@/api/repository/systemStatus', () => ({ RECORDED: 'ps:cpu_percent', readMetrics: jest.fn(), readSessions: jest.fn() }));
jest.mock('@/features/tabs/runtime', () => ({ useActiveTabKind: jest.fn() }));
jest.mock('./home/useHomeOpen', () => ({ useHomeOpen: () => ({ example: jest.fn() }) }));
jest.mock('@/components/chart/EChart', () => ({ __esModule: true, default: () => null }));

const mockMetrics = readMetrics as jest.Mock;
const mockSessions = readSessions as jest.Mock;
const mockKind = useActiveTabKind as jest.Mock;

const NOW = Date.now();
const row = (value: number) => ({ at: NOW, sum: value, min: value, max: value, count: 1 });
const OK = {
    status: 'ok',
    window: { from: NOW, to: NOW, stepMinutes: 1 },
    buckets: { 'ps:cpu_percent': [row(12.5)], 'http:status_5xx': [row(3)] },
    recent: { 'ps:cpu_percent': [{ time: NOW, value: 12.5 }] },
    recordedAt: NOW,
    storage: { total: 2048, free: 512, used: 75 },
};
const show = async () => {
    const sView = render(<SystemScreen />, { wrapper: RecoilRoot });
    await act(async () => {});
    return sView;
};

describe('SystemScreen', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockKind.mockReturnValue('system');
        mockMetrics.mockResolvedValue(OK);
    });

    it('shows the metrics the server recorded', async () => {
        await show();
        expect(screen.getByTestId('system-chart-cpu')).toHaveTextContent('CPUHighest 12.5%12.5%');
        expect(screen.getByTestId('system-storage')).toHaveTextContent('Storage75% used · 512 GiB free');
        expect(screen.getByTestId('system-storage')).toHaveAttribute('title', '1.5 TiB used of 2 TiB');
        expect(screen.getByTestId('system-chart-errors')).toHaveTextContent(/^Server error responsesTotal in the period · Last at .+35xx04xx$/);
        expect(screen.getByTestId('system-chart-longest')).toHaveTextContent('Longest SQL');
    });

    it('says the storage could not be read, without a bar', async () => {
        mockMetrics.mockResolvedValue({ ...OK, storage: undefined });
        await show();
        expect(screen.getByTestId('system-storage').textContent).toBe('Storage–');
        expect(screen.getByTestId('system-storage')).toHaveAttribute('title', 'Could not be read');
    });

    it('reads another period, and nothing while another tab is open', async () => {
        const { unmount } = await show();
        await act(async () => void fireEvent.click(screen.getByTestId('system-period-7d')));
        expect(mockMetrics.mock.calls.at(-1)[1].stepMinutes).toBe(30);
        unmount();
        mockMetrics.mockClear();
        mockKind.mockReturnValue('home');
        await show();
        expect(mockMetrics).not.toHaveBeenCalled();
    });

    it.each([
        ['missing', 'This server does not record its metrics'],
        ['denied', 'This account cannot see the server metrics'],
    ])('says why there are no metrics: %s', async (status, aTitle) => {
        mockMetrics.mockResolvedValue({ status });
        await show();
        expect(screen.getByText(aTitle)).toBeInTheDocument();
    });

    it('shows why the read failed, and reads again on Retry', async () => {
        mockMetrics.mockRejectedValueOnce(new Error('connection refused'));
        await show();
        expect(screen.getByText('connection refused')).toBeInTheDocument();
        await act(async () => void fireEvent.click(screen.getByTestId('system-retry')));
        expect(screen.getByTestId('system-chart-cpu')).toBeInTheDocument();
    });

    it('lists the open sessions with the engine version', async () => {
        mockSessions.mockResolvedValue({
            sessions: [{ id: 7, user: 'AMY', client: 'CLI', address: '10.0.0.5', database: 'MACHBASEDB', loginAt: NOW, zone: '+0900' }],
            engine: '8.7.3.official',
        });
        await show();
        await act(async () => void fireEvent.click(screen.getByTestId('system-tab-sessions')));
        expect(screen.getByTestId('system-sessions')).toHaveTextContent('AMY');
        expect(screen.getByText('1 open session')).toBeInTheDocument();
        expect(screen.getByTestId('system-versions')).toHaveTextContent('Engine 8.7.3.official');
    });
});
