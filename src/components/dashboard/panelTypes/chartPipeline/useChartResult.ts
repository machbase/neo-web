import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { TqlResType } from '@/utils/TQL/TqlResParser';
import { TqlCsvParser } from '@/utils/tqlCsvParser';
import type { ChartMessage } from './chartMessage';
import { clearAsset, seriesResult, type RefreshMode } from './chartRender';
import type { ChartRequestCheck } from './chartRequestSchedule';
import { hasSeriesScript, prepareVisualization, type PreparedCode } from './useVisualizationAssets';
import { mountedCharts } from './chartHandoff';
import { markAssetPending } from './visualizationLease';

export type ChartSink = {
    kind: 'sink';
    type: Exclude<TqlResType, TqlResType.VISUAL>;
    request: number;
    data: any;
};

interface ChartResponse {
    request: number;
    signal: AbortSignal;
    mode: RefreshMode;
    isCurrent: ChartRequestCheck;
    data: any;
    type?: TqlResType;
    onPaint?: () => void;
}

interface Visual {
    data: any;
    request: number;
    prepared?: PreparedCode;
    finish: () => void;
    onPaint?: () => void;
}

type ChartResult =
    | { kind: 'empty' }
    | { kind: 'visual'; visual: Visual }
    | ChartSink
    | { kind: 'error'; message: ChartMessage; nonVisual: boolean };

// A manual refresh failure does not change the last known sink type.
// Text and table panels stay opted out of automatic refresh.
const nonVisual = (result: ChartResult) => result.kind === 'sink' || (result.kind === 'error' && result.nonVisual);

export function useChartResult(root: RefObject<HTMLElement>, onResolveTheme?: (theme?: string) => void, scripts: 'native' | 'inline' = 'native', selection?: object | null) {
    const [result, setResult] = useState<ChartResult>({ kind: 'empty' });
    // React may batch two replies and never mount the first prepared node.
    const pending = useRef<PreparedCode>();
    const authority = useRef(selection);
    useLayoutEffect(() => {
        authority.current = selection;
        return () => {
            pending.current?.discard?.();
            pending.current = undefined;
        };
    }, [selection]);
    const visual = result.kind === 'visual' ? result.visual : undefined;
    const nonVisualRef = useRef(false);
    function commit(next: ChartResult) {
        nonVisualRef.current = nonVisual(next);
        setResult(next);
        onResolveTheme?.(next.kind === 'visual' ? (next.visual.data?.theme ?? 'white') : undefined);
    }

    function clear() {
        pending.current?.discard?.();
        commit({ kind: 'empty' });
    }

    async function accept({ request, signal, mode, isCurrent, data, type, onPaint }: ChartResponse) {
        if (type === undefined && !hasSeriesScript(data)) return false;
        const visualResponse = type === undefined || type === TqlResType.VISUAL;
        // Keep the old React tree, theme and request eligible until a replacement
        // is ready. Only generated series omit the response type.
        let prepared: PreparedCode | undefined;
        const container = root.current;
        const replacingSeries = type === undefined && data?.chartID && container?.dataset.processed &&
            container.dataset.chartRequest !== String(request);
        if ((mode.kind === 'overlap' || replacingSeries) && visualResponse && data) {
            prepared = await prepareVisualization(data, signal, isCurrent, {
                mode: mode.kind,
                inline: scripts === 'inline',
                panel: container,
                generatedRequest: type === undefined ? request : undefined,
                stalledAsset: mode.kind === 'overlap' ? mode.stalledAsset : undefined,
            });
            if (!prepared) return false;
        }
        if (prepared?.candidate) {
            const candidate = prepared.candidate;
            const mount = container && mountedCharts.get(container);
            if (!mount) {
                candidate.discard();
                return false;
            }
            const check: ChartRequestCheck = stage => root.current === container && authority.current === selection && !signal.aborted && isCurrent(stage);
            try {
                if (!mount(candidate, check)) return false;
            } catch {
                candidate.discard();
                return false;
            }
            prepared = { mounted: true, scripts: [] };
        } else if (!isCurrent(visualResponse ? 'response' : 'sink')) {
            prepared?.discard?.();
            return false;
        }
        pending.current?.discard?.();
        pending.current = prepared;
        if (visualResponse && !data) {
            clear();
            return true;
        }
        if (!visualResponse) {
            const content = type === TqlResType.CSV ? TqlCsvParser(data)[0] : data;
            // Stop any tick that fires before React removes the timer.
            if (root.current) root.current.dataset.chartSink = type;
            // Even a byte-identical manual response needs a new mount key.
            commit({ kind: 'sink', request, type, data: content });
            return true;
        }
        // A timer can fire before React commits the visual.
        if (container && (data.chartID || data.geomapID)) markAssetPending(container, request);
        const finish = () => {
            prepared?.discard?.();
            if (pending.current === prepared) pending.current = undefined;
            if (container?.dataset.chartAssetPending === String(request)) clearAsset(container);
        };
        let published = false;
        const publish = async () => {
            if (!container || (await seriesResult(container, signal)) !== 'painted' || published || authority.current !== selection || container.dataset.chartRequest !== String(request)) return;
            published = true;
            onPaint?.();
        };
        commit({ kind: 'visual', visual: { data, request, finish, prepared, onPaint: onPaint && publish } });
        return true;
    }

    function fail(message: ChartMessage) {
        pending.current?.discard?.();
        commit({ kind: 'error', message, nonVisual: nonVisualRef.current });
    }

    function onError(error: unknown) {
        fail({ reason: error instanceof Error ? error.message : String(error) });
    }

    return {
        visual,
        sink: result.kind === 'sink' ? result : undefined,
        error: result.kind === 'error' ? result.message : undefined,
        nonVisual: nonVisual(result),
        accept,
        clear,
        fail,
        onError,
    };
}
