import { useCallback, useLayoutEffect, useRef } from 'react';
import { chartView, restoreView, type ChartView } from './echartsView';
import { getEcharts } from '@/plugin/echartsRuntime';
import type { ExecuteVisualCode } from './useVisualizationAssets';
import { useVisualizationLegend } from './useVisualizationLegend';
import { useLatest } from '@/hooks/useLatest';
import { handoff, mountedCharts, type Mount } from './chartHandoff';
import { activateChartRender, adoptSeries, releaseSeries } from './chartRender';
import { RenderAttempt } from './attempt';
import type { PreparedCode } from './useVisualizationAssets';
import { VisualizationTarget } from './visualizationTarget';

const chartFor = (element: HTMLElement) => getEcharts()?.getInstanceByDom(element);

interface ChartDraw {
    target: VisualizationTarget;
    panelId?: string;
    panel?: HTMLElement;
    request?: number;
    defaults?: ChartView;
}

export function useVisualizationChart(kind: 'tql' | 'builtIn' | undefined, loop: boolean,
    panelRef?: React.RefObject<HTMLElement>, hostRef?: React.RefObject<HTMLElement>, currentId?: string, request?: number) {
    const view = useRef<ChartDraw>();
    const legend = useVisualizationLegend(kind);
    const clearLegend = legend.clear;
    const retire = useCallback((draw: ChartDraw | undefined) => {
        if (!draw || view.current !== draw) return;
        view.current = undefined;
        const { panel, target, request } = draw;
        clearLegend();
        if (panel) releaseSeries(panel, target.element, request);
        if (!target.drawing) chartFor(target.element)?.dispose();
        target.retire();
    }, [clearLegend]);
    useLayoutEffect(() => () => retire(view.current), [kind, retire]);
    const lastRequest = useRef(request);
    useLayoutEffect(() => {
        const prior = lastRequest.current;
        lastRequest.current = request;
        const draw = view.current;
        if (request === undefined && prior !== undefined && draw?.request === prior) retire(draw);
    }, [request, retire]);

    const binding = useLatest({ currentId, legend, loop });
    useLayoutEffect(() => {
        const host = hostRef?.current;
        // Child layout effects run before the parent div's React ref attaches.
        const panel = panelRef && (panelRef.current ?? host?.closest<HTMLElement>('.chart-form'));
        if (!panel || !host || kind !== 'builtIn') return;
        const mount: Mount = (candidate, check) => {
            const { currentId, legend, loop } = binding.current;
            const previous = view.current;
            const { target } = candidate;
            const draw: ChartDraw = { target, panel, panelId: currentId, request: candidate.attempt.request };
            let transaction: ReturnType<typeof legend.preserve> | undefined;
            return handoff({
                panel, host, candidate, check, previous: previous?.target,
                label: panel.querySelector('.text-panel-value'),
                current: () => view.current === previous && hostRef?.current === host,
                bind() {
                    const chart = chartFor(target.element);
                    const prior = previous && !previous.target.drawing ? chartFor(previous.target.element) : undefined;
                    const same = !!previous && previous.panelId === currentId;
                    transaction = legend.preserve();
                    legend.begin(same, prior);
                    if (!chart) return;
                    target.followPanel(panel, (width, height) => {
                        if (chart.getWidth() !== width || chart.getHeight() !== height) chart.resize({ width, height });
                    });
                    if (loop) {
                        draw.defaults = chartView(chart);
                        if (same && previous?.defaults && prior) restoreView(chart, previous.defaults, chartView(prior), draw.defaults);
                    }
                    legend.attach(chart, () => target.element.parentElement === host && (view.current === previous || view.current === draw));
                },
                commit() {
                    view.current = draw;
                    transaction?.commit();
                },
                restore: () => transaction?.rollback(),
            });
        };
        mountedCharts.set(panel, mount);
        return () => { if (mountedCharts.get(panel) === mount) mountedCharts.delete(panel); };
    }, [binding, panelRef, hostRef, kind]);

    return async (
        host: HTMLElement,
        next: HTMLElement,
        reuseBuiltIn: boolean,
        panelId: string | undefined,
        prepare: (element: HTMLElement, reused: boolean) => void,
        execute: ExecuteVisualCode,
        isCurrent: () => boolean,
        panel?: HTMLElement,
        prepared?: PreparedCode,
        generatedRequest?: number,
    ) => {
        const previous = view.current;
        const priorTarget = previous?.target;
        // A manual refresh changes the panel ID. Timers can change the
        // generated chart ID, so only use that ID in standalone previews.
        const samePanel = !!previous && previous.panelId === panelId && (!!panelId || kind !== 'tql' || priorTarget?.id === next.id);
        const priorChart = priorTarget && !priorTarget.drawing ? chartFor(priorTarget.element) : undefined;
        legend.begin(samePanel, priorChart);
        const defaults = previous?.defaults;
        const current = loop && samePanel && defaults && priorChart ? chartView(priorChart) : undefined;

        const reuse = !prepared && samePanel && kind === 'builtIn' && priorTarget?.element.parentElement === host &&
            !priorTarget.drawing && (reuseBuiltIn || priorTarget.id === next.id);
        const element = reuse ? priorTarget.element : next;
        if (!reuse) priorChart?.dispose();
        priorTarget?.retire(reuse);
        // Staged series can enter the host only through the synchronous handoff above.
        const target = new VisualizationTarget(host, element, next.id, 'chart');
        const attempt = generatedRequest !== undefined && !prepared ? new RenderAttempt(generatedRequest) : undefined;
        if (attempt && panel) {
            activateChartRender(element, attempt.request);
            Object.assign(element, { chartAttempt: attempt });
            adoptSeries(panel, element);
            const mirror = () => {
                if (panel.dataset.chartRequest !== String(attempt.request)) return;
                panel.dataset.chartSeriesResult = element.dataset.chartSeriesResult;
                attempt.bindText(panel.querySelector('.text-panel-value'));
            };
            element.addEventListener('chart-series-result', mirror, { once: true });
        }
        const draw: ChartDraw = { target, panel, panelId, request: generatedRequest };
        view.current = draw;
        let ready = false;
        try {
            prepare(element, reuse);
            await execute();
            if (attempt && !attempt.invoked) {
                if (isCurrent()) throw new Error('Chart script did not start exactly once.');
                return;
            }
            const chart = chartFor(element);
            if (chart && view.current === draw && isCurrent()) {
                target.followPanel(panel, (width, height) => {
                    if (chart.getWidth() !== width || chart.getHeight() !== height) chart.resize({ width, height });
                });
                // Keep defaults even when refresh starts off. The first timer tick
                // needs them to distinguish a user's changes from new TQL defaults.
                if (kind === 'tql' || loop) {
                    draw.defaults = chartView(chart);
                    if (!reuse && defaults && current) restoreView(chart, defaults, current, draw.defaults);
                }
                // A retry can be downloading while this chart still receives series.
                legend.attach(chart, () => view.current === draw);
            }
            ready = true;
        } finally {
            if (view.current?.target.element !== element) chartFor(element)?.dispose();
            target.finish(ready);
            if (!ready && attempt && view.current === draw) {
                view.current = undefined;
                if (panel) releaseSeries(panel, element, generatedRequest);
                try { chartFor(element)?.dispose(); } finally { target.retire(false); }
            }
        }
    };
}
