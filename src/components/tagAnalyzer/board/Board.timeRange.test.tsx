import { act, fireEvent, render, screen } from '@testing-library/react';
import moment from 'moment';
import { RecoilRoot } from 'recoil';
import { createTagAnalyzerBoardFromDashboard } from '../application/adapters';
import Panel from '../panel/Panel';
import { encodeTazBoard } from '../persistence/tazFormat';
import { parseRangeInputValue } from '../rangeExpression/rangeInput';
import Board from './Board';
import { loadTazBoard } from './boardDocuments';
import type { BoardInfo } from './boardModel';

jest.mock('../panel/Panel', () => jest.fn(() => null));

const windows = [
    [1000, 2000],
    [999, 1000],
    [-1e-7, 1e-7],
    [1796342400001.015625, 1796342400001.15625],
];
const exactFraction = { start: '1796342400001.015625ms', end: '1796342400001.15625ms' };
const displayTime = (ms: number) => moment(ms).format('YYYY-MM-DD HH:mm:ss');

function dashboardBoard(start: string | number, end: string | number) {
    return createTagAnalyzerBoardFromDashboard({
        name: 'Time range',
        seriesList: [{
            sourceTagName: 'CPU',
            table: 'TAG',
            sourceColumns: { name: 'NAME', time: 'TIME', value: 'VALUE', timeType: 6, timeBaseTime: true },
        }],
        timeRange: { start, end },
    });
}

function reopen(board: BoardInfo) {
    const file = JSON.stringify(encodeTazBoard(board));
    return loadTazBoard(JSON.parse(file), board.id, board.name, board.path);
}

function openBoard(info: BoardInfo) {
    let latest = info;
    const view = render(
        <RecoilRoot>
            <Board info={info} isActiveTab rollupTableList={{}} onFileSaved={async () => undefined} onSavedBoard={() => undefined}
                onRuntimeChange={(board) => { latest = board; }} />
        </RecoilRoot>,
    );
    return { unmount: view.unmount, current: () => latest };
}

test.each(windows)('shows the local dates for %s to %s ms on first open and after reloading the TAZ', (start, end) => {
    const board = dashboardBoard(start, end);
    for (const info of [board, reopen(board)]) {
        const view = openBoard(info);
        expect(screen.getByTestId('time-edit')).toHaveTextContent(`${displayTime(start)} ~ ${displayTime(end)}`);
        view.unmount();
    }
});

test.each(windows)('applying %s to %s ms without edits preserves the board and panel through a TAZ round trip', (start, end) => {
    let board = dashboardBoard(start, end);
    const range = { start: `${start}ms`, end: `${end}ms` };
    const originalFile = encodeTazBoard(board);
    // Apply once on the dashboard handoff, then again on the file that Apply produced.
    for (let open = 0; open < 2; open++) {
        const view = openBoard(board);
        fireEvent.click(screen.getByTestId('time-edit'));
        expect(screen.getByTestId('from-input')).toHaveValue(displayTime(start));
        expect(screen.getByTestId('to-input')).toHaveValue(displayTime(end));
        fireEvent.click(screen.getByTestId('apply-button'));
        expect(screen.queryByTestId('time-range-dialog')).toBeNull();
        expect(view.current().boardTimeRange).toEqual(range);
        expect(encodeTazBoard(view.current())).toEqual(originalFile);
        board = reopen(view.current());
        expect(board.boardTimeRange).toEqual(range);
        expect(board.panels[0].time.rangeInput).toEqual(range);
        view.unmount();
    }
});

test('an untouched TAZ keeps all decimal digits even when JavaScript prints a shorter number', () => {
    const view = openBoard(reopen(dashboardBoard(exactFraction.start, exactFraction.end)));
    fireEvent.click(screen.getByTestId('time-edit'));
    fireEvent.click(screen.getByTestId('apply-button'));
    expect(screen.queryByTestId('time-range-dialog')).toBeNull();
    const saved = reopen(view.current());
    expect(saved.boardTimeRange).toEqual(exactFraction);
    expect(saved.panels[0].time.rangeInput).toEqual(exactFraction);
});

test('typing a four-digit year changes only the start date', () => {
    const view = openBoard(reopen(dashboardBoard(exactFraction.start, exactFraction.end)));
    fireEvent.click(screen.getByTestId('time-edit'));
    fireEvent.change(screen.getByTestId('from-input'), { target: { value: '2000' } });
    fireEvent.click(screen.getByTestId('apply-button'));
    expect(screen.queryByTestId('time-range-dialog')).toBeNull();
    const range = reopen(view.current()).boardTimeRange;
    expect(parseRangeInputValue(range.start, 'time')).toBe(new Date(2000, 0, 1).getTime());
    expect(range.end).toBe(exactFraction.end);
});

test('editing the end to a date two seconds after epoch keeps the start and resolves as 2000 ms', () => {
    const view = openBoard(dashboardBoard(999, 1000));
    fireEvent.click(screen.getByTestId('time-edit'));
    fireEvent.change(screen.getByTestId('to-input'), { target: { value: displayTime(2000) } });
    fireEvent.click(screen.getByTestId('apply-button'));
    expect(screen.queryByTestId('time-range-dialog')).toBeNull();
    const range = reopen(view.current()).boardTimeRange;
    expect(range.start).toBe('999ms');
    expect(parseRangeInputValue(range.end, 'time')).toBe(2000);
});

test('a four-digit year in an existing TAZ still opens and applies as that year', () => {
    const view = openBoard(reopen(dashboardBoard('2000', '2001')));
    expect(screen.getByTestId('time-edit')).toHaveTextContent('2000-01-01 00:00:00 ~ 2001-01-01 00:00:00');
    fireEvent.click(screen.getByTestId('time-edit'));
    expect(screen.getByTestId('from-input')).toHaveValue('2000-01-01 00:00:00');
    fireEvent.click(screen.getByTestId('apply-button'));
    expect(screen.queryByTestId('time-range-dialog')).toBeNull();
    const range = reopen(view.current()).boardTimeRange;
    expect(parseRangeInputValue(range.start, 'time')).toBe(new Date(2000, 0, 1).getTime());
    expect(parseRangeInputValue(range.end, 'time')).toBe(new Date(2001, 0, 1).getTime());
});

test('choosing a quick range replaces both stored timestamps', () => {
    const view = openBoard(dashboardBoard(1000, 2000));
    fireEvent.click(screen.getByTestId('time-edit'));
    fireEvent.click(screen.getByText('Last 1 hour'));
    fireEvent.click(screen.getByTestId('apply-button'));
    expect(reopen(view.current()).boardTimeRange).toEqual({ start: 'now-1h', end: 'now' });
});

test('picking a new end date from the calendar keeps the exact start', () => {
    const view = openBoard(dashboardBoard('999.125ms', '1000ms'));
    fireEvent.click(screen.getByTestId('time-edit'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Open date picker' })[1]);
    fireEvent.click(screen.getByRole('gridcell', { name: '15' }));
    const applyRange = screen.getByTestId('apply-button');
    const applyDate = screen.getAllByRole('button', { name: 'Apply' }).find((button) => button !== applyRange)!;
    fireEvent.click(applyDate);
    const today = new Date();
    const selected = new Date(today.getFullYear(), today.getMonth(), 15).getTime();
    expect(screen.getByTestId('to-input')).toHaveValue(displayTime(selected));
    fireEvent.click(applyRange);
    expect(screen.queryByTestId('time-range-dialog')).toBeNull();
    const range = reopen(view.current()).boardTimeRange;
    expect(range.start).toBe('999.125ms');
    expect(parseRangeInputValue(range.end, 'time')).toBe(selected);
});

test.each([
    ['right', 'shift-forward', 2000, 3000],
    ['left', 'shift-backward', 0, 1000],
] as const)('shifting %s stores time coordinates with their unit through a TAZ round trip', (_direction, arrow, start, end) => {
    const view = openBoard(dashboardBoard(1000, 2000));
    const [props] = jest.mocked(Panel).mock.lastCall!;
    const range = { start: 1000, end: 2000 };
    act(() => props.onPanelRangeStateChange(props.panelInfo.key, {
        fullRange: { start: 0, end: 10000 },
        range: { mainRange: range, navigatorRange: range },
        navigatorRangeInput: { start: '', end: '' },
    }));
    fireEvent.click(screen.getByTestId(arrow));
    const saved = reopen(view.current());
    expect(saved.boardTimeRange).toEqual({ start: `${start}ms`, end: `${end}ms` });
    expect(saved.panels[0].time.rangeInput).toEqual({ start: '1000ms', end: '2000ms' });
});
