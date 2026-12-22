import type { QueryRun } from '@/api/repository/queryHistory';
import {
    countDays,
    countStatuses,
    dateRuns,
    formatDay,
    formatDuration,
    formatSize,
    groupByDay,
    inPeriod,
    lastDays,
    maskedNote,
    matchRuns,
    runSteps,
    sortRuns,
    timePosition,
} from './historyModel';

const NOW = new Date(2026, 11, 22, 14, 20).getTime();
const at = (aDaysAgo: number, aHour = 10) => new Date(2026, 11, 22 - aDaysAgo, aHour).getTime();
const run = (aFields: Partial<QueryRun>): QueryRun => ({
    id: 'r',
    sql: 'SELECT 1',
    masked: false,
    status: 'completed',
    error: '',
    plan: false,
    at: NOW,
    elapsedMs: 10,
    file: '',
    database: '',
    zone: '',
    partial: false,
    bytes: 0,
    ...aFields,
});
const DAYS = lastDays(NOW);
const RUNS = dateRuns(
    [
        run({ id: 'ahead', at: at(-1, 1) }),
        run({ id: 'today', at: at(0), status: 'failed', error: 'Table VIBRATON does not exist.', file: 'trend.sql' }),
        run({ id: 'late', at: at(1, 23), status: 'cancelled', sql: 'SELECT *\n  FROM VIBRATION' }),
        run({ id: 'week', at: at(6, 0) }),
        run({ id: 'before', at: at(7, 23) }),
        run({ id: 'first', at: at(13, 0) }),
        run({ id: 'old', at: at(14, 23) }),
    ],
    DAYS,
);
const ids = (aRuns: readonly QueryRun[]) => aRuns.map((aRun) => aRun.id);

it('has the last 14 local days, ending today, and names them', () => {
    expect(DAYS).toHaveLength(14);
    expect(DAYS[13]).toBe(new Date(2026, 11, 22).getTime());
    expect(DAYS[0]).toBe(new Date(2026, 11, 9).getTime());
    expect([DAYS[13], DAYS[12], DAYS[0]].map((aDay) => formatDay(aDay, DAYS))).toEqual(['Today', 'Yesterday', 'Dec 9']);
});

it('puts a run ahead of this clock in today and leaves out what is before the first bar', () => {
    expect(ids(RUNS)).toEqual(['ahead', 'today', 'late', 'week', 'before', 'first']);
    expect(RUNS[0].day).toBe(DAYS[13]);
});

it('counts each day by how the runs ended, and the bars add up to the list', () => {
    const sCounts = countDays(RUNS, DAYS);
    expect(sCounts[13]).toEqual({ day: DAYS[13], all: 2, completed: 1, failed: 1, cancelled: 0 });
    expect(sCounts[12]).toMatchObject({ all: 1, cancelled: 1 });
    expect(sCounts[5]).toMatchObject({ all: 0 });
    expect(sCounts.reduce((aSum, aDay) => aSum + aDay.all, 0)).toBe(RUNS.length);
    expect(countStatuses(RUNS)).toEqual({ all: 6, completed: 4, failed: 1, cancelled: 1 });
});

it('narrows to a period, today included in the 7 days', () => {
    expect(ids(inPeriod(RUNS, '14d', DAYS))).toHaveLength(6);
    expect(ids(inPeriod(RUNS, '7d', DAYS))).toEqual(['ahead', 'today', 'late', 'week']);
    expect(ids(inPeriod(RUNS, DAYS[12], DAYS))).toEqual(['late']);
});

it('searches the SQL as it is shown, the file and the error, with the status', () => {
    expect(ids(matchRuns(RUNS, 'all', ' * from vibration '))).toEqual(['late']);
    expect(ids(matchRuns(RUNS, 'all', 'TREND'))).toEqual(['today']);
    expect(ids(matchRuns(RUNS, 'all', 'vibraton'))).toEqual(['today']);
    expect(ids(matchRuns(RUNS, 'completed', 'vibraton'))).toEqual([]);
    expect(ids(matchRuns(RUNS, 'cancelled', ''))).toEqual(['late']);
});

it('groups the runs by day in their order', () => {
    expect(groupByDay(RUNS).map((aGroup) => [aGroup.day, ids(aGroup.runs)])).toEqual([
        [DAYS[13], ['ahead', 'today']],
        [DAYS[12], ['late']],
        [DAYS[7], ['week']],
        [DAYS[6], ['before']],
        [DAYS[0], ['first']],
    ]);
});

describe('where the time went', () => {
    const durations = (aFields: Partial<QueryRun>) => runSteps(run(aFields)).map((aStep) => aStep.duration);

    it('is the time between the offsets, and adds up to the whole', () => {
        expect(runSteps(run({ elapsedMs: 38, connectedMs: 3, readyMs: 12, firstRowMs: 30 }))).toEqual([
            { label: 'Connect', start: 0, duration: 3 },
            { label: 'Prepare', start: 3, duration: 9 },
            { label: 'First row', start: 12, duration: 18 },
            { label: 'Remaining', start: 30, duration: 8 },
        ]);
    });

    it('ends in the step a failed or cancelled run did not finish', () => {
        expect(durations({ status: 'failed', elapsedMs: 4, connectedMs: 3 })).toEqual([3, 1]);
        expect(durations({ status: 'cancelled', elapsedMs: 30200, connectedMs: 3, readyMs: 17 })).toEqual([3, 14, 30183]);
    });

    it('has no such step for a statement with no result set or no rows', () => {
        expect(durations({ elapsedMs: 9, connectedMs: 2 })).toEqual([2, 7]);
        expect(durations({ elapsedMs: 9, connectedMs: 2, readyMs: 5 })).toEqual([2, 3, 4]);
    });

    it('is not known when it never connected', () => {
        expect(durations({ status: 'failed' })).toEqual([]);
    });
});

it('says what of the SQL was not saved', () => {
    expect(maskedNote(run({ sql: 'SELECT ?' }))).toBe(''); // the statement's own bind mark
    expect(maskedNote(run({ sql: 'SELECT ?', masked: true }))).toMatch(/^1 value is saved as \?/);
    expect(maskedNote(run({ sql: 'A = ? AND B = ?', masked: true }))).toMatch(/^2 values are saved as \?/);
    expect(maskedNote(run({ sql: 'SELECT A', masked: true }))).toBe('Comments are not saved.');
    expect(maskedNote(run({ sql: 'SELECT A…', masked: true }))).toMatch(/end of this long SQL/);
    expect(maskedNote(run({ sql: '', masked: true }))).toBe('The text of this SQL was not saved.');
});

it('writes times and sizes short', () => {
    expect([0.42, 8, 112.4, 999.9, 30200].map(formatDuration)).toEqual(['0.4 ms', '8 ms', '112 ms', '1.0 s', '30.2 s']);
    expect([312, 1843, 2_400_000].map(formatSize)).toEqual(['312 B', '1.8 KB', '2.4 MB']);
});

it('puts the slowest first when asked, and leaves the newest order as it came', () => {
    const sRuns = dateRuns([run({ id: 'a', elapsedMs: 5 }), run({ id: 'b', elapsedMs: 90 }), run({ id: 'c', elapsedMs: 5 })], DAYS);
    expect(ids(sortRuns(sRuns, 'slowest'))).toEqual(['b', 'a', 'c']);
    expect(ids(sortRuns(sRuns, 'newest'))).toEqual(['a', 'b', 'c']);
});

it('places a time on the scale, within it', () => {
    expect([0.2, 1, 60_000, 900_000].map(timePosition)).toEqual([0, 0, 100, 100]);
    expect(timePosition(1000)).toBeCloseTo(62.8, 1);
});
