import type { TFunction } from 'i18next';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Metrics } from '../monitor/metricSeries';
import { barPoints, barStep, linePoints, summarize } from '../monitor/metricSeries';
import { LINE_COLORS, type ChartSeries } from '../monitor/chartOption';
import { MonitorChart } from '../monitor/MonitorChart';
import { compact, dayClock, perStep, whole } from '../monitor/monitorFormat';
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
        requests: [line('http:count', t('workspace.system.http-requests.label'), 'rate')],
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
    now: number;
    onZoom: (aPeriod: { from: number; to: number }) => void;
}

/** What stands beside a chart's title. */
const noteOf = (...aParts: (string | undefined)[]) => aParts.filter(Boolean).join(' · ');

export const MetricsView = ({ metrics, now, onZoom }: MetricsViewProps) => {
    const { t } = useTranslation();
    const s = useMemo(() => seriesOf(metrics, t), [metrics, t]);
    const { from, to } = metrics.window;
    const highest = (aName: string, aIsCount: boolean, aFormat: (aValue: number) => string, aScale = 1) => {
        const sHighest = summarize(metrics, aName, aIsCount, aScale).highest;
        return sHighest === undefined ? undefined : t('workspace.monitor.highest.hint', { value: aFormat(sHighest) });
    };
    const s4xx = summarize(metrics, 'http:status_4xx', true).total;
    const s5xx = summarize(metrics, 'http:status_5xx', true);
    const sErrorsNote =
        s5xx.lastAt === undefined
            ? t('workspace.monitor.none.hint')
            : noteOf(
                  t('workspace.collect.total.label'),
                  t(metrics.window.stepMinutes === 1 ? 'workspace.monitor.last-at.hint' : 'workspace.monitor.last-around.hint', { time: dayClock(s5xx.lastAt, now) }),
              );
    const sPerMinute = t('workspace.monitor.per-minute.label');
    const sChart = { from, to, onZoom, group: 'system-status' };
    return (
        <div className={styles.charts}>
            <MonitorChart
                {...sChart}
                title={t('server-pulse.cpu.label')}
                unit="%"
                note={noteOf(highest('ps:cpu_percent', false, percent))}
                series={s.cpu}
                format={percent}
                max={100}
                data-testid="system-chart-cpu"
            />
            <MonitorChart
                {...sChart}
                title={t('server-pulse.memory.label')}
                unit="%"
                note={noteOf(highest('ps:mem_percent', false, percent))}
                series={s.memory}
                format={percent}
                max={100}
                data-testid="system-chart-memory"
            />
            <MonitorChart
                {...sChart}
                title={t('workspace.system.traffic.title')}
                unit={t('workspace.system.traffic.label')}
                series={s.traffic}
                format={compact}
                least={0.1}
                data-testid="system-chart-traffic"
            />
            <MonitorChart
                {...sChart}
                title={t('workspace.system.http-requests.label')}
                unit={sPerMinute}
                note={noteOf(sPerMinute, highest('http:count', true, compact))}
                series={s.requests}
                format={compact}
                least={9}
                data-testid="system-chart-requests"
            />
            <MonitorChart {...sChart} title={t('workspace.system.latency.title')} unit="ms" series={s.latency} format={compact} data-testid="system-chart-latency" />
            <MonitorChart
                {...sChart}
                title={t('workspace.system.error-responses.label')}
                unit={perStep(barStep(metrics.window))}
                note={sErrorsNote}
                kind="bar"
                series={s.errors}
                format={whole}
                least={4}
                values={[
                    { name: s.errors[0].name, color: s.errors[0].color, text: whole(s5xx.total) },
                    { name: t('workspace.system.status-4xx.label'), text: whole(s4xx) },
                ]}
                data-testid="system-chart-errors"
            />
            <MonitorChart
                {...sChart}
                title={t('workspace.system.longest.title')}
                unit="ms"
                note={noteOf('ms', highest('sys:execute:time:max', false, compact, MS_PER_NS))}
                series={s.longest}
                format={compact}
                data-testid="system-chart-longest"
            />
            <MonitorChart {...sChart} title={t('workspace.system.runs.title')} unit={sPerMinute} series={s.runs} format={compact} least={9} data-testid="system-chart-runs" />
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
    );
};
