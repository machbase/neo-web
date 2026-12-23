import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { clearQueryHistory, getQueryHistory, getRecordFailure, startRecording, type QueryRun } from '@/api/repository/queryHistory';
import type { SetupReport, SetupStep } from '@/api/repository/sysTableSetup';
import { isCurUserEqualAdmin } from '@/utils';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { HistoryScreen } from './HistoryScreen';

const mockOpen = { example: jest.fn(), tool: jest.fn() };
const mockOpenTable = jest.fn();
jest.mock('./setup/useOpenTableInfo', () => ({ useOpenTableInfo: () => mockOpenTable }));
jest.mock('@/api/repository/queryHistory', () => ({
    HISTORY_TABLE: jest.requireActual('@/api/repository/queryHistory').HISTORY_TABLE,
    PHASES: jest.requireActual('@/api/repository/queryHistory').PHASES,
    QUERY_HISTORY_TABLE: 'MACHBASEDB.SYS._NEO_QUERY_HISTORY',
    startRecording: jest.fn(),
    getQueryHistory: jest.fn(),
    clearQueryHistory: jest.fn(),
    getRecordFailure: jest.fn(() => null),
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
const mockFailure = getRecordFailure as jest.Mock;
const mockStart = startRecording as jest.Mock;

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
    }),
    run({ id: 'bad', sql: 'SELECT * FROM VIBRATON', status: 'failed', error: 'Table VIBRATON does not exist.', at: at(1), file: 'trend.sql' }),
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
    mockFailure.mockReturnValue(null);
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
    it('shows each phase that was measured from where the one before it ended, and where it stopped', async () => {
        await show(ok([
            run({ id: 'all', sql: 'A', elapsedMs: 200, phases: { parse: 1, execute: 41, receive: 138, render: 20 } }),
            run({ id: 'bad', sql: 'B', status: 'failed', error: 'no', elapsedMs: 5, phases: { parse: 3, execute: 2 } }),
            run({ id: 'none', sql: 'C', elapsedMs: 38 }),
        ]));
        const sBars = screen.getAllByTestId('history-time-bar');
        expect(sBars[0]).toHaveAccessibleName('Time taken 200 ms. Parse 1 ms · Execute 41 ms · Receive 138 ms · Display 20 ms');
        expect(sBars[2]).toHaveAccessibleName('Time taken 38 ms');
        fireEvent.click(rows()[0]);
        expect(within(screen.getByTestId('history-phases')).getAllByRole('listitem').map((aLine) => aLine.textContent)).toEqual(['Parse1 ms', 'Execute41 ms', 'Receive138 ms', 'Display20 ms']);
        expect(screen.getByTestId('history-phase-receive')).toHaveAttribute('title', 'Start 42 ms · End 180 ms · 69% of the total');
        expect(screen.getByTestId('history-phase-parse')).toHaveAttribute('title', 'Start 0 ms · End 1 ms · less than 1% of the total');
        fireEvent.click(rows()[1]);
        expect(within(screen.getByTestId('history-phases')).getAllByRole('listitem').map((aLine) => aLine.textContent)).toEqual(['Parse3 ms', 'Execute2 ms', 'Failed']);
        fireEvent.click(rows()[2]);
        expect(screen.queryByTestId('history-phases')).not.toBeInTheDocument();
    });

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
        fireEvent.click(rows()[0]);
        expect(screen.getAllByTestId('history-detail')).toHaveLength(1);
        expect(toggle(0)).toHaveFocus();
        fireEvent.click(toggle(0));
        expect(screen.queryByTestId('history-detail')).not.toBeInTheDocument();
        expect(toggle(0)).toHaveFocus();
    });

    it('shows the SQL of a run that asked for a plan', async () => {
        await show(ok([run({ plan: true, sql: 'EXPLAIN SELECT A' })]));
        fireEvent.click(rows()[0]);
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
        expect(await screen.findByText('No SQL recorded yet')).toBeInTheDocument();
        expect(screen.getByTestId('history-recording')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('history-new-sql'));
        expect(mockOpen.tool).toHaveBeenCalledWith({ type: 'sql', label: 'SQL' });
    });

    it('is SYS\'s only for now, and is not read for another account', async () => {
        mockAdmin.mockReturnValue(false);
        render(<HistoryScreen />);
        expect(screen.getByTestId('history-start-denied')).toHaveTextContent('Only the SYS account can start recording.');
        ['history-start', 'history-start-sql-toggle'].forEach((aId) => expect(screen.queryByTestId(aId)).not.toBeInTheDocument());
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

const steps = (aStates: string, aNotes: string[] = []): SetupStep[] => aStates.split(' ').map((state, i) => ({ state: state as SetupStep['state'], ms: state === 'ok' ? 10 : 0, note: aNotes[i] }));
const failed = (aStates: string, aFailure: object) => ({ ok: false, steps: steps(aStates), failure: { reason: 'disk is full', cause: 'refused', diffs: [], ...aFailure } });
const press = (aId: string) => act(async () => void fireEvent.click(screen.getByTestId(aId)));

describe('before it is recorded', () => {
    const off = () => show({ status: 'off' });

    it('says what is kept and where, and shows the SQL of the table without moving the rest', async () => {
        await off();
        expect(screen.getByRole('heading', { name: 'Start recording queries' })).toBeInTheDocument();
        expect(screen.getByTestId('history-start-page')).toHaveTextContent('MACHBASEDB.SYS._NEO_QUERY_HISTORY');
        await press('history-start-sql-toggle');
        expect(screen.getByTestId('history-start-sql')).toHaveTextContent('CREATE TABLE IF NOT EXISTS MACHBASEDB.SYS._NEO_QUERY_HISTORY');
        await press('history-start-sql-copy');
        expect(ClipboardCopy).toHaveBeenCalledWith(expect.stringMatching(/^CREATE TABLE[^]+_IX2 ON [^]+;$/));
        expect(mockStart).not.toHaveBeenCalled();
    });

    it('starts step by step, keeps the result until the screen is left, and then waits for the first run', async () => {
        const { rerender } = await off();
        let report!: SetupReport;
        let finish!: (aResult: unknown) => void;
        mockStart.mockImplementation((aReport) => ((report = aReport), new Promise((aResolve) => (finish = aResolve))));
        await press('history-start');
        expect(screen.getByRole('heading', { name: 'Getting ready to record' })).toHaveFocus();
        act(() => report(steps('ok run wait wait wait', ['SYS account, no table with this name'])));
        const sItems = within(screen.getByTestId('setup-steps')).getAllByRole('listitem');
        expect(sItems.map((aItem) => aItem.dataset.state)).toEqual(['ok', 'run', 'wait', 'wait', 'wait']);
        expect(sItems[0]).toHaveTextContent('Check that it can be createdSYS account, no table with this name10 ms');
        mockGet.mockResolvedValue(ok([]));
        await act(async () => finish({ ok: true, steps: steps('ok ok ok ok ok') }));
        expect(screen.getByRole('heading', { name: 'Recording has started' })).toHaveFocus();
        expect(screen.getByTestId('history-start-page')).toHaveTextContent('The check took 50 ms.');
        await press('history-new-sql');
        expect(mockOpen.tool).toHaveBeenCalledWith({ type: 'sql', label: 'SQL' });
        mockKind.mockReturnValue('sql');
        rerender(<HistoryScreen />);
        mockKind.mockReturnValue('history');
        await act(async () => rerender(<HistoryScreen />));
        expect(screen.getByTestId('history-recording')).toBeInTheDocument();
        expect(screen.getByText('No SQL recorded yet')).toBeInTheDocument();
    });

    it.each([
        ['the table', failed('ok fail wait wait wait', { at: 1 }), 'Could not create the table', 'Try again'],
        ['an index', failed('ok ok fail wait wait', { at: 2 }), 'Could not create the indexes', 'Continue'],
        ['the test record', failed('ok ok ok ok fail', { at: 4 }), 'Could not start recording', 'Try again'],
        ['an answer', failed('ok unknown wait wait wait', { at: 1, cause: 'unanswered' }), 'Could not finish the check', 'Check again'],
    ])('stops at the step of %s, says why, and can be tried again', async (_aName, aResult, aTitle, aButton) => {
        await off();
        mockStart.mockResolvedValue(aResult);
        await press('history-start');
        expect(screen.getByRole('heading', { name: aTitle })).toBeInTheDocument();
        expect(screen.getByTestId('setup-steps')).toHaveTextContent(aResult.failure.cause === 'unanswered' ? 'The connection was lost' : 'disk is full');
        expect(screen.getByTestId('history-start-retry')).toHaveTextContent(aButton);
        await press('history-start-retry');
        expect(mockStart).toHaveBeenCalledTimes(2);
    });

    it('shows only what is different of another table with the name, and opens it', async () => {
        await off();
        mockStart.mockResolvedValue(failed('ok pass pass fail wait', { at: 3, cause: 'shape', diffs: [{ name: 'ROW_COUNT', expected: 'LONG', found: '' }] }));
        await press('history-start');
        expect(screen.getByRole('heading', { name: 'A table with this name already exists' })).toBeInTheDocument();
        expect(screen.getByTestId('setup-diffs')).toHaveTextContent('NameNeededFoundROW_COUNTLONGNone');
        await press('history-start-table');
        expect(mockOpenTable).toHaveBeenCalledWith('_NEO_QUERY_HISTORY');
    });
});

describe('when it stopped', () => {
    it('says since when and why over the runs, and goes on once the check is through', async () => {
        const sSince = new Date().setHours(14, 20, 0, 0);
        mockFailure.mockReturnValue({ since: sSince, reason: 'No space left.', gone: false });
        await show(ok(RUNS));
        expect(screen.getByTestId('history-stopped')).toHaveTextContent('SQL has not been recorded since 14:20. (No space left.)');
        expect(rows()).toHaveLength(4);
        expect(screen.getByTestId('history-clear')).toBeEnabled();
        mockStart.mockImplementation(async () => (mockFailure.mockReturnValue(null), { ok: true, steps: steps('ok pass pass ok ok') }));
        await press('history-check-again');
        expect(screen.getByRole('heading', { name: 'Recording again' })).toBeInTheDocument();
        await press('history-start-show');
        expect(rows()).toHaveLength(4);
        expect(screen.queryByTestId('history-stopped')).not.toBeInTheDocument();
    });

    it('says it without runs too, and not that it records', async () => {
        mockFailure.mockReturnValue({ since: at(1), reason: 'No space left.', gone: false });
        await show(ok([]));
        expect(screen.getByTestId('history-stopped')).toHaveTextContent('since Yesterday 12:00');
        expect(screen.queryByTestId('history-recording')).not.toBeInTheDocument();
        // what is run now is not kept: no promise of it, and no way to go and run it
        expect(screen.getByText('SQL run after recording starts again is kept here.')).toBeInTheDocument();
        expect(screen.queryByTestId('history-new-sql')).not.toBeInTheDocument();
    });

    it('keeps the runs on screen when the table was dropped, and starts from the beginning when asked', async () => {
        await show(ok(RUNS));
        mockGet.mockResolvedValue({ status: 'off' });
        await press('history-refresh');
        expect(rows()).toHaveLength(4);
        expect(screen.getByTestId('history-stopped')).toHaveTextContent('SQL is not being recorded. (The table is not there any more.)');
        expect(screen.getByTestId('history-clear')).toBeDisabled();
        expect(screen.getByTestId('history-clear')).toHaveAttribute('title', 'There is no history to clear: its table is gone.');
        await press('history-check-again');
        expect(screen.getByTestId('history-start')).toBeInTheDocument();
        expect(mockStart).not.toHaveBeenCalled();
    });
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
        expect(screen.getByText('No SQL recorded yet')).toBeInTheDocument();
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
