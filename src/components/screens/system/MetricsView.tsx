import type { TFunction } from 'i18next';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Metrics } from '../monitor/metricSeries';
import { barPoints, barStep, linePoints, summarize, type MetricSummary } from '../monitor/metricSeries';
import { LINE_COLORS, type ChartSeries } from '../monitor/chartOption';
import { MetricTile } from '../monitor/MetricTile';
import { MonitorChart } from '../monitor/MonitorChart';
import { compact, dayClock, gibibytes, perStep, whole } from '../monitor/monitorFormat';
import styles from '../monitor/Monitor.module.scss';

const PER_MB = 1e-6;
const MS_PER_NS = 1e-6;
const percent = (aValue: number) => `${aValue.toFixed(1)}%`;

const seriesOf = (aMetrics: Metrics, t: TFunction) => {
    const { first, second, third, error } = LINE_COLORS;
    const line = (aName: string, name: string, aKind: Parameters<typeof linePoints>[2], aScale = 1, color: string = first): ChartSeries => ({
        name,
        color,
        points: linePoints(aMetrics, aName, aKind, aScale),
    });
    return {
        cpu: [line('ps:cpu_percent', t('server-pulse.cpu.label'), 'level')],
        memory: [line('ps:mem_percent', t('server-pulse.memory.label'), 'level')],
        traffic: [line('http:recv_bytes', t('workspace.system.received.label'), 'rate', PER_MB), line('http:send_bytes', t('workspace.system.sent.label'), 'rate', PER_MB, second)],
        requests: [line('http:count', t('workspace.system.requests.title'), 'rate')],
        latency: [
            line('http:latency:p50', 'p50', 'level', MS_PER_NS),
            line('http:latency:p90', 'p90', 'level', MS_PER_NS, second),
            line('http:latency:p99', 'p99', 'peak', MS_PER_NS, third),
        ],
        errors: [{ name: t('workspace.system.status-5xx.label'), color: error, points: barPoints(aMetrics, 'http:status_5xx') }],
        runs: [line('sys:execute:count', t('workspace.system.runs.label'), 'rate')],
        longest: [line('sys:execute:time:max', t('workspace.system.longest.label'), 'peak', MS_PER_NS), line('sys:execute:time:avg', t('workspace.system.session-average.label'), 'level', MS_PER_NS, second)],
        connections: [line('sys:session:count', t('workspace.system.sessions.label'), 'level'), line('sys:pool:open', t('workspace.system.pool.label'), 'level', 1, second)],
    };
};

export interface MetricsViewProps {
    metrics: Metrics;
    /** The period ends now. Otherwise the tiles tell of the period, not of the last minute. */
    isLive: boolean;
    now: number;
    onZoom: (aPeriod: { from: number; to: number }) => void;
}

export const MetricsView = ({ metrics, isLive, now, onZoom }: MetricsViewProps) => {
    const { t } = useTranslation();
    const s = useMemo(() => seriesOf(metrics, t), [metrics, t]);
    const { from, to } = metrics.window;
    const { storage } = metrics;
    const sCpu = summarize(metrics, 'ps:cpu_percent', false);
    const sMemory = summarize(metrics, 'ps:mem_percent', false);
    const sRequests = summarize(metrics, 'http:count', true);
    const s4xx = summarize(metrics, 'http:status_4xx', true).total;
    const s5xx = summarize(metrics, 'http:status_5xx', true);

    const level = (aSummary: MetricSummary) => {
        const sValue = isLive ? aSummary.now : aSummary.average;
        return {
            value: sValue === undefined ? '–' : sValue.toFixed(1),
            unit: '%',
            note:
                aSummary.highest === undefined
                    ? ''
                    : isLive
                      ? t('workspace.monitor.highest.hint', { value: percent(aSummary.highest) })
                      : t('workspace.monitor.average-highest.hint', { value: percent(aSummary.highest) }),
        };
    };
    const sRequestValue = isLive ? sRequests.now : sRequests.average;
    const sChart = { from, to, onZoom, group: 'system-status' };
    return (
        <>
            <div className={styles.tiles}>
                <MetricTile label={t('server-pulse.cpu.label')} {...level(sCpu)} data-testid="system-tile-cpu" />
                <MetricTile label={t('server-pulse.memory.label')} {...level(sMemory)} data-testid="system-tile-memory" />
                <MetricTile
                    label={t('workspace.activity.storage.label')}
                    value={storage ? storage.used.toFixed(0) : '–'}
                    unit="%"
                    note={storage ? t('workspace.system.storage.hint', { free: gibibytes(storage.free), total: gibibytes(storage.total) }) : t('workspace.system.storage.error')}
                    data-testid="system-tile-storage"
                />
                <MetricTile
                    label={t('workspace.system.http-requests.label')}
                    value={sRequestValue === undefined ? '–' : compact(sRequestValue)}
                    unit={t('workspace.monitor.a-minute.label')}
                    note={
                        sRequests.average === undefined ? '' : isLive ? t('workspace.monitor.average.hint', { value: compact(sRequests.average) }) : t('workspace.system.http-total.hint', { total: whole(sRequests.total) })
                    }
                    data-testid="system-tile-requests"
                />
                <MetricTile
                    label={t('workspace.system.error-responses.label')}
                    value={whole(s5xx.total)}
                    note={
                        s5xx.lastAt === undefined
                            ? t('workspace.monitor.none.hint')
                            : metrics.window.stepMinutes === 1
                              ? t('workspace.monitor.last-at.hint', { time: dayClock(s5xx.lastAt, now) })
                              : t('workspace.monitor.last-around.hint', { time: dayClock(s5xx.lastAt, now) })
                    }
                    alert={s5xx.total > 0}
                    data-testid="system-tile-errors"
                />
            </div>

            <h3 className={styles.group}>{t('workspace.system.server.title')}</h3>
            <div className={styles.charts}>
                <MonitorChart {...sChart} title={t('server-pulse.cpu.label')} unit="%" series={s.cpu} format={percent} max={100} data-testid="system-chart-cpu" />
                <MonitorChart {...sChart} title={t('server-pulse.memory.label')} unit="%" series={s.memory} format={percent} max={100} data-testid="system-chart-memory" />
                <MonitorChart
                    {...sChart}
                    title={t('workspace.system.traffic.title')}
                    unit={t('workspace.system.traffic.label')}
                    series={s.traffic}
                    format={compact}
                    least={0.1}
                    data-testid="system-chart-traffic"
                />
            </div>

            <h3 className={styles.group}>{t('workspace.system.http.title')}</h3>
            <div className={styles.charts}>
                <MonitorChart
                    {...sChart}
                    title={t('workspace.system.requests.title')}
                    unit={t('workspace.monitor.per-minute.label')}
                    series={s.requests}
                    format={compact}
                    least={9}
                    data-testid="system-chart-requests"
                />
                <MonitorChart {...sChart} title={t('workspace.system.latency.title')} unit="ms" series={s.latency} format={compact} data-testid="system-chart-latency" />
                <MonitorChart
                    {...sChart}
                    title={t('workspace.system.server-errors.title')}
                    unit={perStep(barStep(metrics.window))}
                    kind="bar"
                    series={s.errors}
                    format={whole}
                    least={4}
                    legend={
                        <>
                            <span className={styles.legend}>
                                {t('workspace.system.status-5xx.label')} <b>{whole(s5xx.total)}</b>
                            </span>
                            <span className={`${styles.legend} ${styles.legendQuiet}`}>
                                {t('workspace.system.status-4xx.label')} <b>{whole(s4xx)}</b>
                            </span>
                        </>
                    }
                    data-testid="system-chart-errors"
                />
            </div>

            <h3 className={styles.group}>{t('workspace.system.sql.title')}</h3>
            <div className={styles.charts}>
                <MonitorChart {...sChart} title={t('workspace.system.runs.title')} unit={t('workspace.monitor.per-minute.label')} series={s.runs} format={compact} least={9} data-testid="system-chart-runs" />
                <MonitorChart {...sChart} title={t('workspace.system.longest.title')} unit="ms" series={s.longest} format={compact} data-testid="system-chart-longest" />
                <MonitorChart
                    {...sChart}
                    title={t('workspace.system.connections.title')}
                    unit={t('workspace.system.connections.label')}
                    series={s.connections}
                    format={compact}
                    least={4}
                    data-testid="system-chart-connections"
                />
            </div>
        </>
    );
};
