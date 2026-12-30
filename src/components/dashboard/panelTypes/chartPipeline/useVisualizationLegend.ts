import { useCallback, useRef } from 'react';
import type { ECharts } from 'echarts';
import { legends } from './echartsComponents';

type Selection = Record<string, boolean>;
type LegendChange = { name?: string; selected?: Selection };
type LegendAction = LegendChange & { batch?: LegendChange[] };

function applyLegendAction(previous: Selection | undefined, event: LegendAction, namedOnly: boolean) {
    // Each event includes the whole legend, even when the user only
    // changed one entry. In a batch each event is an intermediate state.
    let choices: Selection | undefined;
    for (const { name, selected } of event.batch ?? [event]) {
        if (!selected) continue;
        if (namedOnly && name !== undefined && typeof selected[name] === 'boolean') {
            choices ??= { ...previous };
            choices[name] = selected[name];
        } else {
            // Single-choice legends and "all" / "inverse" affect every entry.
            choices = { ...selected };
        }
    }
    return choices ?? previous;
}

export function useVisualizationLegend(kind: string | undefined) {
    const selection = useRef<Selection>();
    const detach = useRef<() => void>();
    const clear = useCallback(() => {
        detach.current?.();
        detach.current = undefined;
        selection.current = undefined;
    }, []);

    function begin(samePanel: boolean, chart: ECharts | undefined) {
        detach.current?.();
        detach.current = undefined;
        if (!samePanel) {
            selection.current = undefined;
            return;
        }
        // A TQL script can change its own defaults on each response. Only
        // carry the choices recorded by the legend action handlers below.
        if (!chart || kind === 'tql') return;
        const selected = Object.assign({}, ...legends(chart).map(legend => legend.option.selected));
        if (Object.keys(selected).length) selection.current = selected;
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
            const namedOnly = kind === 'tql' && !legends(chart).some(item => item.option.selectedMode === 'single');
            selection.current = applyLegendAction(selection.current, event as LegendAction, namedOnly);
        };
        const onRestore = () => {
            selection.current = undefined;
            chart.off('finished', onFinished);
        };
        const actions = ['legendselectchanged', 'legendselected', 'legendunselected', 'legendselectall', 'legendinverseselect'];
        detach.current = () => {
            if (chart.isDisposed()) return;
            chart.off('restore', onRestore);
            for (const action of actions) chart.off(action, onToggle);
            chart.off('finished', onFinished);
        };
        chart.on('restore', onRestore);
        for (const action of actions) chart.on(action, onToggle);
        if (selection.current) {
            chart.on('finished', onFinished);
            restore(false);
        }
    }

    function preserve() {
        const prior = { detach: detach.current, selection: selection.current };
        detach.current = undefined;
        return {
            commit: () => prior.detach?.(),
            rollback() {
                detach.current?.();
                detach.current = prior.detach;
                selection.current = prior.selection;
            },
        };
    }

    return { begin, attach, preserve, clear };
}
