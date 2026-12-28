import { usualInterval, type HourBucket, type TagHour } from '@/api/repository/collectHealth';
import { countStates, hourIntervals, hourPoints, isAhead, judgeTags } from './tagHealth';
import { flowEvents } from './flowEvents';
import { MINUTE } from '../monitor/metricSeries';

jest.mock('@/api/repository/api', () => ({}));

const NOW = 1_797_900_000_000;
const stat = (tag: string, aNewestAge: number, aWrittenAge = aNewestAge) => ({ tag, rows: 1, first: 0, newest: NOW - aNewestAge, written: NOW - aWrittenAge });
const judge = (aExpected: number, ...aTags: ReturnType<typeof stat>[]) => judgeTags({ tags: aTags, now: NOW }, aExpected);

describe('tag health', () => {
    it('is late from 2 times the expected interval and stopped from 5 times, the worst first', () => {
        const sTags = judge(1000, stat('fine', 1999), stat('late', 2000), stat('later', 4999), stat('stopped', 5000));
        expect(sTags.map(({ tag, state }) => [tag, state])).toEqual([
            ['stopped', 'stopped'],
            ['later', 'late'],
            ['late', 'late'],
            ['fine', 'ok'],
        ]);
        expect(countStates(sTags)).toEqual({ all: 4, ok: 1, late: 2, stopped: 1 });
    });

    it('goes by the newest time while past data is being loaded', () => {
        expect(judge(1000, stat('a', 100, 86_400_000))[0]).toMatchObject({ state: 'ok', age: 100 });
    });

    it('goes by the row written last when a row is stamped ahead of the server clock', () => {
        expect(judge(1000, stat('a', -3_600_000, 9000))[0]).toMatchObject({ state: 'stopped', age: 9000 });
        const [sTag] = judge(1000, stat('b', -3_600_000));
        expect(sTag.state).toBe('late');
        expect(isAhead(sTag)).toBe(true);
    });
});

const bucket = (aFirst: number, aLast: number, rows: number): HourBucket => ({ first: aFirst, last: aLast, rows, average: 1, min: 0, max: 2 });

describe('the last hour of a tag', () => {
    it('finds the usual interval within steps, or from step to step', () => {
        expect(usualInterval([bucket(0, 14_000, 15), bucket(15_000, 29_000, 15)])).toBe(1000);
        expect(usualInterval([bucket(0, 0, 1), bucket(60_000, 60_000, 1), bucket(120_000, 120_000, 1)])).toBe(60_000);
        expect(usualInterval([bucket(0, 0, 1)])).toBeUndefined();
    });

    const sHour: TagHour = {
        from: 0,
        to: 300_000,
        buckets: [bucket(100_000, 114_000, 15), bucket(115_000, 129_000, 15), bucket(200_000, 214_000, 15)],
        intervals: { usual: 1000, longest: 71_000, gaps: 1 },
    };

    it('counts the silence at its start and end as gaps too', () => {
        expect(hourIntervals(sHour, -5)).toEqual({ usual: 1000, longest: 100_000, gaps: 3 });
        // the tag began within the hour: nothing was missing before it
        expect(hourIntervals(sHour, 100_000)).toEqual({ usual: 1000, longest: 86_000, gaps: 2 });
    });

    it('breaks the line where rows are missing', () => {
        expect(hourPoints(sHour).map(({ value }) => value)).toEqual([1, 1, null, 1]);
    });
});

it('lists append errors of neighbouring minutes as one, with the pauses, newest first', () => {
    const error = (aMinute: number, sum: number) => ({ at: aMinute * MINUTE, sum, min: 0, max: sum, count: 1 });
    const sWindow = { from: 0, to: 60 * MINUTE, stepMinutes: 1 };
    const sEvents = flowEvents([error(1, 2), error(2, 1), error(3, 0), error(9, 1)], [{ from: 4 * MINUTE, to: 8 * MINUTE }], sWindow);
    expect(sEvents.map(({ kind, count }) => `${kind} ${count}`)).toEqual(['errors 1', 'pause 0', 'errors 3']);
});
