import { RECORDED, type MetricBucket, type MetricsRead, type MetricWindow } from '@/api/repository/systemStatus';

// From the rows of `_NEO_STATZ` to what the monitoring screens draw (#1610).

export const PRESETS = [
    { value: '1h', label: '1h', minutes: 60 },
    { value: '6h', label: '6h', minutes: 360 },
    { value: '24h', label: '24h', minutes: 1440 },
    { value: '7d', label: '7d', minutes: 10080 },
] as const;

export type Preset = (typeof PRESETS)[number]['value'];
/** One of the presets, which end now, or a period of its own. */
export type Period = Preset | { from: number; to: number };

export const MINUTE = 60_000;

const stepOf = (aMinutes: number) => (aMinutes <= 90 ? 1 : aMinutes <= 400 ? 2 : aMinutes <= 1500 ? 5 : 30);
/** Counts are added up over wider steps than lines are drawn in, so a bar stays wide enough to see. */
const BAR_STEPS: Readonly<Record<number, number>> = { 1: 1, 2: 6, 5: 20, 30: 120 };
export const barStep = ({ stepMinutes }: MetricWindow) => BAR_STEPS[stepMinutes];

export const windowOf = (aPeriod: Period, aNow: number): MetricWindow => {
    const sPreset = PRESETS.find(({ value }) => value === aPeriod);
    const { from, to } = sPreset ? { from: aNow - sPreset.minutes * MINUTE, to: aNow } : (aPeriod as { from: number; to: number });
    const stepMinutes = stepOf((to - from) / MINUTE);
    const sStep = stepMinutes * MINUTE;
    // whole steps, so the first point is as full as the others
    return { from: sPreset ? Math.floor(from / sStep) * sStep + sStep : Math.floor(from / sStep) * sStep, to, stepMinutes };
};

export interface Point {
    at: number;
    /** Null: not recorded. */
    value: number | null;
    low?: number;
    high?: number;
}

export type Metrics = Extract<MetricsRead, { status: 'ok' }>;

export type MetricKind =
    /** A level: the average of the step. */
    | 'level'
    /** A count written each minute, or left out when it was zero: the average per minute. */
    | 'rate'
    /** The highest of the step. */
    | 'peak';

const times = ({ from, to }: MetricWindow, aStepMinutes: number) => {
    const sTimes: number[] = [];
    for (let sAt = from; sAt <= to; sAt += aStepMinutes * MINUTE) sTimes.push(sAt);
    return sTimes;
};
const byTime = (aBuckets: readonly MetricBucket[] = []) => new Map(aBuckets.map((aBucket) => [aBucket.at, aBucket]));

/** One line: a point for each step, null where the server recorded nothing. */
export const linePoints = ({ buckets, window }: Metrics, aName: string, aKind: MetricKind, aScale = 1): Point[] => {
    const sRecorded = byTime(buckets[RECORDED]);
    const sRows = byTime(buckets[aName]);
    return times(window, window.stepMinutes).map((at) => {
        const sRow = sRows.get(at);
        const sMinutes = Math.max(sRecorded.get(at)?.count ?? 0, sRow?.count ?? 0);
        if (aKind === 'rate') {
            if (!sMinutes) return { at, value: null };
            const sLow = sRow && sRow.count === sMinutes ? sRow.min : 0;
            return {
                at,
                value: ((sRow?.sum ?? 0) / sMinutes) * aScale,
                ...(window.stepMinutes > 1 ? { low: sLow * aScale, high: (sRow?.max ?? 0) * aScale } : {}),
            };
        }
        if (!sRow) return { at, value: null };
        if (aKind === 'peak') return { at, value: sRow.max * aScale };
        return { at, value: (sRow.sum / sRow.count) * aScale, ...(window.stepMinutes > 1 ? { low: sRow.min * aScale, high: sRow.max * aScale } : {}) };
    });
};

/** Bars: how many in each wider step. */
export const barPoints = ({ buckets, window }: Metrics, aName: string): Point[] => {
    const sStep = barStep(window) * MINUTE;
    const sPoints = times(window, barStep(window)).map((at): Point => ({ at, value: null }));
    const add = (aBuckets: readonly MetricBucket[] = [], aCounts: boolean) => {
        for (const { at, sum } of aBuckets) {
            const sPoint = sPoints[Math.floor((at - window.from) / sStep)];
            if (sPoint) sPoint.value = (sPoint.value ?? 0) + (aCounts ? sum : 0);
        }
    };
    add(buckets[RECORDED], false);
    add(buckets[aName], true);
    return sPoints;
};

export interface MetricSummary {
    /** The latest minute; undefined when it was not recorded, or is a while ago. */
    now?: number;
    average?: number;
    lowest?: number;
    highest?: number;
    total: number;
    /** When it was last more than zero. */
    lastAt?: number;
}

export const summarize = ({ buckets, recent }: Metrics, aName: string, aIsCount: boolean, aScale = 1): MetricSummary => {
    const sRows = buckets[aName] ?? [];
    const sMinutes = Math.max(
        (buckets[RECORDED] ?? []).reduce((aSum, { count }) => aSum + count, 0),
        sRows.reduce((aSum, { count }) => aSum + count, 0),
    );
    const sTotal = sRows.reduce((aSum, { sum }) => aSum + sum, 0);
    const sLatest = recent[RECORDED]?.at(-1)?.time;
    const sNow = recent[aName]?.find(({ time }) => time === sLatest)?.value ?? (aIsCount && sLatest ? 0 : undefined);
    const sCount = aIsCount ? sMinutes : sRows.reduce((aSum, { count }) => aSum + count, 0);
    return {
        now: sNow === undefined ? undefined : sNow * aScale,
        average: sCount ? (sTotal / sCount) * aScale : undefined,
        lowest: sRows.length ? Math.min(...sRows.map(({ min }) => min)) * aScale : undefined,
        highest: sRows.length ? Math.max(...sRows.map(({ max }) => max)) * aScale : aIsCount && sMinutes ? 0 : undefined,
        total: sTotal,
        lastAt: sRows.filter(({ max }) => max > 0).at(-1)?.at,
    };
};

export interface Pause {
    from: number;
    to: number;
}

/** Stretches in which the server wrote no metrics at all, between two in which it did. */
export const findPauses = ({ buckets, window }: Metrics, aAtLeast = 3): Pause[] => {
    const sStep = window.stepMinutes * MINUTE;
    const sRecorded = buckets[RECORDED] ?? [];
    return sRecorded
        .slice(1)
        .map(({ at }, i) => ({ from: sRecorded[i].at + sStep, to: at }))
        .filter(({ from, to }) => to - from >= aAtLeast * MINUTE);
};

/** The server writes once a minute: later than this, it has stopped. */
export const STALE_MS = 3 * MINUTE;
