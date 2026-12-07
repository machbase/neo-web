import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { ExtensionPanelTime } from '@/extensions/types';
import { generateUUID } from '@/utils';
import { useLatest } from '../useLatest';

const pageId = generateUUID();
let nextRequest = 0;

/** Neo names the generated JS asset after chartID. Give every run its own file, including across tabs. */
export function chartRequestOptions(request: number) {
    const id = `dashboard-${pageId}-${request}`;
    // A chartJSCode before chartOption runs before Neo's own echarts.init and setOption.
    return `chartID('${id}'),
        chartJSCode({ if (document.getElementById('${id}')?.closest('[data-chart-request]')?.dataset.chartRequest !== '${request}') return; })`;
}

/** Neo also uses the map ID as a JavaScript variable name. */
export const geomapRequestId = (request: number) => 'dashboard_' + pageId.replaceAll('-', '_') + '_' + request;

export function useChartAssets(root: RefObject<HTMLElement>) {
    const [visual, setVisual] = useState<{ data: any; request: number; finish: () => void }>();
    function setChartData(data?: any, request?: number) {
        if (!data || request === undefined) {
            setVisual(undefined);
            return;
        }
        // Mark the download before React commits the response. A tick can occur between the two.
        const container = root.current;
        if (container && (data.chartID || data.geomapID)) container.dataset.chartAssetPending = String(request);
        const finish = () => {
            if (container?.dataset.chartAssetPending === String(request)) delete container.dataset.chartAssetPending;
        };
        setVisual({ data, request, finish });
    }

    return { visual, setChartData };
}

export function useChartRequest<Args extends unknown[]>(
    root: RefObject<HTMLElement>,
    range: ExtensionPanelTime['range'],
    enabled: boolean,
    fetchChart: (isCurrent: () => boolean, request: number, ...args: Args) => Promise<void>,
    onError: (error: unknown) => void,
) {
    const [loading, setLoading] = useState(false);
    const currentRange = useLatest(range);
    const pending = useRef(false);
    useLayoutEffect(() => {
        const element = root.current;
        return () => {
            if (element) {
                delete element.dataset.chartRequest;
                delete element.dataset.chartAssetPending;
            }
            pending.current = false;
        };
    }, [root, range]);

    const latestFetch = useLatest(async (...args: Args) => {
        const element = root.current;
        if (!element || !enabled || currentRange.current !== range) return;
        // The series script runs outside React, after the chart configuration has arrived.
        const request = ++nextRequest;
        delete element.dataset.chartAssetPending;
        element.dataset.chartRequest = String(request);
        const isCurrent = () => element.dataset.chartRequest === String(request) && currentRange.current === range;
        pending.current = true;
        try {
            setLoading(true);
            await fetchChart(isCurrent, request, ...args);
        } catch (error) {
            if (isCurrent()) onError(error);
        } finally {
            if (isCurrent()) {
                pending.current = false;
                setLoading(false);
            }
        }
    });
    const periodicFetch = useLatest((...args: Args) => {
        const data = root.current?.dataset;
        if (pending.current || data?.chartAssetPending || (data?.chartSeriesPending && data.chartSeriesPending === data.chartRequest)) return;
        return latestFetch.current(...args);
    });
    return { loading, latestFetch, periodicFetch };
}
