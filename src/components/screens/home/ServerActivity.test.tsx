import { render, screen, waitFor } from '@testing-library/react';
import { fetchQuery } from '@/api/repository/database';
import { useStatzAccess } from '@/components/newBoard/widgetAccess';
import { ServerActivity } from './ServerActivity';

jest.mock('@/api/repository/database', () => ({ fetchQuery: jest.fn() }));
jest.mock('@/components/newBoard/widgetAccess', () => ({ useStatzAccess: jest.fn() }));

const mockFetch = fetchQuery as jest.Mock;
const mockAccess = useStatzAccess as jest.Mock;

const NOW = Date.now();
const statzRows = [
    ['ps:cpu_percent', (NOW - 60_000) * 1e6, 0.4],
    ['ps:cpu_percent', NOW * 1e6, 0.5],
    ['sys:append:data:failure', NOW * 1e6, 3],
];

const answer = (aStatz: unknown, aDisk: unknown) =>
    mockFetch.mockImplementation((aSql: string) => Promise.resolve(aSql.includes('V$STORAGE_USAGE') ? aDisk : aStatz));

describe('home server activity', () => {
    beforeEach(() => {
        mockFetch.mockReset();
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
        expect(mockFetch).not.toHaveBeenCalled();
    });

    it('says why when the metrics could not be read', async () => {
        mockAccess.mockReturnValue('yes');
        answer({ svrState: false, svrReason: 'table not found' }, { svrState: false });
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
        mockFetch.mockRejectedValue(new Error('Network Error'));
        render(<ServerActivity active onDetails={jest.fn()} />);
        expect(await screen.findByRole('alert')).toHaveTextContent('Network Error');
    });

    it('shows the latest readings and the storage left', async () => {
        mockAccess.mockReturnValue('yes');
        answer({ svrState: true, svrData: { rows: statzRows } }, { svrState: true, svrData: { rows: [[2048, 1024, 50]] } });
        render(<ServerActivity active onDetails={jest.fn()} />);
        await waitFor(() => expect(screen.getByTestId(`home-activity-${encodeURIComponent('ps:cpu_percent')}`)).toHaveTextContent('0.5'));
        expect(screen.getByTestId(`home-activity-${encodeURIComponent('sys:append:data:failure')}`)).toHaveTextContent('3');
        expect(screen.getByText('1.0 GiB free')).toBeInTheDocument();
        expect(screen.getByRole('meter', { name: 'Storage used' })).toHaveAttribute('aria-valuenow', '50');
        expect(screen.getByTestId('home-activity-refresh')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('reads nothing while the home tab is not shown', () => {
        mockAccess.mockReturnValue('yes');
        render(<ServerActivity active={false} onDetails={jest.fn()} />);
        expect(mockFetch).not.toHaveBeenCalled();
    });
});
