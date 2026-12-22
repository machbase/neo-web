import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { barPoints, barStep, findPauses, linePoints, summarize, type Metrics } from '../monitor/metricSeries';
import { LINE_COLORS } from '../monitor/chartOption';
import { MetricTile } from '../monitor/MetricTile';
import { MonitorChart } from '../monitor/MonitorChart';
import { compact, dayClock, perStep, span, whole } from '../monitor/monitorFormat';
import { flowEvents } from './flowEvents';
import { CLOSED, ERRORS, OPENED, ROLLUP, ROWS } from './metricNames';
import styles from '../monitor/Monitor.module.scss';

const MAX_EVENTS = 30;

export interface FlowViewProps {
    metrics: Metrics;
    isLive: boolean;
    now: number;
    onZoom: (aPeriod: { from: number; to: number }) => void;
}

/** The append traffic of the whole server, and what went wrong in it. */
export const FlowView = ({ metrics, isLive, now, onZoom }: FlowViewProps) => {
    const { t } = useTranslation();
    const s = useMemo(() => {
        const { first, second, third, error } = LINE_COLORS;
        return {
            rows: [{ name: t('workspace.loads.rows.label'), color: first, points: linePoints(metrics, ROWS, 'rate') }],
            errors: [{ name: t('workspace.collect.errors.label'), color: error, points: barPoints(metrics, ERRORS) }],
            rollup: [{ name: t('workspace.collect.rollup.label'), color: third, points: linePoints(metrics, ROLLUP, 'level') }],
            connections: [
                { name: t('workspace.collect.opened.label'), color: first, points: barPoints(metrics, OPENED) },
                { name: t('workspace.collect.closed.label'), color: second, points: barPoints(metrics, CLOSED) },
            ],
            events: flowEvents(metrics.buckets[ERRORS], findPauses(metrics), metrics.window),
        };
    }, [metrics, t]);
    const { from, to } = metrics.window;
    const sRows = summarize(metrics, ROWS, true);
    const sErrors = summarize(metrics, ERRORS, true);
    const sRollup = summarize(metrics, ROLLUP, false);
    const sOpened = summarize(metrics, OPENED, true);
    const sClosed = summarize(metrics, CLOSED, true);
    const sHasRollup = metrics.buckets[ROLLUP].length > 0;
    const sPer = perStep(barStep(metrics.window));
    const sRowValue = isLive ? sRows.now : sRows.average;
    const sRollupValue = isLive ? sRollup.now : sRollup.average;
    const sChart = { from, to, onZoom, group: 'collection-health' };
    return (
        <>
            <div className={`${styles.tiles} ${sHasRollup ? '' : styles.tilesFour}`}>
                <MetricTile
                    label={t('workspace.collect.rows.title')}
                    value={sRowValue === undefined ? '–' : compact(sRowValue)}
                    unit={t('workspace.monitor.a-minute.label')}
                    note={sRows.average === undefined ? '' : isLive ? t('workspace.monitor.average.hint', { value: compact(sRows.average) }) : t('workspace.collect.average-period.hint')}
                    points={s.rows[0].points}
                    data-testid="collect-tile-rows"
                />
                <MetricTile
                    label={t('workspace.collect.total.label')}
                    value={compact(sRows.total)}
                    unit={t('workspace.collect.rows.label')}
                    note={t('workspace.collect.total.hint')}
                    data-testid="collect-tile-total"
                />
                <MetricTile
                    label={t('workspace.activity.append-errors.label')}
                    value={whole(sErrors.total)}
                    note={
                        sErrors.lastAt === undefined
                            ? t('workspace.monitor.none.hint')
                            : metrics.window.stepMinutes === 1
                              ? t('workspace.monitor.last-at.hint', { time: dayClock(sErrors.lastAt, now) })
                              : t('workspace.monitor.last-around.hint', { time: dayClock(sErrors.lastAt, now) })
                    }
                    alert={sErrors.total > 0}
                    points={s.errors[0].points}
                    data-testid="collect-tile-errors"
                />
                {sHasRollup ? (
                    <MetricTile
                        label={t('workspace.collect.rollup.title')}
                        value={sRollupValue === undefined ? '–' : compact(sRollupValue)}
                        unit={t('workspace.collect.rows.label')}
                        note={sRollup.highest === undefined ? '' : t('workspace.monitor.highest.hint', { value: compact(sRollup.highest) })}
                        points={s.rollup[0].points}
                        data-testid="collect-tile-rollup"
                    />
                ) : null}
                <MetricTile
                    label={t('workspace.collect.connections-opened.label')}
                    value={whole(sOpened.total)}
                    note={t('workspace.collect.connections-closed.hint', { total: whole(sClosed.total) })}
                    points={s.connections[0].points}
                    data-testid="collect-tile-connections"
                />
            </div>
            <div className={styles.flow}>
                <div className={styles.stack}>
                    <MonitorChart
                        {...sChart}
                        title={t('workspace.collect.rows.title')}
                        unit={t('workspace.monitor.per-minute.label')}
                        series={s.rows}
                        format={compact}
                        height={190}
                        least={9}
                        data-testid="collect-chart-rows"
                    />
                    <MonitorChart
                        {...sChart}
                        title={t('workspace.activity.append-errors.label')}
                        unit={sPer}
                        kind="bar"
                        series={s.errors}
                        format={whole}
                        height={84}
                        least={2}
                        legend={
                            <span className={styles.legend}>
                                <b>{whole(sErrors.total)}</b>
                            </span>
                        }
                        data-testid="collect-chart-errors"
                    />
                    {sHasRollup ? (
                        <MonitorChart
                            {...sChart}
                            title={t('workspace.collect.rollup.title')}
                            unit={t('workspace.collect.rows.label')}
                            series={s.rollup}
                            format={compact}
                            height={110}
                            least={9}
                            data-testid="collect-chart-rollup"
                        />
                    ) : null}
                    <MonitorChart
                        {...sChart}
                        title={t('workspace.collect.connections.title')}
                        unit={sPer}
                        kind="bar"
                        series={s.connections}
                        format={whole}
                        height={84}
                        least={2}
                        legend={s.connections.map(({ name, color }, i) => (
                            <span key={name} className={styles.legend}>
                                <i className={styles.legendBar} style={{ background: color }} />
                                {name}
                                <b>{whole([sOpened, sClosed][i].total)}</b>
                            </span>
                        ))}
                        data-testid="collect-chart-connections"
                    />
                </div>
                <section className={styles.events} data-testid="collect-events">
                    <h4>
                        {t('workspace.collect.events.title')}
                        {s.events.length ? <small>{whole(s.events.length)}</small> : null}
                    </h4>
                    <ol>
                        {s.events.slice(0, MAX_EVENTS).map(({ at, kind, span: sSpan, count }) => (
                            <li key={`${at}-${kind}`}>
                                <time dateTime={new Date(at).toISOString()}>{dayClock(at, now)}</time>
                                <div>
                                    <span className={kind === 'errors' ? styles.errorText : undefined}>
                                        {kind === 'errors'
                                            ? t('workspace.collect.event-errors.title', { count, countText: whole(count) })
                                            : t('workspace.collect.event-pause.title')}
                                    </span>
                                    <p>{t(kind === 'errors' ? 'workspace.collect.event-errors.body' : 'workspace.collect.event-pause.body', { duration: span(sSpan) })}</p>
                                </div>
                            </li>
                        ))}
                        {s.events.length > MAX_EVENTS ? (
                            <li className={styles.quiet}>{t('workspace.collect.events-more.message', { total: whole(s.events.length - MAX_EVENTS) })}</li>
                        ) : null}
                        {s.events.length ? null : <li className={styles.quiet}>{t('workspace.collect.events-none.message')}</li>}
                    </ol>
                </section>
            </div>
        </>
    );
};
