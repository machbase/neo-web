import { useInsertionEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ChartRequestSchedule, type ChartRequestCheck } from './chartRequestSchedule';
import type { RefreshMode } from './chartRender';
import { useLatest } from '@/hooks/useLatest';

export type { ChartRequestCheck } from './chartRequestSchedule';

export function useChartRequest<Args extends unknown[]>(
    root: RefObject<HTMLElement>,
    range: object | null,
    enabled: boolean,
    fetchChart: (isCurrent: ChartRequestCheck, request: number, signal: AbortSignal, mode: RefreshMode, ...args: Args) => Promise<void>,
    onError: (error: unknown) => void,
) {
    const [loading, setLoading] = useState(false);
    const schedule = useRef<ChartRequestSchedule>();
    const currentRange = useLatest(range);
    useLayoutEffect(() => {
        if (root.current && !schedule.current) {
            schedule.current = new ChartRequestSchedule(root.current);
            setLoading(false);
        }
    }, [root, range]);
    // Revoke the old selection even when the next one is not queryable.
    // Insertion cleanup runs on real removal, not StrictMode layout replay.
    useInsertionEffect(() => {
        return () => {
            schedule.current?.dispose();
            schedule.current = undefined;
        };
    }, [root, range]);

    const start = (periodic: boolean, ...args: Args) => {
        const active = schedule.current;
        if (!enabled || !active || currentRange.current !== range) return;
        const attempt = active.start(periodic);
        if (!attempt) return;
        const isCurrent: ChartRequestCheck = stage => {
            if (!active.check(attempt, stage)) return false;
            // Show the slow query's result even if a retry is still pending.
            if (stage) setLoading(false);
            return true;
        };
        return (async () => {
            try {
                setLoading(true);
                await fetchChart(isCurrent, attempt.id, attempt.controller.signal, attempt.mode, ...args);
            } catch (error) {
                if (isCurrent('failure')) onError(error);
            } finally {
                if (active.finish(attempt)) setLoading(false);
            }
        })();
    };
    const run = async (periodic: boolean, ...args: Args) => start(periodic, ...args);
    const latestFetch = useLatest((...args: Args) => run(false, ...args));
    const periodicFetch = useLatest((...args: Args) => run(true, ...args));
    return { loading, start, latestFetch, periodicFetch };
}
