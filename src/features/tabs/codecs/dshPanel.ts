import { generateUUID } from '@/utils';
import { isPlainObject } from '@/components/tagAnalyzer/objectGuards';
import {
    DIFF_LIST, GEOMAP_AGGREGATOR_LIST, LOG_AGGREGATOR_LIST, NAME_VALUE_AGGREGATOR_LIST,
    NAME_VALUE_VIRTUAL_AGG_LIST, TAG_AGGREGATOR_LIST,
} from '@/utils/aggregatorConstants';
import { ChartAxisUnits, findUnitById } from '@/utils/Chart/AxisConstants';
import { AXIS_CHART_TYPES, BLOCK_CHART_TYPES, requireDashboardPanel } from '@/utils/panelValidator';
import { getDefaultTimeFieldColumn } from '@/utils/timeFieldColumns';
import { getVersionByKey } from '@/utils/version/utils';

// CheckDataCompatibility pulls in the variable editor via DashboardQueryParser. Reuse its
// structural validator and apply the same post-validation patches to a private panel copy.
function refreshUnits(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(refreshUnits);
    if (!isPlainObject(value)) return value;
    if (typeof value.id === 'string' && 'outFormat' in value) {
        const unit = findUnitById(value.id);
        return unit ? { ...unit } : value;
    }
    for (const key of Object.keys(value)) value[key] = refreshUnits(value[key]);
    return value;
}

function aggregators(chart: string, table: string, type: string): [readonly string[], string] {
    if (chart === 'Geomap') return [GEOMAP_AGGREGATOR_LIST, 'value'];
    if (chart === 'Pie' || chart === 'Gauge' || chart === 'Liquid fill') {
        return table.includes('V$')
            ? [NAME_VALUE_VIRTUAL_AGG_LIST, 'sum']
            : [NAME_VALUE_AGGREGATOR_LIST, 'last value'];
    }
    const allowed = type === 'tag' ? TAG_AGGREGATOR_LIST : LOG_AGGREGATOR_LIST;
    return [[...allowed, ...DIFF_LIST], 'count'];
}

type ValidatedBlock = {
    table: string;
    type: string;
    customFullTyping: { dirty?: boolean; text?: string };
    useCustom: boolean;
    values: { aggregator: string }[];
    duration?: { from: string; to: string };
    tableInfo?: string[][];
    name: string;
    time: string;
    value: string;
    aggregator: string;
};

function repairBlock(block: ValidatedBlock, chart: string) {
    if (block.table.match(/\{\{.*?\}\}/)) return;
    const full = block.customFullTyping;
    full.dirty ??= full.text?.trim() !== '';
    const [allowed, fallback] = aggregators(chart, block.table, block.type);
    if (block.useCustom) {
        block.values = block.values.map(value =>
            allowed.includes(value.aggregator) ? value : { ...value, aggregator: fallback },
        );
        block.duration ??= { from: '', to: '' };
        return;
    }
    const columns = block.tableInfo;
    if (!block.name || typeof block.name !== 'string') block.name = columns?.[0]?.[0] ?? '';
    if (!block.time || typeof block.time !== 'string') {
        block.time = getDefaultTimeFieldColumn(columns) || (columns?.[1]?.[0] ?? 'TIME');
    }
    if (!block.value || typeof block.value !== 'string') block.value = columns?.[2]?.[0] ?? 'VALUE';
    if (!allowed.includes(block.aggregator)) block.aggregator = fallback;
}

export function repairDshPanel(original: unknown): unknown {
    // Extension settings belong to the package, even when they resemble chart units.
    if (isPlainObject(original) && original.type === 'Extension') {
        if (original.id != null) return original;
        return { ...original, id: generateUUID() };
    }
    try {
        const panel = requireDashboardPanel(structuredClone(original));
        refreshUnits(panel);
        panel.version = getVersionByKey(panel);
        if (AXIS_CHART_TYPES.has(panel.type)) {
            if (panel.xAxisOptions[0]?.type === 'category') panel.xAxisOptions[0].type = 'time';
            for (const axis of panel.xAxisOptions) {
                axis.axisLabel ||= { hideOverlap: true };
                axis.useBlockList ||= [0];
                axis.axisLine ||= { show: true, onZero: false };
                axis.label ||= { ...ChartAxisUnits[0] };
            }
            for (const axis of panel.yAxisOptions) {
                axis.axisLabel ||= { offset: '' };
                axis.axisLine ||= { show: true, onZero: false };
            }
        }
        if (BLOCK_CHART_TYPES.has(panel.type)) {
            for (const block of panel.blockList) repairBlock(block, panel.type);
            for (const transform of panel.transformBlockList) {
                if (!('isVisible' in transform)) transform.isVisible = true;
            }
        }
        return panel;
    } catch {
        // A failed repair may have changed part of the copy. Keep the entire original slot.
        return original;
    }
}
