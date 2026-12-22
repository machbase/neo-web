import { useCallback, useState } from 'react';
import { readMetrics } from '@/api/repository/systemStatus';
import { windowOf, type Period } from './metricSeries';
import { usePolled } from './usePolled';

const EVERY = 60_000;

/** The server's metrics of the picked period, read again each minute while they are looked at. `aNames` must be stable. */
export function useMetrics(aActive: boolean, aNames: readonly string[]) {
    const [sPeriod, setPeriod] = useState<Period>('1h');
    /** What a zoomed or picked period goes back to. */
    const [sPreset, setPreset] = useState<Period>('1h');
    const [sIsAuto, setAuto] = useState(true);
    const read = useCallback(() => readMetrics(aNames, windowOf(sPeriod, Date.now())), [aNames, sPeriod]);
    const sPolled = usePolled(read, { active: aActive, every: sIsAuto ? EVERY : null });

    const pick = useCallback((aPeriod: Period) => {
        setPeriod(aPeriod);
        if (typeof aPeriod === 'string') setPreset(aPeriod);
    }, []);
    const reset = useCallback(() => setPeriod(sPreset), [sPreset]);
    return { ...sPolled, period: sPeriod, pick, reset, auto: sIsAuto, setAuto };
}

export type MetricsState = ReturnType<typeof useMetrics>;
