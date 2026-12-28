import { GAP_FACTOR, HOUR_STEP_SECONDS, type TagHour, type TagStat, type TagStatsRead } from '@/api/repository/collectHealth';
import type { Point } from '../monitor/metricSeries';

// Which tags are on time (#1610): how long ago each last had a reading, against how often it should.

export type TagState = 'ok' | 'late' | 'stopped';
export type StateFilter = TagState | 'all';

export const LATE_AFTER = 2;
export const STOPPED_AFTER = 5;

export interface TagHealth extends TagStat {
    state: TagState;
    /** The reading it is judged by. */
    last: number;
    /** Ms since then. Negative: every time that is known of the tag is ahead of the server's clock. */
    age: number;
}

/**
 * The newest time stamped on a row, which past data being loaded does not move. A row stamped ahead of the server's clock
 * would hide a tag that stopped, so then it is the row written last that counts.
 */
const lastReading = ({ newest, written }: TagStat, aNow: number) => (newest > aNow && written <= aNow ? written : newest);

const RANK: Readonly<Record<TagState, number>> = { stopped: 0, late: 1, ok: 2 };

/** A clock a little ahead of the server's is not a wrong one. */
const AHEAD = 60_000;

/** The worst first, and the longest silent first among those. */
export const judgeTags = ({ tags, now }: TagStatsRead, aExpectedMs: number): TagHealth[] =>
    tags
        .map((aTag): TagHealth => {
            const last = lastReading(aTag, now);
            const age = now - last;
            const state = age >= STOPPED_AFTER * aExpectedMs ? 'stopped' : age >= LATE_AFTER * aExpectedMs || age < -AHEAD ? 'late' : 'ok';
            return { ...aTag, state, last, age };
        })
        .sort((a, b) => RANK[a.state] - RANK[b.state] || Number(b.age < -AHEAD) - Number(a.age < -AHEAD) || b.age - a.age || a.tag.localeCompare(b.tag));

export const isAhead = ({ age }: TagHealth) => age < -AHEAD;

export const countStates = (aTags: readonly TagHealth[]): Record<StateFilter, number> => {
    const sCounts = { all: aTags.length, ok: 0, late: 0, stopped: 0 };
    for (const { state } of aTags) sCounts[state] += 1;
    return sCounts;
};

export const searchTags = (aTags: readonly TagHealth[], aSearch: string) => {
    const sWanted = aSearch.trim().toLowerCase();
    return sWanted ? aTags.filter(({ tag }) => tag.toLowerCase().includes(sWanted)) : [...aTags];
};

/** The line of the hour, broken where rows are missing. */
export const hourPoints = ({ buckets, intervals }: TagHour): Point[] => {
    const sBreak = Math.max((intervals?.usual ?? 0) * GAP_FACTOR, HOUR_STEP_SECONDS * 1000 * 2);
    return buckets.flatMap(({ first, average, min, max, rows }, i) => {
        const sPoint: Point = { at: first, value: average, ...(rows > 1 && min !== null && max !== null ? { low: min, high: max } : {}) };
        const sBefore = buckets[i - 1]?.last;
        return sBefore !== undefined && first - sBefore > sBreak ? [{ at: (sBefore + first) / 2, value: null }, sPoint] : [sPoint];
    });
};

/** The intervals of the hour, with the silence at its start and at its end, which no two rows stand around. */
export const hourIntervals = ({ from, to, buckets, intervals }: TagHour, aFirst: number) => {
    if (!intervals) return undefined;
    const sEnds = [to - buckets.at(-1)!.last, aFirst < from ? buckets[0].first - from : 0];
    return {
        usual: intervals.usual,
        longest: Math.max(intervals.longest, ...sEnds),
        gaps: intervals.gaps + sEnds.filter((aEnd) => aEnd > intervals.usual * GAP_FACTOR).length,
    };
};
