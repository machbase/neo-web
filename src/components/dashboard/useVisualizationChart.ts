import { useLayoutEffect, useRef } from 'react';
import { getEcharts } from '@/plugin/echartsRuntime';
import type { ExecuteVisualCode } from './useVisualizationAssets';
import { useVisualizationLegend } from './useVisualizationLegend';
import { VisualizationTarget } from './visualizationTarget';

const chartFor = (element: HTMLElement) => getEcharts()?.getInstanceByDom(element);

export function useVisualizationChart(kind: 'tql' | 'builtIn' | undefined) {
    const view = useRef<VisualizationTarget>();
    const legend = useVisualizationLegend(kind);
    useLayoutEffect(() => () => {
        const previous = view.current;
        view.current = undefined;
        if (!previous) return;
        if (!previous.drawing) chartFor(previous.element)?.dispose();
        previous.retire();
    }, [kind]);

    return async (
        host: HTMLElement,
        next: HTMLElement,
        reuseBuiltIn: boolean,
        panelId: string | undefined,
        prepare: (element: HTMLElement, reused: boolean) => void,
        execute: ExecuteVisualCode,
        isCurrent: () => boolean,
        panel?: HTMLElement,
    ) => {
        const previous = view.current;
        // The board generates a new panel ID for each manual refresh. Its timers and time arrows keep the ID.
        const samePanel = legend.begin(panelId);
        const reuse = samePanel && kind === 'builtIn' && previous?.element.parentElement === host && !previous.drawing && (reuseBuiltIn || previous.id === next.id);
        const element = reuse ? previous.element : next;
        if (previous) {
            if (!previous.drawing) {
                const chart = chartFor(previous.element);
                if (samePanel) legend.capture(chart);
                if (!reuse) chart?.dispose();
            }
            previous.retire(reuse);
        }
        const target = new VisualizationTarget(host, element, next.id, 'chart');
        view.current = target;
        let ready = false;
        try {
            prepare(element, reuse);
            await execute();
            ready = true;
            const chart = chartFor(element);
            if (chart && view.current === target && isCurrent()) {
                target.followPanel(panel, (width, height) => {
                    if (chart.getWidth() !== width || chart.getHeight() !== height) chart.resize({ width, height });
                });
                legend.attach(chart, isCurrent);
            }
        } finally {
            if (view.current !== target) chartFor(element)?.dispose();
            target.finish(ready);
        }
    };
}
