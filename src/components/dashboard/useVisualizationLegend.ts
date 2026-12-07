import { useLayoutEffect, useRef } from 'react';
import type { ECharts } from 'echarts';

type Selection = Record<string, boolean>;
interface Legend {
    option: { selected?: Selection };
    getData(): { get(key: 'name'): string }[];
}

function legends(chart: ECharts): Legend[] {
    // ECharts resolves the actual legend entries here, including implicit pie/funnel slice names.
    const model = (chart as unknown as { getModel?(): { queryComponents(query: { mainType: string }): Legend[] } | undefined }).getModel?.();
    return model?.queryComponents({ mainType: 'legend' }) ?? [];
}

export function useVisualizationLegend(kind: string | undefined) {
    const selection = useRef<Selection>();
    const panel = useRef<string>();
    const detach = useRef<() => void>();
    useLayoutEffect(() => () => {
        detach.current?.();
        detach.current = undefined;
    }, [kind]);

    function capture(chart: ECharts | undefined) {
        if (!chart) return;
        const selected = Object.assign({}, ...legends(chart).map(legend => legend.option.selected));
        if (Object.keys(selected).length) selection.current = selected;
    }

    function begin(panelId?: string) {
        detach.current?.();
        detach.current = undefined;
        const samePanel = panel.current === panelId;
        panel.current = panelId;
        if (!samePanel) selection.current = undefined;
        return samePanel;
    }

    function attach(chart: ECharts | undefined, isCurrent: () => boolean) {
        if (!chart) return;
        const restore = (finished: boolean) => {
            const stored = selection.current;
            if (!stored || !isCurrent()) {
                chart.off('finished', onFinished);
                return;
            }
            const matched: Selection = {};
            let hasNames = false;
            let changed = false;
            const entries = legends(chart).map(legend => {
                const selected: Selection = {};
                for (const entry of legend.getData()) {
                    const name = entry.get('name');
                    hasNames = true;
                    if (!Object.prototype.hasOwnProperty.call(stored, name)) continue;
                    matched[name] = stored[name];
                    if ((legend.option.selected?.[name] !== false) !== stored[name]) {
                        selected[name] = stored[name];
                        changed = true;
                    }
                }
                return { selected };
            });
            // Generated dashboard scripts can populate series in several asynchronous passes.
            const root = chart.getDom().closest<HTMLElement>('[data-chart-request]');
            if (finished && hasNames && !root?.dataset.chartSeriesPending) {
                selection.current = Object.keys(matched).length ? matched : undefined;
                chart.off('finished', onFinished);
            }
            if (changed) chart.setOption({ legend: entries } as unknown as Parameters<ECharts['setOption']>[0]);
        };
        const onFinished = () => restore(true);
        const onToggle = (event: unknown) => {
            const selected = (event as { selected?: Selection }).selected;
            if (selected) selection.current = { ...selected };
        };
        chart.on('legendselectchanged', onToggle);
        if (selection.current) {
            chart.on('finished', onFinished);
            restore(false);
        }
        detach.current = () => {
            if (chart.isDisposed()) return;
            chart.off('legendselectchanged', onToggle);
            chart.off('finished', onFinished);
        };
    }

    return { begin, capture, attach };
}
