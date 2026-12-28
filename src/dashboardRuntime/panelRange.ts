import type { Bounds, ClockFrame, Edge } from './boardClock';
import { absoluteTimeMilliseconds } from '@/utils/bgnEndTimeRange';
import { isDistanceEdgeSet, parseDistanceValue } from '@/utils/distanceRange';
import { isNumericBaseTimeBlock } from '@/utils/timeFieldColumns';

export type Range = Readonly<{ start: number; end: number; interval?: { IntervalType: string; IntervalValue: number | '' } }>;

export function withPaintedInterval(range: Range | null, painted?: Range | null) {
    return range && painted?.interval && range.start === painted.start && range.end === painted.end
        ? { ...range, interval: painted.interval } : range;
}
export type QueryRange = Readonly<{ start: Edge; end: Edge }>;
export type PanelRange = Readonly<{
    axis: 'time' | 'distance';
    source: 'board' | 'group' | 'custom' | 'distance';
    query: QueryRange | null;
    exportRange: Range | null;
    readyPickId?: object;
    publish: object | null;
}>;

const pair = ({ min, max }: Bounds) => ({ start: min, end: max });

// A plan can ask for an extent even before a concrete export window exists.
// A board selection may also be exportable before it is queryable (preview).
export function resolvePanelRange(p: any, frame: ClockFrame, group: Range | null, painted?: Range | null): PanelRange {
    if (p.type !== 'Tql chart' && isNumericBaseTimeBlock(p.blockList?.[0])) {
        const custom = p.useCustomDistance ? p.distanceRange : undefined;
        const edge = (name: 'start' | 'end') => isDistanceEdgeSet(custom?.[name]) ? custom[name] : p.boardDistanceRange?.[name] ?? '';
        const query = { start: edge('start'), end: edge('end') };
        const start = parseDistanceValue(query.start);
        const end = parseDistanceValue(query.end);
        return {
            source: 'distance', axis: 'distance', query, publish: p.distanceRange ?? p,
            exportRange: start !== null && end !== null ? withPaintedInterval({ start, end }, painted) : painted ?? null,
        };
    }
    if (group) return { source: 'group', axis: 'time', query: group, exportRange: withPaintedInterval(group, painted), publish: group };
    if (p.useCustomTime) {
        const query = p.timeRange;
        const start = absoluteTimeMilliseconds(query?.start);
        const end = absoluteTimeMilliseconds(query?.end);
        return {
            source: 'custom', axis: 'time', query, publish: query,
            exportRange: start !== undefined && end !== undefined ? withPaintedInterval({ start, end }, painted) : painted ?? null,
        };
    }
    if (frame.kind !== 'ready') {
        return { source: 'board', axis: 'time', query: null, exportRange: frame.pick ? pair(frame.pick.seed) : null, publish: null };
    }
    return {
        source: 'board', axis: 'time', query: pair(frame.shown), readyPickId: frame.pick.id,
        exportRange: painted ?? pair(frame.pick.seed), publish: frame.pick.id,
    };
}

// Standalone chart previews already receive resolved bounds from the editor.
export function previewFrame(bounds?: Bounds, pending = false): ClockFrame {
    const base = { at: 0, floor: 0 };
    return !bounds || pending ? { ...base, kind: 'blocked' }
        : { ...base, kind: 'ready', shown: bounds, pick: { id: bounds, seed: bounds } };
}
