import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import EChart from '@/components/chart/EChart';
import { useThemeVersion } from '@/design-system/theme';
import { useEcharts } from '@/plugin/echartsRuntime';
import { axisStep, chartOption, GRID, latestValue, LINE_COLORS, type ChartMark, type ChartSeries } from './chartOption';
import { MINUTE } from './metricSeries';
import styles from './Monitor.module.scss';

/** A drag shorter than this is a click. */
const MIN_DRAG = 8;
const MIN_ZOOM = 5 * MINUTE;

/** A number over the chart. */
export interface ChartValue {
    name: string;
    /** Its line's. Without one it is a lesser number beside the others. */
    color?: string;
    text: string;
}

export interface MonitorChartProps {
    title: string;
    unit: string;
    /** Beside the title, in place of the unit. */
    note?: string;
    /** What the note leaves out, at the pointer. */
    noteHint?: string;
    series: readonly ChartSeries[];
    from: number;
    to: number;
    format: (aValue: number) => string;
    kind?: 'line' | 'bar';
    /** The plot's, where it does not take what its row leaves it. */
    height?: number;
    /** The scale's top when it is always the same (100%), or the least it is (so one error is not a full bar). */
    max?: number;
    least?: number;
    /** The scale follows the values, instead of starting from zero. */
    fit?: boolean;
    marks?: readonly ChartMark[];
    /** In place of where each line ends: a bar chart tells the period's total. */
    values?: readonly ChartValue[];
    seconds?: boolean;
    /** At the end of the title's line. */
    action?: ReactNode;
    /** Charts of the same group show the same moment under the pointer. */
    group?: string;
    /** Dragging over the chart picks this period. */
    onZoom?: (aPeriod: { from: number; to: number }) => void;
    'data-testid'?: string;
}

/** The axis is written for the width the plot has. */
const useAxisStep = (aPlot: RefObject<HTMLElement>, aPeriod: number) => {
    const [sStep, setStep] = useState(() => axisStep(aPeriod, 0));
    useLayoutEffect(() => {
        const sElement = aPlot.current;
        if (!sElement) return;
        const measure = () => setStep(axisStep(aPeriod, sElement.clientWidth));
        measure();
        const sObserver = new ResizeObserver(measure);
        sObserver.observe(sElement);
        return () => sObserver.disconnect();
    }, [aPlot, aPeriod]);
    return sStep;
};

export const MonitorChart = ({
    title,
    unit,
    note = unit,
    noteHint,
    series,
    from,
    to,
    format,
    kind = 'line',
    height,
    max,
    least,
    fit,
    marks,
    values,
    seconds,
    action,
    group,
    onZoom,
    'data-testid': testId,
}: MonitorChartProps) => {
    const { t, i18n } = useTranslation();
    const { echarts } = useEcharts();
    const sThemeVersion = useThemeVersion();
    const [sDrag, setDrag] = useState<{ start: number; end: number; width: number } | null>(null);
    const sPlot = useRef<HTMLDivElement>(null);
    const sIsPointed = useRef(false);
    const sStep = useAxisStep(sPlot, to - from);
    const sOption = useMemo(
        () => chartOption({ series, from, to, format, kind, max, least, fit, marks, seconds, step: sStep, isPointed: () => sIsPointed.current }),
        // colours are read from the theme, words from the language
        [series, from, to, format, kind, max, least, fit, marks, seconds, sStep, sThemeVersion, i18n.resolvedLanguage],
    );

    useEffect(() => {
        if (group) echarts?.connect(group);
    }, [echarts, group]);

    const place = (aEvent: PointerEvent<HTMLDivElement>) => {
        const { left, width } = aEvent.currentTarget.getBoundingClientRect();
        return { x: Math.max(GRID.left, Math.min(width - GRID.right, aEvent.clientX - left)), width };
    };
    const start = (aEvent: PointerEvent<HTMLDivElement>) => {
        if (!onZoom || aEvent.button) return;
        const { x, width } = place(aEvent);
        aEvent.currentTarget.setPointerCapture(aEvent.pointerId);
        setDrag({ start: x, end: x, width });
    };
    const move = (aEvent: PointerEvent<HTMLDivElement>) => {
        if (!sDrag) return;
        const { x } = place(aEvent);
        setDrag({ ...sDrag, end: x });
    };
    const finish = () => {
        setDrag(null);
        if (!sDrag || Math.abs(sDrag.end - sDrag.start) < MIN_DRAG) return;
        const timeAt = (aX: number) => from + ((aX - GRID.left) / (sDrag.width - GRID.left - GRID.right)) * (to - from);
        const sFrom = timeAt(Math.min(sDrag.start, sDrag.end));
        const sTo = timeAt(Math.max(sDrag.start, sDrag.end));
        const sShort = Math.max(0, MIN_ZOOM - (sTo - sFrom)) / 2;
        onZoom?.({ from: Math.floor((sFrom - sShort) / MINUTE) * MINUTE, to: Math.min(Date.now(), Math.ceil((sTo + sShort) / MINUTE) * MINUTE) });
    };

    const sValues: readonly ChartValue[] =
        values ??
        series.map(({ name, color, points }) => {
            const sValue = latestValue(points);
            return { name, color, text: sValue === undefined ? '–' : format(sValue) };
        });
    return (
        <section className={styles.chart} data-testid={testId}>
            <header>
                <div>
                    <h4 title={note ? `${title} · ${note}` : title}>
                        {title}
                        {note ? <small title={noteHint}>{note}</small> : null}
                    </h4>
                    <ul className={styles.values}>
                        {sValues.map(({ name, color, text }) => (
                            <li key={name} className={color ? undefined : styles.lesser}>
                                {/* the only one is what the title says */}
                                {sValues.length > 1 && color ? <i style={{ background: color }} aria-hidden="true" /> : null}
                                <b>{text}</b>
                                {sValues.length > 1 ? <span title={name}>{name}</span> : null}
                            </li>
                        ))}
                    </ul>
                </div>
                {action}
            </header>
            <div
                ref={sPlot}
                className={onZoom ? `${styles.plot} ${styles.plotZoom}` : styles.plot}
                style={height ? { flex: 'none', height } : undefined}
                role="img"
                aria-label={t('workspace.monitor.chart.aria-label', { title, unit, values: sValues.map(({ name, text }) => `${name} ${text}`).join(', ') })}
                onPointerEnter={() => {
                    sIsPointed.current = true;
                }}
                onPointerLeave={() => {
                    sIsPointed.current = false;
                }}
                onPointerDown={start}
                onPointerMove={move}
                onPointerUp={finish}
                onPointerCancel={() => setDrag(null)}
            >
                <EChart
                    option={sOption}
                    notMerge
                    style={{ width: '100%', height: '100%' }}
                    onChartReady={(aChart) => {
                        if (group) aChart.group = group;
                    }}
                />
                {sDrag ? (
                    <i
                        className={styles.brush}
                        style={{ left: Math.min(sDrag.start, sDrag.end), width: Math.abs(sDrag.end - sDrag.start), background: `color-mix(in srgb, ${LINE_COLORS.first} 14%, transparent)` }}
                    />
                ) : null}
            </div>
        </section>
    );
};
