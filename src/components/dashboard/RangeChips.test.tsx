import { render, screen } from '@testing-library/react';
import moment from 'moment';
import { formatTimeValue, shiftTimeRangeBounds } from '@/utils/dashboardUtil';
import RangeChips from './RangeChips';

const localDate = (value: number) => moment(value).format('YYYY-MM-DD HH:mm:ss');

test.each([
    ['1000ms', '2000ms', localDate(1000), localDate(2000)],
    ['999ms', '1000ms', localDate(999), localDate(1000)],
    ['-1e-7ms', '1e-7ms', localDate(-1e-7), localDate(1e-7)],
    ['1796342400001.015625ms', '1796342400001.15625ms', localDate(1796342400001), localDate(1796342400001)],
    ['2026-12-04T00:00:00Z', '2026-12-04T01:00:00Z', localDate(Date.UTC(2026, 11, 4)), localDate(Date.UTC(2026, 11, 4, 1))],
    ['2026-12-04', '2026-12-05', '2026-12-04 00:00:00', '2026-12-05 00:00:00'],
    [1000, '2000', localDate(1000), localDate(2000)],
    [0, 1000, localDate(0), localDate(1000)],
    ['now-100ms', 'last', 'now-100ms', 'last'],
])('formats the TIME edges %s and %s independently of the DIST axis', (start, end, from, to) => {
    const dashboard = { timeRange: { start, end }, distanceRange: { start: '1000', end: 2000 } };
    render(<RangeChips pBoardInfo={{ dashboard }} pOnEditTime={jest.fn()} pOnEditDist={jest.fn()} pOnShiftTime={jest.fn()} pOnShiftDist={jest.fn()} />);
    expect(screen.getByTestId('time-edit')).toHaveTextContent(`${from} ~ ${to}`);
    expect(screen.getByTestId('distance-edit')).toHaveTextContent('1 K ~ 2 K');
});

test('formatTimeValue formats ms-suffixed and epoch-zero timestamps cleanly for standalone headers', () => {
    expect(formatTimeValue('1789992001163ms')).toBe(moment(1789992001163).format('yyyy-MM-DD HH:mm:ss'));
    expect(formatTimeValue('1789992001839ms')).toBe(moment(1789992001839).format('yyyy-MM-DD HH:mm:ss'));
    expect(formatTimeValue(0)).toBe(moment(0).format('yyyy-MM-DD HH:mm:ss'));
    expect(formatTimeValue('now-1h')).toBe('now-1h');
});

test('shiftTimeRangeBounds preserves sub-millisecond spans and round-trips cleanly', () => {
    const forward = shiftTimeRangeBounds('1789992005000.125ms', '1789992005000.25ms', 'r');
    expect(forward).toEqual({ start: 1789992005000.1875, end: 1789992005000.3125 });
    expect(shiftTimeRangeBounds(forward.start, forward.end, 'l')).toEqual({
        start: 1789992005000.125,
        end: 1789992005000.25,
    });
    expect(shiftTimeRangeBounds(0, 1000, 'r')).toEqual({ start: 500, end: 1500 });
});

test('formatTimeValue throws for unrecognized range objects while preserving legacy Moment inputs', () => {
    expect(() => formatTimeValue({ value: 1709287200000 } as unknown as string)).toThrow(TypeError);
    expect(formatTimeValue({ year: 2026, month: 1 } as unknown as string)).toBe('2026-02-01 00:00:00');
    expect(formatTimeValue([2026, 1, 1] as unknown as string)).toBe('2026-02-01 00:00:00');
});
