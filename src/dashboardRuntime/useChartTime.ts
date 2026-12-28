import { useCallback, useContext, useLayoutEffect, useRef, type RefObject } from 'react';
import { getEcharts } from '@/plugin/echartsRuntime';
import { DEFAULT_CURSOR_COLOR } from '@/utils/dashboardSyncGroups';
import { useLatest } from '@/hooks/useLatest';
import { BoardTimeContext, useBoardPanelTime as usePanelTime } from '@/extensions/host/boardTime';

function attachCursor(element: HTMLElement, chart: any) {
    const marker = document.createElement('div');
    marker.dataset.timeCursor = '';
    marker.style.cssText = 'position:absolute;pointer-events:none;width:0;border-left:2px dashed;z-index:2;display:none';
    const position = element.style.position;
    const computedPosition = getComputedStyle(element).position;
    const changedPosition = !computedPosition || computedPosition === 'static';
    if (changedPosition) element.style.position = 'relative';
    element.appendChild(marker);
    let timestamp: number | null = null;

    function project() {
        if (timestamp === null) {
            marker.style.display = 'none';
            return;
        }
        const grid = !chart.isDisposed?.() && chart.getModel()?.getComponent('grid')?.coordinateSystem?.getRect();
        const x = grid ? chart.convertToPixel({ xAxisIndex: 0 }, timestamp) : NaN;
        if (!grid || !Number.isFinite(x) || x < grid.x || x > grid.x + grid.width) {
            marker.style.display = 'none';
            return;
        }
        Object.assign(marker.style, { display: 'block', left: x + 'px', top: grid.y + 'px', height: grid.height + 'px' });
    }
    chart.on('datazoom', project);
    chart.on('finished', project);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(project) : undefined;
    observer?.observe(element);
    return {
        chart, marker,
        seek(ms: number | null) { timestamp = ms; project(); },
        dispose() {
            observer?.disconnect();
            if (!chart.isDisposed?.()) {
                chart.off('datazoom', project);
                chart.off('finished', project);
            }
            marker.remove();
            if (changedPosition && element.style.position === 'relative') element.style.position = position;
        },
    };
}

export function useChartTime(panelId: string, root: RefObject<HTMLDivElement>, disabled: boolean) {
    const time = usePanelTime(panelId, disabled);
    const groupColor = useContext(BoardTimeContext).get(panelId)?.color ?? DEFAULT_CURSOR_COLOR;
    const latestGroupColor = useLatest(groupColor);
    const seekColor = useRef<string>();
    const cursor = useRef<number | null>(null);
    const overlay = useRef<ReturnType<typeof attachCursor>>();
    const onSeek = time?.onSeek;
    const draw = useCallback((reproject = true) => {
        if (cursor.current === null && !overlay.current) return;
        // Scope the lookup to this view even when another open board uses the same panel ID.
        const element = root.current?.querySelector<HTMLElement>('[_echarts_instance_]');
        const chart = element && getEcharts()?.getInstanceByDom(element);
        if (!element || !chart || chart.isDisposed?.()) {
            overlay.current?.dispose();
            overlay.current = undefined;
            return;
        }
        if (overlay.current?.chart !== chart || !overlay.current.marker.isConnected) {
            overlay.current?.dispose();
            overlay.current = attachCursor(element, chart);
        } else if (!reproject) return;
        overlay.current.marker.style.borderLeftColor = seekColor.current ?? latestGroupColor.current;
        overlay.current.seek(cursor.current);
    }, [root, latestGroupColor]);
    useLayoutEffect(() => {
        if (!onSeek) return;
        const unsubscribe = onSeek((ms, options) => {
            cursor.current = ms;
            seekColor.current = options?.color;
            draw();
        });
        return () => {
            unsubscribe();
            overlay.current?.dispose();
            overlay.current = undefined;
            cursor.current = null;
        };
    }, [onSeek, draw]);
    useLayoutEffect(() => {
        if (overlay.current) overlay.current.marker.style.borderLeftColor = seekColor.current ?? groupColor;
    }, [groupColor]);
    const range = time?.range ?? null;
    useLayoutEffect(() => {
        if (cursor.current !== null && (!range || cursor.current < range.start || cursor.current > range.end)) {
            cursor.current = null;
            overlay.current?.seek(null);
        }
    }, [range]);
    // A text or error response removes the visual during the parent commit. Chart-ready
    // callbacks cover asynchronous ECharts creation; this also handles removal and remount.
    useLayoutEffect(() => {
        draw(false);
    });
    return { range, onChartReady: time ? draw : undefined };
}
