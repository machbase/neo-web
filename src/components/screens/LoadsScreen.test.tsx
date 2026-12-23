import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRecoilValue, useSetRecoilState } from 'recoil';
import { listImportJobs, type ImportJob } from '@/api/repository/importJobs';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { gCatalogTarget } from '@/recoil/catalog';
import { gLoadsTarget, gStageTarget } from '@/recoil/stages';
import { isCurUserEqualAdmin } from '@/utils';
import { RecoilRoot } from 'recoil';
import { importAgain, stopLoad, useImport } from './import/importStore';
import { LoadsScreen } from './LoadsScreen';

const mockOpen = jest.fn();
jest.mock('@/utils', () => ({ ...jest.requireActual('@/utils'), isCurUserEqualAdmin: jest.fn(), getUserName: () => 'sys' }));
jest.mock('@/api/repository/importJobs', () => ({ ...jest.requireActual('@/api/repository/importJobs'), listImportJobs: jest.fn() }));
jest.mock('@/features/tabs/runtime', () => ({ useActiveTabKind: jest.fn(), useManagementTabs: () => ({ open: mockOpen }) }));
jest.mock('./import/importStore', () => ({
    ...jest.requireActual('./import/importStore'),
    useImport: jest.fn(),
    importAgain: jest.fn(),
    stopLoad: jest.fn(),
}));

const mock = (aFunction: unknown) => aFunction as jest.Mock;
const FILE = { size: 1, rows: 100, saved: 100, left: 0, refused: 0, unknown: 0 };
const job = (id: string, aFields: Partial<ImportJob> = {}): ImportJob => ({
    id,
    status: 'completed',
    database: 'MACHBASEDB',
    user: 'SYS',
    table: 'VIB',
    files: [{ name: `${id}.csv`, ...FILE }],
    spec: {},
    bytes: 1,
    rows: 100,
    saved: 100,
    left: 0,
    refused: 0,
    unknown: 0,
    createdAt: Date.now() - 5000,
    updatedAt: Date.now() - 1000,
    finishedAt: Date.now() - 1000,
    ...aFields,
});
const JOBS = [
    job('done', { stage: 'SYS.PLC', files: [{ name: 'done.csv', path: 'x/done.csv', ...FILE }] }),
    job('part', { status: 'partial', saved: 97, left: 2, refused: 1, table: 'CODE' }),
    job('fail', { status: 'failed', saved: 0, message: 'No INSERT privilege.' }),
    job('doubt', { status: 'review', saved: 80, unknown: 20 }),
    job('gone', { status: 'running', saved: 40, updatedAt: Date.now() - 90_000, finishedAt: undefined }),
    job('halt', { status: 'cancelled', saved: 30 }),
];

const world: { ask: (aTarget: unknown) => void; table?: unknown; file?: unknown } = { ask: () => {} };
const Others = () => {
    world.ask = useSetRecoilState(gLoadsTarget) as typeof world.ask;
    world.table = useRecoilValue(gCatalogTarget);
    world.file = useRecoilValue(gStageTarget);
    return null;
};
const draw = async () => {
    const sView = render(
        <RecoilRoot>
            <Others />
            <LoadsScreen />
        </RecoilRoot>,
    );
    await act(async () => {});
    return sView;
};
const rows = () => screen.queryAllByTestId('loads-row');
const row = (aName: string) => rows().find((aRow) => aRow.textContent!.includes(`${aName}.csv`))!;
const click = (aElement: HTMLElement) => act(async () => void fireEvent.click(aElement));
const answer = (aJobs: ImportJob[]) => mock(listImportJobs).mockResolvedValue({ status: 'ok', jobs: aJobs });

beforeEach(() => {
    jest.clearAllMocks();
    mock(isCurUserEqualAdmin).mockReturnValue(true);
    mock(useActiveTabKind).mockReturnValue('loads');
    mock(useImport).mockReturnValue({});
    answer(JOBS);
});
afterEach(() => jest.useRealTimers());

it('asks nothing for another account, and says whose it is', async () => {
    mock(isCurUserEqualAdmin).mockReturnValue(false);
    await draw();
    expect(screen.getByText('For now only the SYS account can see the load history')).toBeInTheDocument();
    expect(listImportJobs).not.toHaveBeenCalled();
});

it('waits, then says there is none, with the way to Import data', async () => {
    let finish: (aRead: unknown) => void = () => {};
    mock(listImportJobs).mockReturnValue(new Promise((aResolve) => (finish = aResolve)));
    await draw();
    expect(screen.getByTestId('loads-waiting')).toBeInTheDocument();
    await act(async () => finish({ status: 'off' }));
    expect(screen.getByText('No files loaded yet')).toBeInTheDocument();
    await click(screen.getByTestId('loads-import'));
    expect(mockOpen).toHaveBeenCalledWith('import', expect.anything());
});

it('tells why it could not be read, and reads again', async () => {
    mock(listImportJobs).mockResolvedValueOnce({ status: 'error', reason: 'table is broken' });
    await draw();
    expect(screen.getByRole('alert')).toHaveTextContent('table is broken');
    await click(screen.getByTestId('loads-retry'));
    expect(rows()).toHaveLength(6);
});

it('tells how each load ended', async () => {
    await draw();
    expect(rows().map((aRow) => aRow.dataset.status)).toEqual(['completed', 'partial', 'failed', 'review', 'closed', 'cancelled']);
    expect(row('part')).toHaveTextContent('3 rows left out');
    expect(row('fail')).toHaveTextContent('No INSERT privilege.');
    expect(row('gone')).toHaveTextContent('Its window was closed before the end');
    expect(screen.queryByTestId('loads-stop')).toBeNull();
});

it('filters, counts by the table, and clears the filters when none is left', async () => {
    await draw();
    expect(screen.getByTestId('loads-status-check')).toHaveTextContent('To check4');
    await click(screen.getByTestId('loads-status-check'));
    expect(rows()).toHaveLength(4);
    fireEvent.change(screen.getByTestId('loads-search'), { target: { value: 'nothing' } });
    expect(screen.getByText('No jobs match')).toBeInTheDocument();
    await click(screen.getByTestId('loads-clear-filters'));
    expect(rows()).toHaveLength(6);
});

it('opens a row where it stands, from the keyboard too, with the ways on from it', async () => {
    await draw();
    await click(within(row('done')).getByRole('button', { name: 'done.csv' }));
    expect(screen.getByTestId('loads-detail')).toHaveTextContent('Every row was saved.');
    expect(screen.queryByTestId('loads-again')).toBeNull();
    await click(screen.getByTestId('loads-open-file'));
    expect(world.file).toEqual({ stage: 'SYS.PLC', path: 'x/done.csv' });
    await click(screen.getByTestId('loads-open-table'));
    expect(world.table).toEqual({ database: 'MACHBASEDB', user: 'SYS', table: 'VIB' });

    await click(row('gone'));
    expect(screen.getAllByTestId('loads-detail')).toHaveLength(1);
    expect(screen.getByTestId('loads-detail')).toHaveTextContent('Not confirmed–');
    await click(row('gone'));
    expect(screen.queryByTestId('loads-detail')).toBeNull();
});

it('imports again, unless a load is running', async () => {
    await draw();
    await click(row('fail'));
    expect(screen.queryByTestId('loads-open-table')).toBeNull();
    mock(importAgain).mockReturnValue(false);
    await click(screen.getByTestId('loads-again'));
    expect(mockOpen).not.toHaveBeenCalled();
    mock(importAgain).mockReturnValue(true);
    await click(screen.getByTestId('loads-again'));
    expect(importAgain).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'fail' }));
    expect(mockOpen).toHaveBeenCalledWith('import', expect.anything());
});

it('shows what another screen asked for: one load open, or those of a table', async () => {
    await draw();
    await act(async () => world.ask({ job: 'doubt' }));
    expect(screen.getByTestId('loads-detail')).toHaveTextContent('20 rows could not be confirmed as saved');
    await act(async () => world.ask({ database: 'MACHBASEDB', user: 'SYS', table: 'CODE' }));
    expect(rows()).toHaveLength(1);
    expect(screen.queryByTestId('loads-detail')).toBeNull();
    await act(async () => world.ask({ database: 'MACHBASEDB', user: 'SYS', table: 'EMPTY' }));
    expect(screen.getByTestId('loads-table')).toHaveTextContent('EMPTY');
    expect(screen.getByText('No jobs match')).toBeInTheDocument();
});

it('follows a load of this window as it goes, and stops it here', async () => {
    jest.useFakeTimers();
    const GOING = job('live', { status: 'running', saved: 10, finishedAt: undefined });
    const live = (status: string, saved: number) =>
        mock(useImport).mockReturnValue({ load: { job: 'live', status, ms: 1000, total: 100, files: [{ saved, left: 0, refused: 0, unknown: 0 }] } });
    answer([GOING, job('other', { status: 'running', saved: 25, finishedAt: undefined })]);
    live('running', 60);
    const { rerender } = await draw();
    expect(row('live')).toHaveTextContent('60%');
    expect(row('live')).toHaveTextContent('60 rows/s · about 1 sec left');
    expect(row('other')).toHaveTextContent('25%');
    expect(row('other')).toHaveTextContent('Loading in another window');
    expect(screen.getAllByTestId('loads-stop')).toHaveLength(1);

    await click(screen.getByTestId('loads-stop'));
    expect(screen.queryByTestId('loads-detail')).toBeNull();
    await click(screen.getByTestId('loads-stop-confirm'));
    expect(stopLoad).toHaveBeenCalledTimes(1);

    // ended here: its end is shown at once, and its row is read again soon
    live('stopped', 70);
    answer([{ ...GOING, status: 'cancelled', saved: 70 }]);
    rerender(
        <RecoilRoot>
            <Others />
            <LoadsScreen />
        </RecoilRoot>,
    );
    expect(row('live')).toHaveAttribute('data-status', 'cancelled');
    expect(row('live')).not.toHaveTextContent('left');
    await act(async () => void jest.advanceTimersByTime(1000));
    expect(row('live')).toHaveAttribute('data-status', 'cancelled');
    const sReads = mock(listImportJobs).mock.calls.length;
    await act(async () => void jest.advanceTimersByTime(20_000));
    expect(listImportJobs).toHaveBeenCalledTimes(sReads);
});

it('reads again until a load just begun in this window has its row', async () => {
    jest.useFakeTimers();
    mock(useImport).mockReturnValue({ load: { job: 'new', status: 'running', ms: 0, total: 100, files: [{ saved: 0, left: 0, refused: 0, unknown: 0 }] } });
    await draw();
    expect(row('new')).toBeUndefined();
    answer([job('new', { status: 'running', saved: 0, finishedAt: undefined }), ...JOBS]);
    await act(async () => void jest.advanceTimersByTime(1000));
    expect(row('new')).toHaveAttribute('data-status', 'running');
});

const LIVE = { job: 'live', status: 'running', ms: 1000, total: 100, files: [{ saved: 60, left: 0, refused: 0, unknown: 0 }], unknownRows: [], problems: [] };
const drawAgain = (aRerender: (aElement: React.ReactElement) => void) =>
    aRerender(
        <RecoilRoot>
            <Others />
            <LoadsScreen />
        </RecoilRoot>,
    );
const ROW = job('live', { status: 'running', saved: 0, finishedAt: undefined });

it('does not ask again by itself about a load that could not be stopped any more', async () => {
    mock(useImport).mockReturnValue({ load: LIVE });
    answer([ROW]);
    const { rerender } = await draw();
    await click(screen.getByTestId('loads-stop'));
    expect(screen.getByTestId('loads-stop-dialog')).toBeInTheDocument();
    mock(useImport).mockReturnValue({ load: { ...LIVE, status: 'failed' } });
    drawAgain(rerender);
    expect(screen.queryByTestId('loads-stop-dialog')).toBeNull();
    mock(useImport).mockReturnValue({ load: LIVE });
    drawAgain(rerender);
    expect(screen.getByTestId('loads-stop')).toBeEnabled();
    expect(screen.queryByTestId('loads-stop-dialog')).toBeNull();
});

it('tells how a load of this window ended though its last write was lost, and does not wait for it', async () => {
    jest.useFakeTimers();
    mock(useImport).mockReturnValue({ load: { ...LIVE, status: 'done', unrecorded: 'no answer', files: [{ saved: 100, left: 0, refused: 0, unknown: 0 }] } });
    answer([{ ...ROW, updatedAt: Date.now() - 90_000 }]);
    await draw();
    expect(row('live')).toHaveAttribute('data-status', 'completed');
    await act(async () => void jest.advanceTimersByTime(10_000));
    expect(listImportJobs).toHaveBeenCalledTimes(1);
});

it('reads slowly for a load of another window, and never while a read is under way', async () => {
    jest.useFakeTimers();
    mock(useImport).mockReturnValue({ load: { ...LIVE, status: 'done' } });
    answer([{ ...ROW, status: 'completed' }, job('other', { status: 'running', finishedAt: undefined, updatedAt: Date.now() + 60_000 })]);
    await draw();
    await act(async () => void jest.advanceTimersByTime(4000));
    expect(listImportJobs).toHaveBeenCalledTimes(1);
    mock(listImportJobs).mockReturnValue(new Promise(() => {}));
    await act(async () => void jest.advanceTimersByTime(1000));
    expect(listImportJobs).toHaveBeenCalledTimes(2);
    await act(async () => void jest.advanceTimersByTime(20_000));
    expect(listImportJobs).toHaveBeenCalledTimes(2);
});

it('does not call an empty list empty once it could not be read again', async () => {
    answer([]);
    const { rerender } = await draw();
    mock(useActiveTabKind).mockReturnValue('home');
    drawAgain(rerender);
    mock(listImportJobs).mockResolvedValue({ status: 'error', reason: 'server is busy' });
    mock(useActiveTabKind).mockReturnValue('loads');
    drawAgain(rerender);
    await act(async () => {});
    expect(screen.getByRole('alert')).toHaveTextContent('server is busy');
    answer(JOBS);
    await click(screen.getByTestId('loads-retry'));
    expect(rows()).toHaveLength(6);
});

it('keeps the rows down to one opened from further down', async () => {
    answer(Array.from({ length: 150 }, (_, i) => job(`n${i}`)));
    await draw();
    expect(rows()).toHaveLength(100);
    await act(async () => world.ask({ job: 'n120' }));
    expect(rows()).toHaveLength(121);
    await click(rows()[120]);
    expect(rows()).toHaveLength(121);
    expect(screen.queryByTestId('loads-detail')).toBeNull();
});

it('distinguishes replace mode and the three replace failure outcomes in persisted and live load history', async () => {
    const sReplaced = job('rep-done', {
        user: 'OPS',
        table: 'METER',
        status: 'completed',
        spec: { writeMode: 'replace', cleared: 'yes' },
    });
    const sRefusedClear = job('rep-no', {
        user: 'OPS',
        table: 'METER',
        status: 'failed',
        saved: 0,
        message: 'Access denied',
        spec: { writeMode: 'replace', cleared: 'no', cause: 'clear' },
    });
    const sUnknownClear = job('rep-unk', {
        user: 'OPS',
        table: 'METER',
        status: 'review',
        saved: 0,
        unknown: 0,
        message: 'Network timeout',
        spec: { writeMode: 'replace', cleared: 'unknown', cause: 'clear' },
    });
    const sClearedFail = job('rep-yes', {
        user: 'OPS',
        table: 'METER',
        status: 'failed',
        saved: 0,
        message: 'Insert failed',
        spec: { writeMode: 'replace', cleared: 'yes', cause: 'refused' },
    });
    const sLiveClear = job('rep-live', {
        user: 'OPS',
        table: 'METER',
        status: 'running',
        saved: 0,
        finishedAt: undefined,
        spec: { writeMode: 'replace', cleared: 'no' },
    });
    mock(useImport).mockReturnValue({
        load: {
            job: 'rep-live',
            status: 'clearing',
            cleared: 'no',
            writeMode: 'replace',
            ms: 0,
            total: 100,
            files: [{ saved: 0, left: 0, refused: 0, unknown: 0 }],
            unknownRows: [],
            problems: [],
        },
    });
    answer([sLiveClear, sReplaced, sRefusedClear, sUnknownClear, sClearedFail]);
    const { rerender } = await draw();

    // Live clearing state: Stop disabled, clearing label, replace wording (not Added to)
    expect(row('rep-live')).toHaveTextContent('Clearing the table');
    expect(screen.getByTestId('loads-stop')).toBeDisabled();
    await click(row('rep-live'));
    expect(screen.getByTestId('loads-detail')).toHaveTextContent('Replaces rows in OPS.METER');
    expect(screen.getByTestId('loads-detail')).not.toHaveTextContent('Added to OPS.METER');
    expect(screen.getByTestId('loads-detail')).toHaveTextContent('Deleting all rows in OPS.METER before loading.');

    // Completed replace: replace wording, never Added to
    await click(row('rep-done'));
    expect(screen.getByTestId('loads-detail')).toHaveTextContent('Replaces rows in OPS.METER');
    expect(screen.getByTestId('loads-detail')).not.toHaveTextContent('Added to OPS.METER');

    // 1) Clear refused: no table link, distinct clear-refused message
    expect(row('rep-no')).toHaveTextContent('Existing rows were not deleted');
    await click(row('rep-no'));
    expect(screen.getByTestId('loads-detail')).toHaveTextContent('The server refused to clear OPS.METER. No new rows were sent.');
    expect(screen.getByTestId('loads-detail')).toHaveTextContent('Not confirmed0');
    expect(screen.queryByTestId('loads-open-table')).toBeNull();
    expect(screen.getByTestId('loads-again')).toBeInTheDocument();

    // 2) Clear unanswered: review status, no "0 rows", dash for Not confirmed, Open table shown
    expect(row('rep-unk')).toHaveAttribute('data-status', 'review');
    expect(row('rep-unk')).toHaveTextContent('Could not confirm whether existing rows were deleted');
    expect(row('rep-unk')).not.toHaveTextContent('0 rows');
    await click(row('rep-unk'));
    expect(screen.getByTestId('loads-detail')).toHaveTextContent(
        'The server did not answer, so it is not known whether all existing rows in OPS.METER were deleted. No new rows were sent. Check the table, then import again.',
    );
    expect(screen.getByTestId('loads-detail')).toHaveTextContent('Not confirmed–');
    expect(screen.getByTestId('loads-open-table')).toBeInTheDocument();
    expect(screen.getByTestId('loads-again')).toBeInTheDocument();

    // 3) Cleared then first insert refused: distinct cleared-none message + Open table shown
    expect(row('rep-yes')).toHaveTextContent('Existing rows deleted; no new rows saved');
    await click(row('rep-yes'));
    expect(screen.getByTestId('loads-detail')).toHaveTextContent('All existing rows in OPS.METER were deleted, and no new rows were saved.');
    expect(screen.getByTestId('loads-open-table')).toBeInTheDocument();
    expect(screen.getByTestId('loads-again')).toBeInTheDocument();

    // Live transition from clearing -> unknown clear before DB refresh
    mock(useImport).mockReturnValue({
        load: {
            job: 'rep-live',
            status: 'failed',
            cleared: 'unknown',
            cause: 'clear',
            writeMode: 'replace',
            ms: 500,
            total: 100,
            files: [{ saved: 0, left: 0, refused: 0, unknown: 0 }],
            unknownRows: [],
            problems: [],
        },
    });
    drawAgain(rerender);
    expect(row('rep-live')).toHaveAttribute('data-status', 'review');
    expect(row('rep-live')).toHaveTextContent('Could not confirm whether existing rows were deleted');
    await click(row('rep-live'));
    expect(screen.getByTestId('loads-detail')).toHaveTextContent('Not confirmed–');
    expect(screen.getByTestId('loads-open-table')).toBeInTheDocument();
});
