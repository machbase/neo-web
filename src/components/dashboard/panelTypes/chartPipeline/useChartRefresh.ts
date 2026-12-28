import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { usePanelTick } from '../../panels/panelTimer';
import { calcRefreshTime } from '@/utils/dashboardUtil';
import { boardTimeSourceKey } from '@/utils/dashboardTimeMinMax';
import { BoardClockContext } from '@/dashboardRuntime/boardClockStore';
import { BoardTimeSourcePending } from '@/dashboardRuntime/boardContext';
import { previewFrame, resolvePanelRange, type Range } from '@/dashboardRuntime/panelRange';
import { decidePanelTrigger, type TriggerSnapshot } from '@/dashboardRuntime/panelTrigger';
import type { Bounds } from '@/dashboardRuntime/boardClock';
import type { usePanelRollup } from '@/dashboardRuntime/boardStartup';

const PARENT_WIDTH_DEBOUNCE_MS = 150;

export interface ChartFetchOptions {
    width?: number;
    forceRefresh?: boolean;
    selfRefresh?: boolean;
}

interface RefreshOptions {
    panel: any;
    dashboard: any;
    bounds?: Bounds;
    group: Range | null;
    rollup: ReturnType<typeof usePanelRollup>;
    variableId: string;
    visible: boolean;
    error: boolean;
    header: boolean;
    nonVisual: boolean;
    preview?: boolean;
    isPublic?: boolean;
    parentWidth: number;
    dragging?: boolean;
    modifying?: boolean;
    start: (periodic: boolean, options?: ChartFetchOptions) => Promise<void> | undefined;
}

export function useChartRefresh(options: RefreshOptions) {
    const { panel, dashboard, bounds, group, rollup, variableId, visible, error, header, nonVisual, preview,
        parentWidth, dragging, start, modifying } = options;
    const clock = useContext(BoardClockContext);
    const pending = useContext(BoardTimeSourcePending);
    const frame = clock?.frame ?? previewFrame(bounds, pending);
    const range = resolvePanelRange({ ...panel, boardDistanceRange: dashboard?.distanceRange }, frame, group);
    const staticSink = panel.type === 'Tql chart' && nonVisual;
    const mapTimerOff = panel.type === 'Geomap' && !panel.chartOptions?.useAutoRefresh;
    const delay = staticSink || preview || mapTimerOff ? null : calcRefreshTime(panel.timeRange?.refresh);
    const publicCustom = options.isPublic && panel.useCustomTime && !dashboard?.variables?.length;
    const source = staticSink || preview ? 'off' : delay !== null ? 'self' : publicCustom ? 'off' : 'board';
    const self = useRef(0);

    const [resize, settle] = useState(0);
    const previousWidth = useRef(parentWidth);
    useEffect(() => {
        if (previousWidth.current === parentWidth || dragging) return;
        const timer = setTimeout(() => {
            previousWidth.current = parentWidth;
            settle(n => n + 1);
        }, PARENT_WIDTH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [parentWidth, dragging]);

    // A static sink changes the timer source when it is received. Merely
    // learning the result type must not start another query.
    const ownSource = group ? undefined : boardTimeSourceKey(dashboard?.panels, panel, dashboard?.variables?.map((item: any) => item.key));
    const distance = range.axis === 'distance' ? range.query : null;
    // The key tracks the user's choice. Only live charts follow the first
    // measurement that replaces a fallback within that same choice.
    const pick = range.readyPickId ? clock?.key : undefined;
    const measuredPick = clock && range.readyPickId;
    const snapshot = rollup.state?.kind === 'ready' ? rollup.state.snapshot : undefined;
    // Board projection can re-create all panel objects on a single edit.
    // Layout and timer changes have their own events, independent of config.
    const config = useMemo(() => JSON.stringify({ ...panel, x: undefined, y: undefined, w: undefined, h: undefined,
        timeRange: { ...panel.timeRange, refresh: undefined } }), [panel]);
    const variables = clock ? undefined : variableId;
    const plan = useMemo(() => ({ config, group, variables, ownSource, pick, snapshot, start: distance?.start, end: distance?.end }),
        [config, group, variables, ownSource, pick, distance?.start, distance?.end, snapshot]);
    const trigger = useRef<TriggerSnapshot>({ seen: { wanted: null, visible: false, canStart: false, activeTick: 0 }, started: null });
    const previous = useRef({ bounds, resize, header, w: panel.w, h: panel.h, dragging, modifying, source, visible, measuredPick, auto: 0, retriggerSeq: 0 });
    const observe = () => {
        const before = previous.current;
        const measured = resize !== before.resize;
        const sizeChanged = measured || header !== before.header || panel.w !== before.w || panel.h !== before.h;
        const legacyRange = !clock && before.bounds !== bounds && !bounds?.autoRefresh && range.source === 'board';
        const promoted = !staticSink && !preview && measuredPick && before.measuredPick && measuredPick !== before.measuredPick;
        const retrigger = promoted || (!dragging && (sizeChanged || before.dragging)) || (!before.visible && visible && error)
            || legacyRange || (modifying && !before.modifying);
        const retriggerSeq = before.retriggerSeq + Number(!!retrigger);
        const auto = clock?.pulse.auto ?? before.auto + Number(before.bounds !== bounds && !!bounds?.autoRefresh);
        const activeTick = source === 'board' ? auto : source === 'self' ? self.current : 0;
        const force = clock?.pulse.force ?? 0;
        const wanted = range.query ? { plan, force, retriggerSeq } : null;
        const canStart = rollup.ready && clock?.fence.kind !== 'force' && !dragging;
        const prev = trigger.current;
        const decision = decidePanelTrigger(before.source === source ? prev : { ...prev, seen: { ...prev.seen, activeTick } },
            { wanted, visible, canStart, activeTick });
        previous.current = { bounds, resize, header, w: panel.w, h: panel.h, dragging, modifying, source, visible, measuredPick, auto, retriggerSeq };
        trigger.current = { seen: decision.nextSnapshot.seen, started: prev.started };
        if (decision.kind !== 'latest' && decision.kind !== 'periodic') return;
        const periodic = decision.kind === 'periodic';
        const accepted = start(periodic, {
            selfRefresh: periodic && source === 'self', width: measured ? parentWidth : undefined,
            forceRefresh: force !== (prev.started?.force ?? 0) || !!bounds?.refresh,
        });
        if (accepted) trigger.current = decision.nextSnapshot;
    };
    useLayoutEffect(observe);
    usePanelTick(() => {
        self.current++;
        observe();
    }, delay);
    return range;
}
