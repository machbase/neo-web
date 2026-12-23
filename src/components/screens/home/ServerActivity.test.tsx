import i18n from '@/i18n';
import { act, render, screen, waitFor } from '@testing-library/react';
import request from '@/api/core';
import { useStatzAccess } from '@/components/newBoard/widgetAccess';
import { ServerActivity, sparkRange } from './ServerActivity';

jest.mock('@/api/core', () => jest.fn());
jest.mock('@/components/newBoard/widgetAccess', () => ({ useStatzAccess: jest.fn() }));

const mockRequest = request as unknown as jest.Mock;
const mockAccess = useStatzAccess as jest.Mock;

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
        mockAccess.mockReset();
    });

    it('says the account cannot read the metrics, reads nothing, and offers no refresh', () => {
        mockAccess.mockReturnValue('no');
        render(<ServerActivity active onDetails={jest.fn()} />);
        const sState = screen.getByRole('status');
        expect(sState).toHaveAttribute('data-state', 'denied');
        expect(sState).toHaveTextContent('This account cannot see the server metrics.');
        expect(screen.queryByTestId('home-activity-refresh')).not.toBeInTheDocument();
        expect(screen.queryByTestId('home-activity-retry')).not.toBeInTheDocument();
        expect(mockRequest).not.toHaveBeenCalled();
    });

    it('says why when the metrics could not be read', async () => {
        mockAccess.mockReturnValue('yes');
        mockRequest.mockResolvedValue({ success: false, reason: 'table not found' });
        render(<ServerActivity active onDetails={jest.fn()} />);
        const sState = await screen.findByRole('alert');
        expect(sState).toHaveAttribute('data-state', 'error');
        expect(sState).toHaveTextContent('Could not read the server metrics.');
        expect(sState).toHaveTextContent('table not found');
        // the error shows Retry under it, and the title's refresh button is gone
        expect(screen.getByTestId('home-activity-retry')).toHaveTextContent('Retry');
        expect(screen.queryByTestId('home-activity-refresh')).not.toBeInTheDocument();
    });

    it('says why when the request itself fails', async () => {
        mockAccess.mockReturnValue('yes');
        mockRequest.mockRejectedValue(new Error('Network Error'));
        render(<ServerActivity active onDetails={jest.fn()} />);
        expect(await screen.findByRole('alert')).toHaveTextContent('Network Error');
    });

    it.each(['response', 'rejection'])('waits for storage before re-reading after a metrics failure (%s)', async (failure) => {
        mockAccess.mockReturnValue('yes');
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
        await act(async () => { render(<ServerActivity active onDetails={jest.fn()} />); });
        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(mockRequest).toHaveBeenCalledTimes(2);
        await act(async () => { finishStorage(); });
        expect(screen.getByRole('alert')).toHaveTextContent('table not found');
    });

    it('still shows the metrics when storage returns an error', async () => {
        mockAccess.mockReturnValue('yes');
        mockRequest.mockImplementation(async ({ url }) => (
            decodeURIComponent(url).includes('V$STORAGE_USAGE') ? { success: false } : { success: true, data: { rows: statzRows } }
        ));
        render(<ServerActivity active onDetails={jest.fn()} />);
        expect(await screen.findByTestId(`home-activity-${encodeURIComponent('ps:cpu_percent')}`)).toHaveTextContent('0.5');
        expect(screen.queryByRole('meter')).not.toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it.each([
        [{ success: false }],
        [{ status: 503, data: {} }],
        [{ success: false, reason: '   ' }],
        [{ status: 500, data: { reason: { code: 42 } } }],
    ])('translates a missing reason in %j without requesting the metrics again', async (response) => {
        mockAccess.mockReturnValue('yes');
        mockRequest.mockResolvedValue(response);
        render(<ServerActivity active onDetails={jest.fn()} />);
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

    it.each([
        [{ status: 503, data: { message: 'Unavailable' } }, 'Unavailable'],
        [{ status: 400, data: { reason: 'Unknown metric' }, reason: 'Bad request' }, 'Unknown metric'],
        [new Error('Network Error'), 'Network Error'],
        ['Request timed out', 'Request timed out'],
    ] as const)('keeps the failure message from the request layer (%#)', async (response, message) => {
        mockAccess.mockReturnValue('yes');
        mockRequest.mockResolvedValue(response);
        render(<ServerActivity active onDetails={jest.fn()} />);
        expect(await screen.findByRole('alert')).toHaveTextContent(message);
    });

    it('shows the latest readings and the storage left', async () => {
        mockAccess.mockReturnValue('yes');
        mockRequest.mockImplementation(async ({ url }) => ({
            success: true,
            data: { rows: decodeURIComponent(url).includes('V$STORAGE_USAGE') ? [[2048, 1024, 50]] : statzRows },
        }));
        render(<ServerActivity active onDetails={jest.fn()} />);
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
        mockAccess.mockReturnValue('yes');
        render(<ServerActivity active={false} onDetails={jest.fn()} />);
        expect(mockRequest).not.toHaveBeenCalled();
    });
});
