import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { EChartsType, LineSeriesOption } from 'echarts';
import moment from 'moment';
import { useThemeVersion } from '@/design-system/theme';
import { useEcharts } from '@/plugin/echartsRuntime';
import { Empty } from './ui';
import { type Observation, type WindowMs, seriesNames, selectionWindow } from './trend';

type Props = {
    current: Observation;
    reference?: Observation;
    selected?: WindowMs;
    active: boolean;
    select: (range?: WindowMs) => void;
};

const left = 68,
    right = 18,
    top = 16,
    bottom = 37;
const palette = ['--nw-fill', '--nw-blue', '--ne-violet', '--nw-warn', '--nw-red', '--nw-text'];
export function TrendChart({ current, reference, selected, active, select }: Props) {
    const host = useRef<HTMLDivElement>(null);
    const brush = useRef<{ id: number; from: number }>();
    const [drag, setDrag] = useState<WindowMs>();
    const instance = useRef<EChartsType>();
    const gate = useEcharts();
    const theme = useThemeVersion();
    const q = current.query;
    const origin = current.points[0]?.at ?? reference?.points[0]?.at;

    useEffect(() => {
        const node = host.current;
        if (!node || !gate.echarts || !active) return;
        const chart = gate.echarts.init(node);
        instance.current = chart;
        const observer = new ResizeObserver(() => {
            if (node.clientWidth) chart.resize();
        });
        observer.observe(node);
        return () => {
            observer.disconnect();
            chart.dispose();
            instance.current = undefined;
        };
    }, [gate.echarts, active]);

    useEffect(() => {
        const node = host.current;
        const chart = instance.current;
        if (!chart || !node || !active) return;
        const style = getComputedStyle(node);
        const color = (v: string) => style.getPropertyValue(v).trim();
        const rule = color('--nw-rule');
        const ink = color('--nw-muted');
        const lines: LineSeriesOption[] = [];
        const names = seriesNames(q);
        const add = (batch: Observation, baseline: boolean) => {
            const offset = q.start - batch.query.start;
            names.forEach((name, i) => {
                const values: (number | null)[][] = [];
                let last: number | undefined;
                for (const b of batch.points) {
                    if (b.tag !== name) continue;
                    const t = b.at + offset;
                    if (q.aggregate !== 'raw' && last !== undefined && t - last > q.interval.ms)
                        values.push([last + q.interval.ms, null]);
                    values.push([Math.max(q.start, t), b.value]);
                    last = t;
                }
                const paint = color(palette[i]);
                lines.push({
                    name: (baseline ? 'Previous · ' : '') + name,
                    type: 'line',
                    data: values,
                    connectNulls: false,
                    animation: false,
                    showSymbol: true,
                    showAllSymbol: false,
                    symbol: 'circle',
                    symbolSize: values.length < 45 ? 5 : 3,
                    lineStyle: {
                        width: baseline ? 1.7 : 2.2,
                        type: baseline ? 'dashed' : 'solid',
                        opacity: baseline ? 0.8 : 1,
                    },
                    itemStyle: { color: paint },
                    color: paint,
                    areaStyle: !baseline && names.length === 1 ? { opacity: 0.07, color: paint } : undefined,
                });
            });
        };
        add(current, false);
        if (reference) add(reference, true);
        chart.setOption(
            {
                animation: false,
                grid: { left, right, top, bottom },
                tooltip: {
                    trigger: 'axis',
                    renderMode: 'richText',
                    confine: true,
                    backgroundColor: color('--nw-surface'),
                    borderColor: rule,
                    textStyle: { fontSize: 12, color: color('--nw-text') },
                    axisPointer: {
                        type: 'line',
                        lineStyle: { color: ink },
                        label: { formatter: ({ value }: { value: number }) => moment(value).format('MMM D HH:mm:ss.SSS') },
                    },
                },
                xAxis: {
                    type: 'time',
                    min: q.start,
                    max: q.end,
                    splitNumber: Math.max(2, Math.floor(node.clientWidth / 160)),
                    axisLabel: {
                        color: ink,
                        hideOverlap: true,
                        formatter: (ms: number) =>
                            moment(ms).format(q.end - q.start >= 86400000 ? 'MMM D HH:mm' : 'HH:mm:ss'),
                    },
                    axisTick: { show: false },
                    axisLine: { lineStyle: { color: rule } },
                },
                yAxis: {
                    type: 'value',
                    scale: true,
                    splitNumber: 4,
                    axisLabel: {
                        color: ink,
                        formatter: (n: number) =>
                            Number(n.toPrecision(5)).toLocaleString(undefined, {
                                notation: 'compact',
                                maximumSignificantDigits: 5,
                            }),
                    },
                    splitLine: { lineStyle: { color: rule, type: 'dashed' } },
                },
                series: lines,
            },
            true,
        );
    }, [q, current, reference, gate.echarts, active, theme]);

    const time = (event: PointerEvent<HTMLDivElement>) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        const fraction = (event.clientX - bounds.left - left) / (bounds.width - left - right);
        return q.start + Math.max(0, Math.min(1, fraction)) * (q.end - q.start);
    };
    const begin = (event: PointerEvent<HTMLDivElement>) => {
        if (!event.isPrimary || event.button !== 0) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (
            event.clientX < box.left + left ||
            event.clientX > box.right - right ||
            event.clientY < box.top + top ||
            event.clientY > box.bottom - bottom
        )
            return;
        event.currentTarget.setPointerCapture(event.pointerId);
        brush.current = { id: event.pointerId, from: time(event) };
    };
    const move = (event: PointerEvent<HTMLDivElement>) => {
        if (brush.current?.id === event.pointerId) setDrag(selectionWindow(q, brush.current.from, time(event), origin));
    };
    const end = (event: PointerEvent<HTMLDivElement>) => {
        if (brush.current?.id !== event.pointerId) return;
        select(selectionWindow(q, brush.current.from, time(event), origin));
        brush.current = undefined;
        setDrag(undefined);
    };
    if (gate.status === 'error')
        return (
            <Empty error>
                Chart unavailable. <button onClick={gate.retry}>Retry</button>
            </Empty>
        );
    const window = drag || selected;
    return (
        <>
            <div className="ne-legend">
                {seriesNames(q).map((name, i) => (
                    <span key={name}>
                        <i style={{ backgroundColor: 'var(' + palette[i] + ')' }} />
                        {name}
                    </span>
                ))}
                {reference && (
                    <span>
                        <i className="ne-dashed" />
                        Previous period
                    </span>
                )}
            </div>
            <div
                className="ne-chart"
                onPointerDownCapture={begin}
                onPointerMoveCapture={move}
                onPointerUpCapture={end}
                onLostPointerCapture={() => {
                    brush.current = undefined;
                    setDrag(undefined);
                }}
                data-testid="analysis-chart"
                role="group"
                aria-label="Signal chart. Drag across a period to select it or use Select range."
            >
                <div className="ne-canvas" ref={host} />
                {gate.status === 'loading' && <Empty>Loading chart…</Empty>}
                {window && (
                    <div className="ne-brush" style={{ left, right, top, bottom }}>
                        <div
                            style={{
                                left: (100 * (window.start - q.start)) / (q.end - q.start) + '%',
                                width: (100 * (window.end - window.start)) / (q.end - q.start) + '%',
                            }}
                        />
                    </div>
                )}
            </div>
        </>
    );
}
