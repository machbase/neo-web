import { useEffect, useMemo, useState, type PointerEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import EChart from '@/components/chart/EChart';
import { useThemeVersion } from '@/design-system/theme';
import { useEcharts } from '@/plugin/echartsRuntime';
import { chartOption, GRID, latestValue, type ChartMark, type ChartSeries } from './chartOption';
import { MINUTE } from './metricSeries';
import styles from './Monitor.module.scss';

/** A drag shorter than this is a click. */
const MIN_DRAG = 8;
const MIN_ZOOM = 5 * MINUTE;

export interface MonitorChartProps {
    title: string;
    unit: string;
    series: readonly ChartSeries[];
    from: number;
    to: number;
    format: (aValue: number) => string;
    kind?: 'line' | 'bar';
    height?: number;
    /** The scale's top when it is always the same (100%), or the least it is (so one error is not a full bar). */
    max?: number;
    least?: number;
    /** The scale follows the values, instead of starting from zero. */
    fit?: boolean;
    marks?: readonly ChartMark[];
    /** In place of the latest values, on the right of the title. */
    legend?: ReactNode;
    seconds?: boolean;
    /** Charts of the same group show the same moment under the pointer. */
    group?: string;
    /** Dragging over the chart picks this period. */
    onZoom?: (aPeriod: { from: number; to: number }) => void;
    'data-testid'?: string;
}

export const MonitorChart = ({
    title,
    unit,
    series,
    from,
    to,
    format,
    kind = 'line',
    height = 132,
    max,
    least,
    fit,
    marks,
    legend,
    seconds,
    group,
    onZoom,
    'data-testid': testId,
}: MonitorChartProps) => {
    const { t, i18n } = useTranslation();
    const { echarts } = useEcharts();
    const sThemeVersion = useThemeVersion();
    const [sDrag, setDrag] = useState<{ start: number; end: number; width: number } | null>(null);
    const sOption = useMemo(
        () => chartOption({ series, from, to, format, kind, max, least, fit, marks, seconds }),
        // colours are read from the theme, words from the language
        [series, from, to, format, kind, max, least, fit, marks, seconds, sThemeVersion, i18n.resolvedLanguage],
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

    const sLatest = series.map((aSeries) => {
        const sValue = latestValue(aSeries.points);
        return { ...aSeries, text: sValue === undefined ? '–' : format(sValue) };
    });
    return (
        <section className={styles.chart} data-testid={testId}>
            <header>
                <h4>
                    {title}
                    <small>{unit}</small>
                </h4>
                {legend ??
                    sLatest.map(({ name, color, text }) => (
                        <span key={name} className={styles.legend}>
                            {series.length > 1 ? (
                                <>
                                    <i className={kind === 'bar' ? styles.legendBar : undefined} style={{ background: color }} />
                                    {name}
                                </>
                            ) : null}
                            <b>{text}</b>
                        </span>
                    ))}
            </header>
            <div
                className={onZoom ? `${styles.plot} ${styles.plotZoom}` : styles.plot}
                style={{ height }}
                role="img"
                aria-label={t('workspace.monitor.chart.aria-label', { title, unit, values: sLatest.map(({ name, text }) => `${name} ${text}`).join(', ') })}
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
                {sDrag ? <i className={styles.brush} style={{ left: Math.min(sDrag.start, sDrag.end), width: Math.abs(sDrag.end - sDrag.start) }} /> : null}
            </div>
        </section>
    );
};
