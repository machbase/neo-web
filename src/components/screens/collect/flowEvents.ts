import type { MetricBucket, MetricWindow } from '@/api/repository/systemStatus';
import { MINUTE, type Pause } from '../monitor/metricSeries';

export interface FlowEvent {
    at: number;
    kind: 'errors' | 'pause';
    /** How long it went on (ms). */
    span: number;
    /** Append errors; none for a pause. */
    count: number;
}

/** Append errors, those of neighbouring steps as one, and the stretches without metrics. Newest first. */
export const flowEvents = (aErrors: readonly MetricBucket[], aPauses: readonly Pause[], { stepMinutes }: MetricWindow): FlowEvent[] => {
    const sStep = stepMinutes * MINUTE;
    const sRuns: { from: number; to: number; count: number }[] = [];
    for (const { at, sum } of aErrors) {
        if (!sum) continue;
        const sLast = sRuns.at(-1);
        if (sLast?.to === at) {
            sLast.to = at + sStep;
            sLast.count += sum;
        } else sRuns.push({ from: at, to: at + sStep, count: sum });
    }
    return [
        ...sRuns.map(({ from, to, count }) => ({
            at: from,
            kind: 'errors' as const,
            span: to - from,
            count,
        })),
        ...aPauses.map(({ from, to }) => ({
            at: from,
            kind: 'pause' as const,
            span: to - from,
            count: 0,
        })),
    ].sort((a, b) => b.at - a.at);
};
