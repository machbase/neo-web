import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { clearQueryHistory, getQueryHistory, getRecordFailure, type QueryRun } from '@/api/repository/queryHistory';
import { isCurUserEqualAdmin } from '@/utils';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { HistoryScreen } from './HistoryScreen';

const mockOpen = { example: jest.fn(), tool: jest.fn() };
jest.mock('@/api/repository/queryHistory', () => ({
    getQueryHistory: jest.fn(),
    clearQueryHistory: jest.fn(),
    getRecordFailure: jest.fn(() => ''),
}));
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn() }));
jest.mock('@/utils/ClipboardCopy', () => ({ ClipboardCopy: jest.fn() }));
jest.mock('@/features/tabs/runtime', () => ({ useActiveTabKind: jest.fn() }));
jest.mock('./home/useHomeOpen', () => ({ useHomeOpen: () => mockOpen }));
jest.mock('@/components/monaco/CodeView', () => ({ CodeView: ({ text, 'data-testid': testId }: any) => <pre data-testid={testId}>{text}</pre> }));

const mockGet = getQueryHistory as jest.Mock;
const mockClear = clearQueryHistory as jest.Mock;
const mockKind = useActiveTabKind as jest.Mock;
const mockAdmin = isCurUserEqualAdmin as jest.Mock;

const at = (aDaysAgo: number) => {
    const sNow = new Date();
    return aDaysAgo ? new Date(sNow.getFullYear(), sNow.getMonth(), sNow.getDate() - aDaysAgo, 12).getTime() : sNow.getTime();
};
const run = (aFields: Partial<QueryRun>): QueryRun => ({
    id: 'r',
    sql: 'SELECT 1',
    masked: false,
    status: 'completed',
    error: '',
    plan: false,
    at: at(0),
    elapsedMs: 10,
    file: '',
    database: '',
    zone: '',
    partial: false,
    bytes: 0,
    ...aFields,
});
const RUNS = [
    run({ id: 'plan', sql: 'EXPLAIN SELECT NAME\nFROM VIBRATION', plan: true, file: 'daily.sql' }),
    run({
        id: 'cut',
        sql: 'SELECT * FROM RAW_LOG WHERE LEVEL = ?',
        masked: true,
        rows: 200,
        partial: true,
        bytes: 18400,
        zone: 'Asia/Seoul',
        connectedMs: 2,
        readyMs: 5,
        firstRowMs: 8,
    }),
    run({ id: 'bad', sql: 'SELECT * FROM VIBRATON', status: 'failed', error: 'Table VIBRATON does not exist.', at: at(1), file: 'trend.sql', connectedMs: 2 }),
    run({ id: 'stop', sql: 'SELECT COUNT(*) FROM VIBRATION', status: 'cancelled', error: 'Client request cancelled.', at: at(3) }),
];
const ok = (aRuns: QueryRun[]) => ({ status: 'ok', runs: aRuns });
const show = async (aAnswer: unknown) => {
    mockGet.mockResolvedValue(aAnswer);
    const sView = render(<HistoryScreen />);
    await waitFor(() => expect(screen.queryByText('Reading the query history…')).not.toBeInTheDocument());
    return sView;
};
const rows = () => screen.queryAllByTestId('history-row');

beforeEach(() => {
    mockAdmin.mockReturnValue(true);
    jest.clearAllMocks();
    mockKind.mockReturnValue('history');
});

describe('the runs', () => {
    it('lists them by day with the bars, the counts and what each row says', async () => {
        await show(ok(RUNS));
        // asked for from the first bar's day
        expect(mockGet).toHaveBeenCalledWith(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() - 13).getTime());
        expect(screen.getByTestId('history-day-1')).toHaveAccessibleName('Yesterday: 1 run, 1 failed');
        expect(screen.getByTestId('history-status-all')).toHaveTextContent('All4');
        expect(screen.getAllByTestId('history-day-row').map((aRow) => aRow.firstChild?.textContent)).toEqual([
            'Today2',
            'Yesterday1',
            expect.stringMatching(/^[A-Z][a-z]{2} \d+1$/),
        ]);
        const [sPlan, sCut, sBad, sStop] = rows();
        expect(sPlan).toHaveTextContent('PlanEXPLAIN SELECT NAME FROM VIBRATION');
        expect(sCut).toHaveTextContent('Untitled · 10 ms · 200 rows (partial)');
        expect(sBad).toHaveTextContent(/^Failed/);
        expect(sStop).toHaveTextContent(/^Cancel/);
        expect(sBad).toHaveTextContent('Table VIBRATON does not exist.');
        expect(sStop).not.toHaveTextContent('Client request cancelled.');
    });

    it('narrows to a day by its bar, and back by pressing it again', async () => {
        await show(ok(RUNS));
        fireEvent.click(screen.getByTestId('history-day-1'));
        expect(screen.getByTestId('history-day-1')).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('history-period')).toHaveTextContent('Yesterday');
        expect(rows()).toHaveLength(1);
        expect(screen.getByTestId('history-status-all')).toHaveTextContent('All1');
        fireEvent.click(screen.getByTestId('history-day-1'));
        expect(rows()).toHaveLength(4);
        // a day that is not in the list of periods is named there while it is picked
        fireEvent.click(screen.getByTestId('history-day-3'));
        expect(screen.getByTestId('history-period')).toHaveTextContent(/^[A-Z][a-z]{2} \d+$/);
    });

    it('filters by status and search, and clears both when nothing matches', async () => {
        await show(ok(RUNS));
        fireEvent.click(screen.getByTestId('history-status-failed'));
        expect(rows()).toHaveLength(1);
        fireEvent.change(screen.getByTestId('history-search'), { target: { value: 'raw_log' } });
        expect(rows()).toHaveLength(0);
        expect(screen.getByText('No runs match')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('history-clear-filters'));
        expect(rows()).toHaveLength(4);
        expect(screen.getByTestId('history-search')).toHaveValue('');
    });

    it('shows 50 at a time and moves focus to the first run it adds', async () => {
        await show(ok(Array.from({ length: 60 }, (_, i) => run({ id: `r${i}` }))));
        expect(rows()).toHaveLength(50);
        expect(screen.getByTestId('history-day-row')).toHaveTextContent('Today60');
        fireEvent.click(screen.getByTestId('history-more'));
        expect(rows()).toHaveLength(60);
        expect(screen.queryByTestId('history-more')).not.toBeInTheDocument();
        expect(within(rows()[50]).getAllByRole('button')[0]).toHaveFocus();
    });
});

describe('an opened run', () => {
    const toggle = (aIndex: number) => within(rows()[aIndex]).getAllByRole('button')[0];

    it('opens and closes where it stands, one at a time, with the focus on the button that does it', async () => {
        await show(ok(RUNS));
        expect(toggle(1)).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(toggle(1));
        expect(toggle(1)).toHaveAttribute('aria-expanded', 'true');
        expect(toggle(1)).toHaveFocus();
        const sDetail = screen.getByTestId('history-detail');
        expect(sDetail).toHaveTextContent('Asia/Seoul');
        expect(sDetail).toHaveTextContent('1 value is saved as ?.');
        expect(screen.getByTestId('history-figures')).toHaveTextContent('Time taken10msRows received200partialResponse size18.4KB');
        expect(screen.getByTestId('history-steps')).toHaveTextContent('Connect2 msPrepare3 msFirst row3 msRemaining2 ms');
        fireEvent.click(rows()[0]);
        expect(screen.getAllByTestId('history-detail')).toHaveLength(1);
        expect(toggle(0)).toHaveFocus();
        fireEvent.click(toggle(0));
        expect(screen.queryByTestId('history-detail')).not.toBeInTheDocument();
        expect(toggle(0)).toHaveFocus();
    });

    it('shows the SQL of a run that asked for a plan, and no steps when they were not recorded', async () => {
        await show(ok([run({ plan: true, sql: 'EXPLAIN SELECT A' })]));
        fireEvent.click(rows()[0]);
        expect(screen.queryByTestId('history-steps')).not.toBeInTheDocument();
        expect(screen.getByTestId('history-sql')).toHaveTextContent('EXPLAIN SELECT A');
    });

    it('cuts a long SQL to ten lines, copies all of it, and closes from its text', async () => {
        const sLong = Array.from({ length: 12 }, (_, i) => `LINE${i + 1}`).join('\n');
        await show(ok([run({ sql: sLong })]));
        fireEvent.click(rows()[0]);
        expect(screen.getByTestId('history-sql')).not.toHaveTextContent('LINE11');
        fireEvent.click(screen.getByTestId('history-copy'));
        expect(ClipboardCopy).toHaveBeenCalledWith(sLong);
        expect(screen.getByTestId('history-whole')).toHaveTextContent('Show all (12 lines)');
        fireEvent.click(screen.getByTestId('history-whole'));
        expect(screen.getByTestId('history-sql')).toHaveTextContent('LINE12');
        fireEvent.click(screen.getByTestId('history-sql'));
        expect(screen.queryByTestId('history-detail')).not.toBeInTheDocument();
    });

    it('copies the SQL and opens it in a new SQL tab without running it, from the row too', async () => {
        await show(ok(RUNS));
        fireEvent.click(within(rows()[2]).getByTestId('history-row-open'));
        expect(screen.queryByTestId('history-detail')).not.toBeInTheDocument();
        expect(mockOpen.example.mock.calls[0][0].build()).toEqual({ type: 'sql', name: 'SQL', path: '', code: 'SELECT * FROM VIBRATON', savedCode: false });
        fireEvent.click(within(rows()[2]).getByTestId('history-row-copy'));
        expect(ClipboardCopy).toHaveBeenCalledWith('SELECT * FROM VIBRATON');
        fireEvent.click(rows()[2]);
        expect(screen.getByTestId('history-detail')).toHaveTextContent('Table VIBRATON does not exist.');
        fireEvent.click(screen.getByTestId('history-open'));
        expect(mockOpen.example).toHaveBeenCalledTimes(2);
    });

    it('offers neither for a run whose SQL was not saved', async () => {
        await show(ok([run({ sql: '', masked: true, status: 'failed', error: 'Statement details not retained.' })]));
        expect(rows()[0]).toHaveTextContent('SQL not saved');
        expect(screen.queryByTestId('history-row-copy')).not.toBeInTheDocument();
        fireEvent.click(rows()[0]);
        expect(screen.getByTestId('history-detail')).toHaveTextContent('The text of this SQL was not saved.');
        ['history-open', 'history-copy', 'history-sql'].forEach((aId) => expect(screen.queryByTestId(aId)).not.toBeInTheDocument());
    });
});

describe('without runs to show', () => {
    it('says it is reading, then that nothing was run', async () => {
        mockGet.mockResolvedValue(ok([]));
        render(<HistoryScreen />);
        expect(screen.getByRole('status')).toHaveTextContent('Reading the query history…');
        expect(await screen.findByText('No query history')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('history-new-sql'));
        expect(mockOpen.tool).toHaveBeenCalledWith({ type: 'sql', label: 'SQL' });
    });

    it('is SYS\'s only for now, and is not read for another account', async () => {
        mockAdmin.mockReturnValue(false);
        render(<HistoryScreen />);
        expect(screen.getByText('Only the SYS account has a query history for now')).toBeInTheDocument();
        expect(mockGet).not.toHaveBeenCalled();
        expect(screen.queryByTestId('history-refresh')).not.toBeInTheDocument();
    });

    it('says why it could not be read and tries again', async () => {
        await show({ status: 'error', reason: 'No privilege' });
        expect(screen.getByRole('alert')).toHaveTextContent('No privilege');
        mockGet.mockResolvedValue(ok(RUNS));
        fireEvent.click(screen.getByTestId('history-retry'));
        await waitFor(() => expect(rows()).toHaveLength(4));
    });
});

it('says that the last run could not be recorded, with rows and without', async () => {
    (getRecordFailure as jest.Mock).mockReturnValueOnce('No space left.').mockReturnValueOnce('No space left.');
    const { unmount } = await show(ok(RUNS));
    expect(screen.getByTestId('history-record-failure')).toHaveTextContent('The last SQL you ran could not be recorded. No space left.');
    unmount();
    await show(ok([]));
    expect(screen.getByTestId('history-record-failure')).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByTestId('history-refresh')));
    expect(screen.queryByTestId('history-record-failure')).not.toBeInTheDocument();
});

describe('reading again', () => {
    it('keeps the rows on screen when a refresh fails', async () => {
        await show(ok(RUNS));
        mockGet.mockResolvedValue({ status: 'error', reason: 'Network Error' });
        await act(async () => fireEvent.click(screen.getByTestId('history-refresh')));
        expect(mockGet).toHaveBeenCalledTimes(2);
        expect(rows()).toHaveLength(4);
    });

    it('reads only while the screen is shown, and again when it comes back', async () => {
        mockKind.mockReturnValue('sql');
        mockGet.mockResolvedValue(ok(RUNS));
        const { rerender } = render(<HistoryScreen />);
        expect(mockGet).not.toHaveBeenCalled();
        mockKind.mockReturnValue('history');
        await act(async () => rerender(<HistoryScreen />));
        expect(rows()).toHaveLength(4);
        mockKind.mockReturnValue('sql');
        rerender(<HistoryScreen />);
        mockKind.mockReturnValue('history');
        await act(async () => rerender(<HistoryScreen />));
        expect(mockGet).toHaveBeenCalledTimes(2);
    });
});

describe('clearing', () => {
    it('asks first, and cancel deletes nothing', async () => {
        await show(ok(RUNS));
        fireEvent.click(screen.getByTestId('history-clear'));
        expect(screen.getByTestId('history-clear-dialog')).toHaveTextContent('This cannot be undone.');
        fireEvent.click(screen.getByTestId('history-clear-cancel'));
        expect(screen.queryByTestId('history-clear-dialog')).not.toBeInTheDocument();
        expect(mockClear).not.toHaveBeenCalled();
        expect(rows()).toHaveLength(4);
    });

    it('empties the screen, ignores a read that began before it, and moves focus to the title', async () => {
        await show(ok(RUNS));
        let finish: (aAnswer: unknown) => void = () => undefined;
        mockGet.mockReturnValue(new Promise((aResolve) => (finish = aResolve)));
        fireEvent.click(screen.getByTestId('history-refresh'));
        mockClear.mockResolvedValue(null);
        fireEvent.click(screen.getByTestId('history-clear'));
        await act(async () => fireEvent.click(screen.getByTestId('history-clear-confirm')));
        await act(async () => finish(ok(RUNS)));
        expect(screen.getByText('No query history')).toBeInTheDocument();
        expect(screen.queryByTestId('history-clear-dialog')).not.toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Query history' })).toHaveFocus();
    });

    it('says why it failed in the dialog and keeps the rows', async () => {
        await show(ok(RUNS));
        mockClear.mockResolvedValue('No privilege');
        fireEvent.click(screen.getByTestId('history-clear'));
        await act(async () => fireEvent.click(screen.getByTestId('history-clear-confirm')));
        expect(within(screen.getByTestId('history-clear-dialog')).getByRole('alert')).toHaveTextContent('No privilege');
        expect(rows()).toHaveLength(4);
    });
});
