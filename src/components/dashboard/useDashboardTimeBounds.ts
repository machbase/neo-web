import { useRef, useState } from 'react';
import { timeMinMaxConverter } from '@/utils/bgnEndTimeRange';
import { setUnitTime } from '@/utils/dashboardUtil';

type Bounds = { min: number; max: number; refresh?: boolean; autoRefresh?: boolean };

/** All three board surfaces resolve the picker against data bounds. A slow older query
 * must never replace a newer user selection, while periodic auto-refresh yields only
 * while the latest active request is still pending (never blocked by a superseded request
 * and never cancelling a manual Refresh). */
export function useDashboardTimeBounds() {
    const [bounds, setBounds] = useState<Bounds>();
    const request = useRef(0);
    const pendingVersion = useRef<number | null>(null);

    async function resolve(start: string | number, end: string | number, data: Promise<Bounds>, flag?: 'refresh' | 'autoRefresh') {
        if (flag === 'autoRefresh' && pendingVersion.current === request.current) {
            void data.catch(() => {});
            return false;
        }
        const version = flag === 'autoRefresh' ? request.current : ++request.current;
        pendingVersion.current = version;
        try {
            const extent = await data;
            if (request.current !== version) return false;
            const result = timeMinMaxConverter(start, end, extent) ?? { min: setUnitTime(start), max: setUnitTime(end) };
            setBounds(flag ? { ...result, [flag]: true } : result);
            return true;
        } finally {
            if (pendingVersion.current === version) pendingVersion.current = null;
        }
    }
    return [bounds, resolve] as const;
}
