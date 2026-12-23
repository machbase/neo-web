import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCircleX, LuTriangleAlert } from 'react-icons/lu';
import { barPoints, barStep, findPauses, linePoints, summarize, type Metrics } from '../monitor/metricSeries';
import { LINE_COLORS } from '../monitor/chartOption';
import { MonitorChart } from '../monitor/MonitorChart';
import { clock, compact, dayClock, noteOf, perStep, span, totalNote, whole } from '../monitor/monitorFormat';
import { flowEvents, type FlowEvent } from './flowEvents';
import { CLOSED, ERRORS, OPENED, ROLLUP, ROWS } from './metricNames';
import styles from '../monitor/Monitor.module.scss';

const MAX_EVENTS = 30;

/** Of another day: the day over the time. */
const EventTime = ({ at, now }: { at: number; now: number }) => {
    const sClock = clock(at);
    const sDay = dayClock(at, now).replace(sClock, '').trim();
    return (
        <time dateTime={new Date(at).toISOString()}>
            {sDay ? <span>{sDay}</span> : null}
            <span>{sClock}</span>
        </time>
    );
};

const FlowEvents = ({ events, now }: { events: readonly FlowEvent[]; now: number }) => {
    const { t } = useTranslation();
    return (
        <section className={styles.events} data-testid="collect-events">
            <h4>
                {t('workspace.collect.events.title')}
                {events.length ? <small>{whole(events.length)}</small> : null}
            </h4>
            <ol>
                {events.slice(0, MAX_EVENTS).map(({ at, kind, span: sSpan, count }) => (
                    <li key={`${at}-${kind}`}>
                        <EventTime at={at} now={now} />
                        <div>
                            <span className={kind === 'errors' ? styles.eventError : styles.eventPause}>
                                {kind === 'errors' ? <LuCircleX aria-hidden="true" /> : <LuTriangleAlert aria-hidden="true" />}
                                {kind === 'errors' ? t('workspace.collect.event-errors.title', { count, countText: whole(count) }) : t('workspace.collect.event-pause.title')}
                            </span>
                            <p>{t(kind === 'errors' ? 'workspace.collect.event-errors.body' : 'workspace.collect.event-pause.body', { duration: span(sSpan) })}</p>
                        </div>
                    </li>
                ))}
                {events.length > MAX_EVENTS ? (
                    <li className={styles.eventsNote}>{t('workspace.collect.events-more.message', { total: whole(events.length - MAX_EVENTS) })}</li>
                ) : null}
                {events.length ? null : <li className={styles.eventsNote}>{t('workspace.collect.events-none.message')}</li>}
            </ol>
        </section>
    );
};

export interface FlowViewProps {
    metrics: Metrics;
    now: number;
    onZoom: (aPeriod: { from: number; to: number }) => void;
}

/** The append traffic of the whole server, and what went wrong in it. */
export const FlowView = ({ metrics, now, onZoom }: FlowViewProps) => {
    const { t } = useTranslation();
    const s = useMemo(() => {
        const { first, second, error } = LINE_COLORS;
        return {
            rows: [{ name: t('workspace.activity.append-rows.label'), color: first, points: linePoints(metrics, ROWS, 'rate') }],
            errors: [{ name: t('workspace.collect.errors.label'), color: error, points: barPoints(metrics, ERRORS) }],
            rollup: [{ name: t('workspace.collect.rollup.label'), color: first, points: linePoints(metrics, ROLLUP, 'level') }],
            connections: [
                { name: t('workspace.collect.opened.label'), color: first, points: barPoints(metrics, OPENED) },
                { name: t('workspace.collect.closed.label'), color: second, points: barPoints(metrics, CLOSED) },
            ],
            events: flowEvents(metrics.buckets[ERRORS], findPauses(metrics), metrics.window),
        };
    }, [metrics, t]);
    const { from, to, stepMinutes } = metrics.window;
    const sRows = summarize(metrics, ROWS, true);
    const sErrors = summarize(metrics, ERRORS, true);
    const sRollup = summarize(metrics, ROLLUP, false);
    const sConnections = [OPENED, CLOSED].map((aName) => summarize(metrics, aName, true).total);
    const sHasRollup = metrics.buckets[ROLLUP].length > 0;
    const sPer = perStep(barStep(metrics.window));
    const sTotal = t('workspace.collect.total.label');
    const sChart = { from, to, onZoom, group: 'collection-health' };
    return (
        <>
            <div className={sHasRollup ? styles.flow : `${styles.flow} ${styles.flowTwo}`}>
                <MonitorChart
                    {...sChart}
                    title={t('workspace.activity.append-rows.label')}
                    unit={t('workspace.monitor.rows-per-minute.label')}
                    note={noteOf(
                        t('workspace.monitor.rows-per-minute.label'),
                        sRows.average === undefined ? undefined : t('workspace.monitor.average.hint', { value: compact(sRows.average) }),
                        t('workspace.collect.period-rows.label', { rows: compact(sRows.total) }),
                        t('workspace.collect.total.hint'),
                    )}
                    series={s.rows}
                    format={compact}
                    least={9}
                    data-testid="collect-chart-rows"
                />
                <MonitorChart
                    {...sChart}
                    title={t('workspace.activity.append-errors.label')}
                    unit={sPer}
                    note={totalNote(sErrors.lastAt, stepMinutes, now)}
                    kind="bar"
                    series={s.errors}
                    format={whole}
                    least={2}
                    values={[{ name: s.errors[0].name, color: s.errors[0].color, text: whole(sErrors.total) }]}
                    data-testid="collect-chart-errors"
                />
                {sHasRollup ? (
                    <MonitorChart
                        {...sChart}
                        title={t('workspace.collect.rollup.title')}
                        unit={t('workspace.collect.rows.label')}
                        note={noteOf(
                            t('workspace.collect.rows.label'),
                            sRollup.highest === undefined ? undefined : t('workspace.monitor.highest.hint', { value: compact(sRollup.highest) }),
                        )}
                        series={s.rollup}
                        format={compact}
                        least={9}
                        data-testid="collect-chart-rollup"
                    />
                ) : null}
                <MonitorChart
                    {...sChart}
                    title={t('workspace.collect.connections.title')}
                    unit={sPer}
                    note={sTotal}
                    kind="bar"
                    series={s.connections}
                    format={whole}
                    least={2}
                    values={s.connections.map(({ name, color }, i) => ({ name, color, text: whole(sConnections[i]) }))}
                    data-testid="collect-chart-connections"
                />
            </div>
            <FlowEvents events={s.events} now={now} />
        </>
    );
};
