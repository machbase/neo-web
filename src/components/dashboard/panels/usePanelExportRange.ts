import { BoardClockContext } from '@/dashboardRuntime/boardClockStore';
import { previewFrame, resolvePanelRange, type Range } from '@/dashboardRuntime/panelRange';
import { usePanelTime } from '../extensions/usePanelTime';
import { canExportChart } from '@/utils/dashboardTypes/panelSpecs';
import { useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react';
import { isNumericBaseTimeBlock } from '@/utils/timeFieldColumns';
import type { useDashboardTimeBounds } from '../useDashboardTimeBounds';

type BoardBounds = ReturnType<typeof useDashboardTimeBounds>[0];
type Edges = { start?: unknown; end?: unknown; refresh?: string };
type Panel = {
    id?: string; type: string; blockList?: unknown[];
    timeRange?: Edges; useCustomTime?: boolean;
    distanceRange?: Edges; useCustomDistance?: boolean; boardDistanceRange?: Edges;
};
type ExportWindow = { generation: object; selection: BoardBounds; query?: Range };

export { canExportChart };

// A panel may skip a board tick, or its request may fail. Only an accepted
// chart response moves the export window during automatic refresh.
export function usePanelExportRange(panel: Panel, chartBounds: BoardBounds, enabled: boolean, boardSelection = chartBounds) {
    const clock = useContext(BoardClockContext);
    const track = enabled && canExportChart(panel.type);
    const group = usePanelTime(panel.id, !track || isNumericBaseTimeBlock(panel.blockList?.[0]))?.range ?? null;
    const [current, setCurrent] = useState<ExportWindow>({ generation: {}, selection: undefined });
    // Direct callers have no clock. A refresh updates their chart bounds but
    // must not replace the selection that owns the last successful paint.
    const legacy = boardSelection?.autoRefresh || boardSelection?.refresh ? current.selection : boardSelection;
    const frame = clock?.frame ?? previewFrame(legacy);
    const plan = track ? resolvePanelRange(panel, frame, group, current.query) : undefined;
    const source = plan?.source;
    const selection = !clock && source === 'board' ? legacy : undefined;
    const owner = source === 'board' ? frame.pick?.id : source === 'group' ? group : undefined;
    const fixed = source === 'distance' || source === 'custom' ? plan?.query : null;
    const variables = clock?.key.variables;
    const generation = useMemo(() => ({ id: panel.id, type: panel.type, variables, source, owner, start: fixed?.start, end: fixed?.end }),
        [panel.id, panel.type, variables, source, owner, fixed?.start, fixed?.end]);
    useLayoutEffect(() => {
        setCurrent(previous => previous.generation === generation ? previous : { generation, selection });
    }, [generation, selection]);

    const onQuerySuccess = useCallback((query?: Range) => {
        setCurrent(previous => {
            if (previous.generation !== generation) return previous;
            const last = previous.query;
            if (last?.start === query?.start && last?.end === query?.end &&
                last?.interval?.IntervalType === query?.interval?.IntervalType &&
                last?.interval?.IntervalValue === query?.interval?.IntervalValue) return previous;
            return { ...previous, query };
        });
    }, [generation]);
    if (!plan) return { range: undefined, onQuerySuccess: undefined };
    // Discard the old paint on the very first render of a new selection.
    const same = current.generation === generation;
    const planned = same || !current.query ? plan.exportRange : resolvePanelRange(panel, frame, group).exportRange;
    // A direct caller mounted on an automatic tick has no initial pick.
    const range = planned ?? (!clock && same ? current.query : undefined);
    // A resize or distance change may redraw the old window while Apply is pending.
    const pending = source === 'board' && (clock ? frame.kind !== 'ready' : boardSelection !== chartBounds);
    return { range, onQuerySuccess: pending ? undefined : onQuerySuccess };
}
