import {
    AGGREGATOR_TYPE, DIFF_LIST, SEPARATE_DIFF, GEOMAP_AGGREGATOR_LIST, LOG_AGGREGATOR_LIST, NAME_VALUE_AGGREGATOR_LIST,
    NAME_VALUE_VIRTUAL_AGG_LIST, TAG_AGGREGATOR_LIST,
} from '../aggregatorConstants';

export type DataKind = 'TIME_VALUE' | 'NAME_VALUE';
type Spec = {
    family: 'series' | 'geomap' | 'text' | 'tql' | 'extension';
    code: string | null;
    dataKind: DataKind | null;
    blocks: boolean;
    syncController: boolean;
    repairAxes: boolean;
    transformOrder: number | null;
    exportable: boolean;
};

const series = { family: 'series', blocks: true, syncController: false, repairAxes: true, exportable: true } as const;
const time = { ...series, dataKind: 'TIME_VALUE' } as const;
const named = { ...series, dataKind: 'NAME_VALUE' } as const;
const standalone = { blocks: false, syncController: false, repairAxes: false, exportable: false, transformOrder: null } as const;

// Object order is the chart picker order. The transform picker historically used a different order.
export const PANEL_SPECS = {
    Line: { ...time, code: 'line', transformOrder: 0 },
    Bar: { ...time, code: 'bar', transformOrder: 1 },
    Scatter: { ...time, code: 'scatter', transformOrder: 2 },
    'Adv scatter': { ...time, code: 'advScatter', transformOrder: 4 },
    Gauge: { ...named, code: 'gauge', transformOrder: 6 },
    Pie: { ...named, code: 'pie', transformOrder: 3 },
    'Liquid fill': { ...named, code: 'liquidFill', transformOrder: 5 },
    Text: { ...time, family: 'text', code: 'text', exportable: false, transformOrder: 7 },
    Geomap: { ...time, family: 'geomap', code: 'geomap', exportable: false, transformOrder: null },
    'Tql chart': { ...standalone, family: 'tql', code: 'tql', dataKind: 'TIME_VALUE' },
    Extension: { ...standalone, family: 'extension', code: null, dataKind: null },
} as const satisfies Record<string, Spec>;

export type StoredPanelType = keyof typeof PANEL_SPECS;
export type PanelSpec = (typeof PANEL_SPECS)[StoredPanelType];
export type PanelFamily = PanelSpec['family'];
export const STORED_PANEL_TYPES = Object.keys(PANEL_SPECS) as StoredPanelType[];
const entries = Object.entries(PANEL_SPECS);
const keys = (accept: (spec: PanelSpec) => boolean) => entries.filter(([, spec]) => accept(spec)).map(([key]) => key);

export const BLOCK_CHART_TYPES = new Set(keys(spec => spec.blocks));
export const AXIS_CHART_TYPES = new Set(keys(spec => spec.repairAxes));
export const ChartTypeList = entries.flatMap(([key, spec]) => spec.code ? [{ key, value: spec.code }] : []);
export const ALLOWED_TRX_CHART_TYPE = Object.values(PANEL_SPECS)
    .filter((spec): spec is Extract<PanelSpec, { transformOrder: number }> => spec.transformOrder !== null)
    .sort((a, b) => a.transformOrder - b.transformOrder).map(spec => spec.code);
export const TAG_INDEPENDENT_PANEL_TYPES = keys(spec => spec.family === 'tql');
export const EXPORTABLE_PANEL_TYPES = new Set(keys(spec => spec.exportable));
export const canExportChart = (type: string) => EXPORTABLE_PANEL_TYPES.has(type);

export function panelSpec(type: string): PanelSpec | undefined {
    return Object.prototype.hasOwnProperty.call(PANEL_SPECS, type) ? PANEL_SPECS[type as StoredPanelType] : undefined;
}

export const familyOf = (type: string) => panelSpec(type)?.family;
export const dataKind = (code: string): DataKind => Object.values(PANEL_SPECS).find(spec => spec.code === code)?.dataKind ?? 'TIME_VALUE';

// Only for a newly created panel. Repairs and extension panels retain their own grid dimensions.
export function createWidth(type: string, polar = false): 7 | 17 | undefined {
    if (type === 'Tql') return 7;
    const spec = panelSpec(type);
    if (!spec?.dataKind) return;
    return spec.dataKind === 'TIME_VALUE' && !(spec.code === 'bar' && polar) ? 17 : 7;
}

export interface BlockFacts {
    table: 'tag' | 'other' | 'stat' | 'variable' | 'unknown';
    isX?: boolean;
    typed?: boolean;
    custom?: boolean;
}

export function resolveBlockRule(spec: PanelSpec, facts: BlockFacts) {
    const advanced = spec.code === 'advScatter';
    const colorEnabled = spec.family !== 'text' && !(advanced && facts.isX);
    const fullTyping = spec.code === 'line' || spec.code === 'bar';
    const rule = (allowed: readonly string[], fallback: string) => ({
        allowed, fallback, colorEnabled, fullTyping, statView: spec.dataKind === 'NAME_VALUE',
    });
    if (spec.family === 'geomap') return rule(GEOMAP_AGGREGATOR_LIST, 'value');
    if (spec.dataKind === 'NAME_VALUE') return facts.table === 'stat'
        ? rule(NAME_VALUE_VIRTUAL_AGG_LIST, 'sum')
        : rule(NAME_VALUE_AGGREGATOR_LIST, AGGREGATOR_TYPE.LAST);
    const base = facts.table === 'tag' ? TAG_AGGREGATOR_LIST : LOG_AGGREGATOR_LIST;
    const allowed = SEPARATE_DIFF ? base : [...base, ...DIFF_LIST];
    return advanced ? rule(allowed.filter(value => value !== 'value'), 'avg') : rule(allowed, 'count');
}
