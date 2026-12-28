import { formatChartRangeEdge, parseRangeInputValue, resolveRangeInput } from './rangeInput';
import { createTagAnalyzerBoardFromDashboard } from '../application/adapters';
import { encodeTazBoard } from '../persistence/tazFormat';
import { loadTazBoard } from '../board/boardDocuments';

test.each([
    [999, 1000],
    [1000, 2000],
    [-1e-7, 1e-7],
    [1796342400001 + 1 / 64, 1796342400001 + 5 / 32],
    [-1234.125, -12],
    [-0.125, 0],
])('opens the dashboard interval %s to %s in Tag Analyzer', (start, end) => {
    const board = createTagAnalyzerBoardFromDashboard({ name: 'CPU', seriesList: [{
        sourceTagName: 'CPU', table: 'TAG', alias: '', sourceColumns: { name: 'NAME', time: 'TIME', value: 'VALUE', timeType: 6, timeBaseTime: true },
    }], timeRange: { start, end } });
    const bounds = { start: start - 1000, end: end + 1000 };
    const saved = encodeTazBoard(board);
    const reopened = loadTazBoard(saved, board.id, board.name, board.path);
    for (const source of [board, reopened]) {
        for (const input of [source.boardTimeRange, source.panels[0].time.rangeInput]) {
            expect(resolveRangeInput(input, 'time', bounds, bounds)).toEqual({ start, end });
        }
    }
});

test('signed millisecond input preserves date parsing and rejects unsafe numbers', () => {
    expect(parseRangeInputValue('+12.5', 'time')).toBe(12.5);
    expect(parseRangeInputValue('2024', 'time')).toBe(new Date(2024, 0, 1).getTime());
    expect(parseRangeInputValue('1000', 'time')).toBe(new Date(1000, 0, 1).getTime());
    expect(parseRangeInputValue('2024-02-29', 'time')).toBe(new Date(2024, 1, 29).getTime());
    expect(parseRangeInputValue('9007199254740992', 'time')).toBeUndefined();
    expect(parseRangeInputValue('9007199254740992ms', 'time')).toBeUndefined();
    expect(parseRangeInputValue('1e309ms', 'time')).toBeUndefined();
});

test('a numeric dashboard axis keeps ordinary numbers in the panel range', () => {
    const board = createTagAnalyzerBoardFromDashboard({ name: 'Distance', seriesList: [{
        sourceTagName: 'CPU', table: 'TAG', sourceColumns: { name: 'NAME', time: 'ODOMETER', value: 'VALUE', timeType: 12, timeBaseTime: true },
    }], timeRange: { start: 999, end: 1000 } });
    expect(board.panels[0].time.rangeInput).toEqual({ start: '999', end: '1000' });
});

test.each([
    ['1796342400001.125', '1796342400001.75'],
    ['+1796342400001', '+1796342400002'],
    ['-12.5', '-.25'],
])('unitless editor values %s and %s survive saving both panel ranges', (start, end) => {
    const bounds = { start: Number(start) - 1000, end: Number(end) + 1000 };
    const board = createTagAnalyzerBoardFromDashboard({ name: 'CPU', seriesList: [{
        sourceTagName: 'CPU', table: 'TAG', alias: '', sourceColumns: { name: 'NAME', time: 'TIME', value: 'VALUE', timeType: 6, timeBaseTime: true },
    }], timeRange: bounds });
    const time = board.panels[0].time;
    time.rangeInput = { start, end };
    time.navigatorRangeInput = { start, end };
    const expected = { start: Number(start), end: Number(end) };
    expect(resolveRangeInput(time.rangeInput, 'time', bounds, bounds)).toEqual(expected);
    const saved = encodeTazBoard(board);
    expect(saved.panels[0].timeRange).toMatchObject({ start, end, navigatorRangeInput: { start, end } });
    const reopened = loadTazBoard(saved, board.id, board.name, board.path).panels[0].time;
    for (const input of [reopened.rangeInput, reopened.navigatorRangeInput!]) {
        expect(resolveRangeInput(input, 'time', bounds, bounds)).toEqual(expected);
    }
    expect(time.rangeInput).toEqual({ start, end });
});

test('formatChartRangeEdge formats lossless calendar dates even when previous used ms notation, while preserving sub-ms precision', () => {
    const calendarInstant = new Date(2024, 2, 1, 12, 0, 0, 0).getTime();
    expect(formatChartRangeEdge(calendarInstant, false, `${calendarInstant}ms`)).toBe('2024-03-01 12:00:00.000');
    expect(formatChartRangeEdge(1796342400001.015625, false, '1796342400001.015625ms')).toBe('1796342400001.015625ms');
    expect(formatChartRangeEdge(1796342400001.015625, false)).toBe(`${1796342400001.015625}ms`);
    expect(formatChartRangeEdge(Number.NaN, false)).toBe('');
});
