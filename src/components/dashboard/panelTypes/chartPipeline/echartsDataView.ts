import type { BarSeriesOption, DataZoomComponentOption, ECharts, PieSeriesOption } from 'echarts';
import { components } from './echartsComponents';

function zoomRanges(chart: ECharts) {
    type Zoom = {
        eachTargetAxis(callback: (dimension: string, index: number) => void): void;
        getAxisModel(dimension: string, index: number): {
            id: string;
            option: { type: string; min?: unknown; max?: unknown };
            getCategories?(): string[];
        } | undefined;
        getRangePropMode?(): ('value' | 'percent')[];
    };
    return components<DataZoomComponentOption, Zoom>(chart, 'dataZoom').map((zoom, dataZoomIndex) => {
        const { id, type, start, end, startValue, endValue } = zoom.option;
        const { zoomLock, filterMode, minSpan, maxSpan, minValueSpan, maxValueSpan } = zoom.option;
        const disabled = 'disabled' in zoom.option && !!zoom.option.disabled;
        // Only explicit bounds and resolved categories identify a target axis.
        // The inferred data extent can change with every refresh.
        const axes: unknown[] = [];
        const targets: string[] = [];
        zoom.eachTargetAxis((dimension, index) => {
            const axis = zoom.getAxisModel(dimension, index);
            targets.push(`${dimension}:${index}`);
            axes.push([dimension, index, axis?.id, axis?.option.type, axis?.option.min, axis?.option.max, axis?.getCategories?.()]);
        });
        // ECharts supplies both values and percentages after layout. Compare
        // and replay each endpoint in the unit that actually controls it.
        const [left, right] = zoom.getRangePropMode?.() ?? [];
        const range = {
            ...(left === 'value' ? { startValue } : { start }),
            ...(right === 'value' ? { endValue } : { end }),
        };
        const key = JSON.stringify([id, type, axes, disabled, !!zoomLock, filterMode, minSpan, maxSpan, minValueSpan, maxValueSpan]);
        return { key, targets, defaults: JSON.stringify(range), dataZoomIndex, range, start, end };
    });
}

function seriesControls(chart: ECharts) {
    type Series = {
        seriesIndex: number;
        coordinateSystem?: { getBaseAxis?(): { type: string; dim: string } };
        getRawData(): {
            count(): number;
            getName(i: number): string;
            getId(i: number): string;
            mapDimension(axis: string): string | undefined;
            get(dimension: string, index: number): number;
        };
    };
    type Continuous = { min: number; max: number; range: number[]; dimension?: number; calculable?: boolean };
    const maps = components<Continuous, { getTargetSeriesIndices(): number[] }>(chart, 'visualMap', 'continuous')
        .map(map => ({ id: map.id, option: map.option, targets: map.getTargetSeriesIndices() }));
    const targets = new Set(maps.flatMap(map => map.targets));
    const items = new Map<number, string>();
    const selections = new Map<string, { id: string; selected: number[] }>();
    for (const series of components<BarSeriesOption | PieSeriesOption, Series>(chart, 'series')) {
        const { type, selectedMode, selectedMap } = series.option;
        const selectable = selectedMode && (type === 'pie' || type === 'bar');
        if (!selectable && !targets.has(series.seriesIndex)) continue;
        // ECharts keys selection by name or ID. Raw indices survive legend filtering.
        const data = series.getRawData();
        // Unnamed bars on continuous axes get positional IDs. Include the actual base
        // coordinate so a sliding window cannot select a new sample by index.
        const base = type === 'bar' ? series.coordinateSystem?.getBaseAxis?.() : undefined;
        const coordinate = base && ['time', 'value', 'log'].includes(base.type) ? data.mapDimension(base.dim) : undefined;
        const names: (string | number)[] = [], selected: number[] = [];
        for (let i = 0; i < data.count(); i++) {
            const name = data.getName(i), id = data.getId(i);
            names.push(name, id);
            if (!name && coordinate != null) names.push(data.get(coordinate, i));
            if (selectable && (selectedMap === 'all' || selectedMap?.[name || id] === true)) selected.push(i);
        }
        const key = JSON.stringify([type, series.id, base?.type, base?.dim, names]);
        items.set(series.seriesIndex, key);
        if (selectable) selections.set(JSON.stringify([key, selectedMode]), { id: series.id, selected });
    }
    const colors = new Map<string, { id: string; range: number[] }>();
    for (const { id, option, targets } of maps) {
        const { min, max, dimension, calculable, range } = option;
        const key = JSON.stringify([id, min, max, dimension, calculable, targets.map(index => items.get(index))]);
        colors.set(key, { id, range: range.slice() });
    }
    return { selections, colors };
}

export function captureDataView(chart: ECharts) {
    return { ranges: zoomRanges(chart), ...seriesControls(chart) };
}

type DataView = ReturnType<typeof captureDataView>;

function zoomBatch(before: DataView, current: DataView, next: DataView) {
    const changed = new Set<number>();
    const batch: DataView['ranges'] = [];
    for (const { dataZoomIndex: i, key, defaults } of next.ranges) {
        const original = before.ranges[i], live = current.ranges[i];
        if (original?.key !== key || live?.key !== key || original.defaults !== defaults) {
            changed.add(i);
        } else if (live.defaults !== defaults && Number.isFinite(live.start) && Number.isFinite(live.end)) {
            batch.push(live);
        }
    }
    if (!batch.length || !changed.size) return batch;
    // ECharts forwards an action to every control linked by a shared axis,
    // including indirect links. A slider could otherwise reapply a disabled zoom.
    for (const i of changed) {
        for (const peer of next.ranges) {
            if (peer.targets.some(axis => next.ranges[i].targets.includes(axis))) changed.add(peer.dataZoomIndex);
        }
    }
    return batch.filter(item => !changed.has(item.dataZoomIndex));
}

export function restoreDataView(chart: ECharts, before: DataView, current: DataView, next: DataView) {
    for (const [key, { id, range }] of current.colors) {
        const original = before.colors.get(key)?.range;
        if (!original || original.join() !== next.colors.get(key)?.range.join() || original.join() === range.join()) continue;
        chart.dispatchAction({ type: 'selectDataRange', visualMapId: id, selected: range }, { silent: true });
    }
    const selections: { id: string; original: number[]; selected: number[] }[] = [];
    for (const [key, { id, selected }] of current.selections) {
        const original = before.selections.get(key)?.selected;
        if (!original || original.join() !== next.selections.get(key)?.selected.join() || original.join() === selected.join()) continue;
        selections.push({ id, original, selected });
    }
    // ECharts resolves select actions against the filtered data. Apply them
    // before restoring user zoom, temporarily expanding any server window
    // that would otherwise translate a hidden item's index to -1.
    const batch = zoomBatch(before, current, next);
    if (selections.length) {
        const series = components<unknown, { getData(): { indexOfRawIndex(index: number): number } }>(chart, 'series');
        const hidden = ({ id, original, selected }: typeof selections[number]) => {
            const data = series.find(item => item.id === id)?.getData();
            return !data || [...original, ...selected].some(index => data.indexOfRawIndex(index) < 0);
        };
        const windows = selections.some(hidden) ? next.ranges.filter(({ start, end }) =>
            Number.isFinite(start) && Number.isFinite(end) && (start !== 0 || end !== 100)) : [];
        if (windows.length) {
            chart.dispatchAction({ type: 'dataZoom', batch: windows.map(({ dataZoomIndex }) => ({ dataZoomIndex, start: 0, end: 100 })) }, { silent: true });
            for (const window of windows) if (!batch.some(item => item.dataZoomIndex === window.dataZoomIndex)) batch.push(window);
        }
        for (const change of selections) {
            if (hidden(change)) continue;
            const { id, original, selected } = change;
            if (original.length) chart.dispatchAction({ type: 'unselect', seriesId: id, dataIndex: original }, { silent: true });
            if (selected.length) chart.dispatchAction({ type: 'select', seriesId: id, dataIndex: selected }, { silent: true });
        }
    }
    if (batch.length) {
        const windows = batch.map(({ dataZoomIndex, range }) => ({ dataZoomIndex, ...range }));
        chart.dispatchAction({ type: 'dataZoom', batch: windows }, { silent: true });
    }
}
