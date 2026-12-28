import type { ECharts } from 'echarts';

// Read just the controls. getOption() would copy every series on each refresh.
export function components<T, Methods = unknown>(chart: ECharts, mainType: string, subType?: string) {
    type Model = { queryComponents(query: { mainType: string; subType?: string }): ({ id: string; option: T } & Methods)[] };
    const model = (chart as unknown as { getModel?(): Model | undefined }).getModel?.();
    // ECharts treats a present subType, even undefined, as a filter.
    return model?.queryComponents(subType ? { mainType, subType } : { mainType }) ?? [];
}

// The model supplies implicit pie and funnel slice names too.
export function legends(chart: ECharts, subType?: 'scroll') {
    type Legend = { selected?: Record<string, boolean>; selectedMode?: boolean | string; scrollDataIndex?: number };
    type Entries = { getData(): { get(key: 'name'): string }[] };
    return components<Legend, Entries>(chart, 'legend', subType);
}
