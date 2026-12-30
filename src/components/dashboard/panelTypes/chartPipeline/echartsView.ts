import type { ECharts, GeoComponentOption, GraphSeriesOption, MapSeriesOption, TimelineComponentOption } from 'echarts';
import { components, legends } from './echartsComponents';
import { captureDataView, restoreDataView } from './echartsDataView';

type View = { id: string } & Pick<GraphSeriesOption, 'zoom' | 'center'>;

// Pan and zoom can belong to a graph, a standalone map series or a shared geo component.
function roamViews(chart: ECharts) {
    const views = new Map<string, { defaults: string; target: 'series' | 'geo'; view: View }>();
    function add(type: 'graph' | 'map' | 'geo', id: string, option: GraphSeriesOption | MapSeriesOption | GeoComponentOption) {
        const { roam, zoom, center, scaleLimit } = option;
        if (!roam) return;
        const key = JSON.stringify([type, id, 'map' in option ? option.map : undefined]);
        views.set(key, { defaults: JSON.stringify([roam, zoom, center, scaleLimit]), target: type === 'geo' ? 'geo' : 'series',
            view: { id, zoom, center: center?.slice() } });
    }
    for (const { id, option } of components<GraphSeriesOption>(chart, 'series', 'graph')) {
        if (!option.coordinateSystem || option.coordinateSystem === 'view') add('graph', id, option);
    }
    for (const { id, option } of components<MapSeriesOption>(chart, 'series', 'map')) {
        if (option.geoIndex == null) add('map', id, option);
    }
    for (const { id, option } of components<GeoComponentOption>(chart, 'geo')) add('geo', id, option);
    return views;
}

function timelineFrame(chart: ECharts) {
    const timeline = components<TimelineComponentOption>(chart, 'timeline')[0];
    if (!timeline) return;
    const { axisType, currentIndex, data } = timeline.option;
    return { key: JSON.stringify([timeline.id, axisType, data]), currentIndex };
}

function legendPages(chart: ECharts) {
    const pages = new Map<string, { id: string; index: number }>();
    for (const legend of legends(chart, 'scroll')) {
        const names = legend.getData().map(entry => entry.get('name'));
        pages.set(JSON.stringify([legend.id, names]), { id: legend.id, index: legend.option.scrollDataIndex ?? 0 });
    }
    return pages;
}

export function chartView(chart: ECharts) {
    return { views: roamViews(chart), frame: timelineFrame(chart), pages: legendPages(chart), data: captureDataView(chart) };
}

export type ChartView = ReturnType<typeof chartView>;

export function restoreView(chart: ECharts, before: ChartView, current: ChartView, next: ChartView) {
    const frame = current.frame;
    if (frame && frame.key === before.frame?.key && frame.key === next.frame?.key &&
        before.frame.currentIndex === next.frame.currentIndex && frame.currentIndex !== before.frame.currentIndex &&
        Number.isInteger(frame.currentIndex)) {
        chart.dispatchAction({ type: 'timelineChange', currentIndex: frame.currentIndex }, { silent: true });
    }
    // A frame can set its own controls. Comparing those to another frame's
    // defaults would treat the timeline change itself as a manual adjustment.
    if (frame?.key !== before.frame?.key || frame?.key !== next.frame?.key ||
        frame?.currentIndex !== before.frame?.currentIndex || frame?.currentIndex !== next.frame?.currentIndex) return;
    const patch: { series?: View[]; geo?: View[] } = {};
    for (const [key, { target, defaults, view }] of current.views) {
        const original = before.views.get(key);
        if (original && original.defaults === next.views.get(key)?.defaults && original.defaults !== defaults) {
            (patch[target] ??= []).push(view);
        }
    }
    if (patch.series || patch.geo) chart.setOption(patch);
    for (const [key, { id, index }] of current.pages) {
        const original = before.pages.get(key);
        if (original && original.index === next.pages.get(key)?.index && original.index !== index) {
            chart.dispatchAction({ type: 'legendScroll', legendId: id, scrollDataIndex: index }, { silent: true });
        }
    }
    restoreDataView(chart, before.data, current.data, next.data);
}
