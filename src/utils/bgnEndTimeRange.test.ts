import { absoluteTimeMilliseconds, subtractTime, timeMinMaxConverter } from './bgnEndTimeRange';
import { TqlChartParser } from './DashboardTqlChartParser';
import { formatTimeValue, isTimeRangeOutOfOrder, setUnitTime, shiftTimeRangeBounds } from './dashboardUtil';
import { TIME_RANGE } from './timeRangePresets';

const now = new Date(2024, 2, 31, 12, 0, 0, 839).getTime();
const data = Object.freeze({ min: 0, max: new Date(2024, 1, 29, 12, 0, 0, 163).getTime() });

beforeEach(() => { jest.useFakeTimers({ now }); });
afterEach(() => { jest.useRealTimers(); });

test.each([
    ['0.5h', 1_800_000], ['1.25m', 75_000], ['.125s', 125], ['0.5ms', 0.5],
    ['0.5d', 43_200_000], ['250ms', 250], ['2 hours', 7_200_000],
] as const)('keeps the full %s offset on both clocks and in the legacy ns entry point', (offset, duration) => {
    expect(timeMinMaxConverter(`now-${offset}`, 'now', data)).toEqual({ min: now - duration, max: now });
    expect(timeMinMaxConverter(`last-${offset}`, 'last', data)).toEqual({ min: data.max - duration, max: data.max });
    expect(setUnitTime(`now-${offset}`)).toBe(now - duration);
    expect(subtractTime(12_345_000_000, `last-${offset}`)).toBe(12_345 - duration);
});

test('keeps calendar months distinct from minutes and clips leap days', () => {
    expect(setUnitTime('now-1M')).toBe(new Date(2024, 1, 29, 12, 0, 0, 839).getTime());
    expect(timeMinMaxConverter('last-1y', 'last-1m', data)).toEqual({
        min: new Date(2023, 1, 28, 12, 0, 0, 163).getTime(), max: data.max - 60_000,
    });
    expect(setUnitTime('last-1M')).toBe(setUnitTime('now-1M'));
});

test('mixed edges keep their own clock, including a latest timestamp of zero', () => {
    expect(timeMinMaxConverter('last-1.5s', 'now', data)).toEqual({ min: data.max - 1500, max: now });
    expect(timeMinMaxConverter('now-1h', 'last', { min: -1, max: 0 })).toEqual({ min: now - 3_600_000, max: 0 });
    expect(timeMinMaxConverter(0, 'last-250ms', data)).toEqual({ min: 0, max: data.max - 250 });
    expect(timeMinMaxConverter('2024-02-01 12:15', 'last', data)).toEqual({ min: new Date(2024, 1, 1, 12, 15).getTime(), max: data.max });
    expect(timeMinMaxConverter('', '', data)).toEqual(data);
});

test('dates, numbers and explicit milliseconds keep their precision', () => {
    expect(setUnitTime('2026-09-21T12:00:01.163Z')).toBe(1789992001163);
    expect(setUnitTime('2024-02-29 12:00:00.163')).toBe(data.max);
    expect(timeMinMaxConverter('1789992001163.125', '1789992001163.25ms', data)).toEqual({ min: 1789992001163.125, max: 1789992001163.25 });
    expect(timeMinMaxConverter(-0.125, '1e-7ms', data)).toEqual({ min: -0.125, max: 1e-7 });
    expect(shiftTimeRangeBounds('now-0.5h', 'now', 'r')).toEqual({ start: now - 900_000, end: now + 900_000 });
});

test('TQL file parameters and template variables resolve the same input before formatting', () => {
    const chart = { path: 'range.tql', params: [
        { name: '$from_ms', value: 'f' }, { name: '{{to_ms}}', value: 't' }, { name: '$to_s', value: 'seconds' },
    ] };
    const url = (start: string, end: string) => TqlChartParser(chart, { start, end, exactMilliseconds: true }, { IntervalType: 'sec', IntervalValue: 1 }, []);
    expect(url('now-0.5h', 'now')).toBe(`range.tql?f=${now - 1_800_000}&t=${now}&seconds=${Math.floor(now / 1000)}`);
    expect(url('1970-01-01T00:00:01.125Z', '1456.5ms')).toBe('range.tql?f=1125&t=1456.5&seconds=1');
});

test('the order check still leaves data-dependent, empty and plus ranges to the caller', () => {
    for (const { value: [start, end] } of TIME_RANGE.flat()) {
        expect(isTimeRangeOutOfOrder(start, end)).toBe(false);
        expect(timeMinMaxConverter(start, end, data)?.min).toBeLessThan(end === 'now' ? now : data.max);
    }
    expect(isTimeRangeOutOfOrder('last', 'last-1h')).toBe(false);
    expect(isTimeRangeOutOfOrder('', 'now')).toBe(false);
    expect(isTimeRangeOutOfOrder('now+1h', 'now')).toBe(false);
    expect(timeMinMaxConverter('now-0.5h', 'now+1h', data)).toEqual({ min: now - 1_800_000, max: now + 3_600_000 });
    expect(isTimeRangeOutOfOrder('now-0.5h', 'now-30m')).toBe(true);
    expect(isTimeRangeOutOfOrder('now-0.5h', 'now-30m', { allowEqual: true })).toBe(false);
});

test.each(['unknown-5m', 'now-1oops', '2024-02-31', '', null, undefined])('an invalid or absent edge %p falls back to the clock', value => {
    expect(setUnitTime(value)).toBe(now);
});

describe('legacy dashboard dates', () => {
    test.each([[], { date: 2 }, { value: 1 }, { year: 2026, years: null }, { year: 2026.5 }, [2026, 12, 1], [2026, 1, 29], new Date(NaN)].map(value => ({ value })))('rejects invalid date %#', ({ value }) => {
        expect(absoluteTimeMilliseconds(value)).toBeUndefined();
        expect(() => formatTimeValue(value as any)).toThrow(TypeError);
    });
    test.each([[2026, 1, 1], { year: 2026, month: 1 }, new Date(2026, 1, 1), '2026/02/01'].map(value => ({ value })))('uses the same date for display and SQL %#', ({ value }) => {
        expect(absoluteTimeMilliseconds(value)).toBe(new Date(2026, 1, 1).getTime());
        expect(formatTimeValue(value as any, 'YYYY-MM-DD')).toBe('2026-02-01');
    });
});
