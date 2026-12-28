import { barPoints, findPauses, linePoints, MINUTE, summarize, windowOf, type Metrics } from './metricSeries';

const T = 1_797_900_000_000 - (1_797_900_000_000 % (60 * MINUTE));
const bucket = (aMinute: number, aValue: number, aCount = 1) => ({ at: T + aMinute * MINUTE, sum: aValue * aCount, min: aValue, max: aValue, count: aCount });
const metrics = (aFields: Partial<Metrics>): Metrics => ({
    status: 'ok',
    window: { from: T, to: T + 9 * MINUTE, stepMinutes: 1 },
    buckets: {},
    recent: {},
    ...aFields,
});
// recorded in minutes 0 to 2 and 7 to 9; requests only in minutes 1 and 8
const M = metrics({
    buckets: { 'ps:cpu_percent': [0, 1, 2, 7, 8, 9].map((aMinute) => bucket(aMinute, 50)), 'http:count': [bucket(1, 30), bucket(8, 60)] },
    recent: { 'ps:cpu_percent': [{ time: T + 9 * MINUTE, value: 50 }], 'http:count': [] },
});

describe('metric series', () => {
    it('draws zero where the server recorded a minute without requests, and a break where it recorded nothing', () => {
        expect(linePoints(M, 'http:count', 'rate').map(({ value }) => value)).toEqual([0, 30, 0, null, null, null, null, 0, 60, 0]);
        expect(linePoints(M, 'ps:cpu_percent', 'level').map(({ value }) => value)).toEqual([50, 50, 50, null, null, null, null, 50, 50, 50]);
    });

    it('averages a count over the minutes of the step that were recorded', () => {
        const sStepped = metrics({
            window: { from: T, to: T + 4 * MINUTE, stepMinutes: 5 },
            buckets: { 'ps:cpu_percent': [bucket(0, 50, 5)], 'http:count': [bucket(0, 30, 2)] },
        });
        expect(linePoints(sStepped, 'http:count', 'rate')).toEqual([{ at: T, value: 12, low: 0, high: 30 }]);
    });

    it('adds counts up in wider bars', () => {
        const sStepped = metrics({
            window: { from: T, to: T + 11 * MINUTE, stepMinutes: 2 },
            buckets: { 'ps:cpu_percent': [bucket(0, 1), bucket(6, 1)], 'http:status_5xx': [bucket(2, 3), bucket(4, 4)] },
        });
        expect(barPoints(sStepped, 'http:status_5xx').map(({ value }) => value)).toEqual([7, 0]);
    });

    it('sums up a count over the recorded minutes, with zero for the latest one without rows', () => {
        expect(summarize(M, 'http:count', true)).toEqual({ now: 0, average: 15, lowest: 30, highest: 60, total: 90, lastAt: T + 8 * MINUTE });
        expect(summarize(M, 'ps:cpu_percent', false)).toMatchObject({ now: 50, average: 50, highest: 50 });
        expect(summarize(metrics({}), 'ps:cpu_percent', false)).toMatchObject({ now: undefined, average: undefined });
    });

    it('finds the stretch the server recorded nothing in', () => {
        expect(findPauses(M)).toEqual([{ from: T + 3 * MINUTE, to: T + 7 * MINUTE }]);
    });

    it('reads longer periods in wider steps, from a whole one', () => {
        const sNow = T + 7 * MINUTE + 1234;
        expect(windowOf('1h', sNow)).toEqual({ from: T - 52 * MINUTE, to: sNow, stepMinutes: 1 });
        expect(windowOf('7d', sNow).stepMinutes).toBe(30);
        expect(windowOf({ from: T + 1000, to: T + 60 * MINUTE }, sNow)).toMatchObject({ from: T, to: T + 60 * MINUTE });
    });
});
