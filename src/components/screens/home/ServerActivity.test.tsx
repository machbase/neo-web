import i18n from '@/i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import request from '@/api/core';
import { ServerActivity, sparkRange } from './ServerActivity';

jest.mock('@/api/core', () => jest.fn());

const mockRequest = request as unknown as jest.Mock;
const props = { access: 'yes', onAskAccess: jest.fn(), onDetails: jest.fn() } as const;

const NOW = Date.now();
const statzRows = [
    ['sys:append:data:success', NOW * 1e6, 3_548_120],
    ['ps:cpu_percent', (NOW - 60_000) * 1e6, 0.4],
    ['ps:cpu_percent', NOW * 1e6, 0.5],
    ['sys:append:data:failure', NOW * 1e6, 3],
];

describe('home server activity', () => {
    beforeEach(() => {
        mockRequest.mockReset();
    });

    it('says the account cannot read the metrics, reads nothing, and offers no refresh', () => {
        render(<ServerActivity {...props} active access="no" />);
        const sState = screen.getByRole('status');
        expect(sState).toHaveAttribute('data-state', 'denied');
        expect(sState).toHaveTextContent('This account cannot see the server metrics.');
        expect(screen.queryByTestId('home-activity-refresh')).not.toBeInTheDocument();
        expect(screen.queryByTestId('home-activity-retry')).not.toBeInTheDocument();
        expect(mockRequest).not.toHaveBeenCalled();
    });

    it('says why when the metrics could not be read', async () => {
        mockRequest.mockResolvedValue({ success: false, reason: 'table not found' });
        render(<ServerActivity {...props} active />);
        const sState = await screen.findByRole('alert');
        expect(sState).toHaveAttribute('data-state', 'error');
        expect(sState).toHaveTextContent('Could not read the server metrics.');
        expect(sState).toHaveTextContent('table not found');
        // the error shows Retry under it, and the title's refresh button is gone
        expect(screen.getByTestId('home-activity-retry')).toHaveTextContent('Retry');
        expect(screen.queryByTestId('home-activity-refresh')).not.toBeInTheDocument();
    });

    it('asks again whether the account can read them when the server did not say', () => {
        render(<ServerActivity {...props} active access="unanswered" />);
        expect(screen.getByRole('alert')).toHaveTextContent('Could not read the server metrics. The server did not answer.');
        expect(mockRequest).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('home-activity-retry'));
        expect(props.onAskAccess).toHaveBeenCalledTimes(1);
    });

    it.each(['response', 'rejection'])('waits for storage before re-reading after a metrics failure (%s)', async (failure) => {
        let finishStorage!: () => void;
        const storage = new Promise<void>(resolve => { finishStorage = resolve; });
        mockRequest.mockImplementation(async ({ url }) => {
            if (decodeURIComponent(url).includes('V$STORAGE_USAGE')) {
                await storage;
                return { success: true, data: { rows: [] } };
            }
            if (failure === 'rejection') throw new Error('table not found');
            return { success: false, reason: 'table not found' };
        });
        await act(async () => { render(<ServerActivity {...props} active />); });
        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(mockRequest).toHaveBeenCalledTimes(2);
        await act(async () => { finishStorage(); });
        expect(screen.getByRole('alert')).toHaveTextContent(failure === 'rejection' ? 'The server did not answer.' : 'table not found');
    });

    it('still shows the metrics when storage returns an error', async () => {
        mockRequest.mockImplementation(async ({ url }) => (
            decodeURIComponent(url).includes('V$STORAGE_USAGE') ? { success: false } : { success: true, data: { rows: statzRows } }
        ));
        render(<ServerActivity {...props} active />);
        expect(await screen.findByTestId(`home-activity-${encodeURIComponent('ps:cpu_percent')}`)).toHaveTextContent('0.5');
        expect(screen.queryByRole('meter')).not.toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it.each([[{ success: false }], [{ success: false, reason: '   ' }]])('translates a missing reason in %j without requesting the metrics again', async (response) => {
        mockRequest.mockResolvedValue(response);
        render(<ServerActivity {...props} active />);
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('The server did not return its metrics.');
        try {
            await act(async () => { await i18n.changeLanguage('ko'); });
            expect(alert).toHaveTextContent('서버가 지표를 보내지 않았습니다.');
            expect(mockRequest).toHaveBeenCalledTimes(2);
        } finally {
            await act(async () => { await i18n.changeLanguage('en'); });
        }
    });

    it('tells the server\'s own reason, and in the words of the screen that it did not answer', async () => {
        mockRequest.mockResolvedValue({ status: 500, data: { success: false, reason: 'Unknown metric' } });
        const { unmount } = render(<ServerActivity {...props} active />);
        expect(await screen.findByRole('alert')).toHaveTextContent('Unknown metric');
        unmount();
        for (const answer of [new Error('Network Error'), { status: 502, data: '<html>Bad gateway</html>' }, { status: 503, data: {} }]) {
            mockRequest.mockResolvedValue(answer);
            const view = render(<ServerActivity {...props} active />);
            expect((await screen.findByRole('alert')).textContent).toBe('Could not read the server metrics. The server did not answer.');
            view.unmount();
        }
    });

    it('shows the latest readings and the storage left', async () => {
        mockRequest.mockImplementation(async ({ url }) => ({
            success: true,
            data: { rows: decodeURIComponent(url).includes('V$STORAGE_USAGE') ? [[2048, 1024, 50]] : statzRows },
        }));
        render(<ServerActivity {...props} active />);
        await waitFor(() => expect(screen.getByTestId(`home-activity-${encodeURIComponent('ps:cpu_percent')}`)).toHaveTextContent('0.5'));
        expect(screen.getByTestId(`home-activity-${encodeURIComponent('sys:append:data:failure')}`)).toHaveTextContent('3');
        expect(screen.getByTestId(`home-activity-${encodeURIComponent('sys:append:data:success')}`)).toHaveTextContent('3.55M');
        expect(screen.getByText('50% used · 1 GiB free')).toBeInTheDocument();
        expect(screen.getByRole('meter', { name: 'Storage used' })).toHaveAttribute('aria-valuenow', '50');
        expect(screen.getByTestId('home-activity-refresh')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('draws a percentage against all of it, and a small change of another reading as a small one', () => {
        expect(sparkRange([40, 45], true)).toEqual([0, 100]);
        expect(sparkRange([99, 101], false)).toEqual([80, 120]);
        expect(sparkRange([0, 0, 300], false)).toEqual([0, 300]);
        expect(sparkRange([0, 0], false)).toEqual([0, 0]);
    });

    it('reads nothing while the home tab is not shown', () => {
        render(<ServerActivity {...props} active={false} />);
        expect(mockRequest).not.toHaveBeenCalled();
    });
});
