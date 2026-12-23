import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { LuLock, LuRefreshCw, LuTriangleAlert } from 'react-icons/lu';
import { formatClock } from '@/utils/shortTime';
import { fetchQuery } from '@/api/repository/database';
import { NoAnswerError, readRows, StatementError } from '@/api/repository/sysTable';
import { buildPulseSeriesQuery, parsePulseRows, PULSE_METRICS, STATZ_TABLE, type MetricPoint, type ServerMetric } from '@/components/newBoard/serverMetrics';
import { Button, IconButton } from '@/design-system/components';
import { LINE_COLORS } from '../monitor/chartOption';
import { compact, gibibytes } from '../monitor/monitorFormat';
import type { MetricsAccess } from './useMetricsAccess';
import styles from './Home.module.scss';

// The home screen's server activity (#1610; the 148 build's, drawn as the mockup's .hsv): rows
// appended, CPU and memory (the New tab's server pulse, PULSE_METRICS) and append errors, each its latest
// value and the last hour as a small line; the storage left (V$STORAGE_USAGE); when it was read. Reads
// once a minute while the home tab is the one shown and the browser tab is visible.

const REFRESH_MS = 60_000;
/** A reading older than this is said to be old. */
const STALE_MS = 180_000;
const ERRORS = 'sys:append:data:failure';
const ROWS = 'sys:append:data:success';

const ACTIVITY_METRICS: ServerMetric[] = [...PULSE_METRICS, { name: ERRORS, label: 'Append errors', unit: '/ min', decimals: 0, color: '' }];

const metricLabel = (metric: ServerMetric, t: TFunction) => {
    if (metric.name === ERRORS) return t('workspace.activity.append-errors.label');
    if (metric.name === ROWS) return t('workspace.activity.append-rows.label');
    if (metric.name === 'ps:cpu_percent') return t('server-pulse.cpu.label');
    if (metric.name === 'ps:mem_percent') return t('server-pulse.memory.label');
    return metric.label;
};

interface Activity {
    series: Record<string, MetricPoint[]>;
    /** GiB left, when the storage could be read. */
    free?: number;
    /** Percent used. */
    used?: number;
    readAt: number;
}

/** `reason` is the server's; none when it did not answer. */
type Reading = { status: 'loading' } | { status: 'error'; reason?: string } | { status: 'ok'; activity: Activity };

const STORAGE_QUERY = 'SELECT TOTAL_SPACE, USED_SPACE, USED_RATIO FROM V$STORAGE_USAGE LIMIT 1';

const readActivity = async (): Promise<Activity> => {
    // Keep the refresh guard up until both requests finish, even if one fails first.
    const [sStats, sStorage] = await Promise.allSettled([readRows(buildPulseSeriesQuery(ACTIVITY_METRICS)), fetchQuery(STORAGE_QUERY)]);
    if (sStats.status === 'rejected') throw sStats.reason;
    if (sStorage.status === 'rejected') throw sStorage.reason;
    const sDisk = sStorage.value;
    const sSpace = sDisk.svrState ? sDisk.svrData?.rows?.[0] : undefined;
    const sTotal = Number(sSpace?.[0]);
    const sUsed = Number(sSpace?.[1]);
    const sRatio = Number(sSpace?.[2]);
    return {
        series: parsePulseRows(sStats.value, ACTIVITY_METRICS),
        free: sSpace && Number.isFinite(sTotal) && Number.isFinite(sUsed) ? (sTotal - sUsed) / 1024 : undefined,
        used: sSpace && Number.isFinite(sRatio) ? sRatio : undefined,
        readAt: Date.now(),
    };
};

function useActivity(aActive: boolean, aAllowed: boolean) {
    const [sReading, setReading] = useState<Reading>({ status: 'loading' });
    const [sRevision, setRevision] = useState(0);

    useEffect(() => {
        if (!aActive || !aAllowed) return;
        let sDisposed = false;
        let sPending = false;
        const read = async () => {
            if (sDisposed || sPending || document.visibilityState === 'hidden') return;
            sPending = true;
            try {
                const sActivity = await readActivity();
                if (!sDisposed) setReading({ status: 'ok', activity: sActivity });
            } catch (aError) {
                const sIsRefused = aError instanceof StatementError && !(aError instanceof NoAnswerError);
                if (!sDisposed) setReading({ status: 'error', reason: sIsRefused ? (aError.reason?.trim() ?? '') : undefined });
            } finally {
                sPending = false;
            }
        };
        void read();
        const sTimer = window.setInterval(read, REFRESH_MS);
        document.addEventListener('visibilitychange', read);
        return () => {
            sDisposed = true;
            window.clearInterval(sTimer);
            document.removeEventListener('visibilitychange', read);
        };
    }, [aActive, aAllowed, sRevision]);

    const refresh = useCallback(() => {
        setReading((aReading) => (aReading.status === 'error' ? { status: 'loading' } : aReading));
        setRevision((aRevision) => aRevision + 1);
    }, []);
    return { reading: sReading, refresh };
}

/** What a small line's height stands for: all of a percentage, else its values and at least 20% to each side of their average, so that a small change looks small. */
export const sparkRange = (aValues: readonly number[], aIsPercent: boolean): [low: number, high: number] => {
    if (aIsPercent) return [0, 100];
    const sAverage = aValues.reduce((aSum, aValue) => aSum + aValue, 0) / aValues.length;
    return [Math.min(...aValues, sAverage * 0.8), Math.max(...aValues, sAverage * 1.2)];
};

/** The last hour as a line: no axis, no labels — the value beside it says the number. */
const Spark = ({ points, percent, color }: { points: MetricPoint[]; percent: boolean; color: string }) => {
    if (points.length < 2) return <svg className={styles.spark} viewBox="0 0 132 40" aria-hidden="true" />;
    const [sLow, sHigh] = sparkRange(
        points.map((aPoint) => aPoint.value),
        percent,
    );
    const sFirst = points[0].time;
    const sLast = points[points.length - 1].time;
    const x = (aTime: number) => (sLast === sFirst ? 130 : 2 + ((aTime - sFirst) * 128) / (sLast - sFirst));
    const y = (aValue: number) => (sHigh === sLow ? 37 : 37 - (34 * (aValue - sLow)) / (sHigh - sLow));
    const sLine = points.map((aPoint, i) => `${i ? 'L' : 'M'}${x(aPoint.time).toFixed(1)} ${y(aPoint.value).toFixed(1)}`).join(' ');
    return (
        <svg className={styles.spark} viewBox="0 0 132 40" preserveAspectRatio="none" aria-hidden="true">
            <path d={sLine} style={{ stroke: color }} vectorEffect="non-scaling-stroke" />
        </svg>
    );
};

const formatValue = (aValue: number, aDecimals: number) =>
    aValue.toLocaleString('en-US', { minimumFractionDigits: aDecimals, maximumFractionDigits: aDecimals });
/** A note under the title: an error or no access (the mockup's .nt). */
const Note = ({ variant, icon, title, children }: { variant: 'error' | 'denied'; icon: ReactNode; title: string; children: ReactNode }) => (
    <div className={variant === 'error' ? styles.noteError : styles.noteInfo} role={variant === 'error' ? 'alert' : 'status'} data-state={variant}>
        <span className={styles.noteIcon} aria-hidden="true">
            {icon}
        </span>
        <span>
            <b>{title}</b> {children}
        </span>
    </div>
);

export interface ServerActivityProps {
    /** Whether the home tab is the one shown: the card reads only then. */
    active: boolean;
    access: MetricsAccess;
    /** Asks again whether the account can read them. */
    onAskAccess: () => void;
    /** Opens the system status screen. */
    onDetails: () => void;
}

export const ServerActivity = ({ active, access, onAskAccess, onDetails }: ServerActivityProps) => {
    const { t } = useTranslation();
    const { reading, refresh } = useActivity(active, access === 'yes');
    const sDenied = access === 'no';
    const sFailure = access === 'unanswered' ? { reason: undefined } : !sDenied && reading.status === 'error' ? reading : undefined;

    let sBody: ReactNode;
    if (sDenied) {
        sBody = (
            <Note variant="denied" icon={<LuLock size={15} />} title={t('workspace.activity.denied.title')}>
                {t('workspace.activity.denied.body')}
            </Note>
        );
    } else if (sFailure) {
        sBody = (
            <>
                <Note variant="error" icon={<LuTriangleAlert size={15} />} title={t('workspace.activity.load.error')}>
                    {sFailure.reason === undefined ? t('workspace.no-response.error') : sFailure.reason || t('workspace.activity.no-data.error')}
                </Note>
                <Button
                    variant="secondary"
                    size="sm"
                    className={`${styles.button} ${styles.buttonQuiet}`}
                    icon={<LuRefreshCw size={14} />}
                    onClick={access === 'yes' ? refresh : onAskAccess}
                    data-testid="home-activity-retry"
                >
                    {t('error-card.retry.label')}
                </Button>
            </>
        );
    } else if (access === 'checking' || reading.status !== 'ok') {
        sBody = <p className={styles.reading}>{t('workspace.activity.reading.message')}</p>;
    } else {
        const { activity } = reading;
        const sLatest = Math.max(0, ...ACTIVITY_METRICS.map((aMetric) => activity.series[aMetric.name]?.at(-1)?.time ?? 0));
        const sStale = sLatest > 0 && activity.readAt - sLatest > STALE_MS;
        sBody = (
            <>
                <div className={styles.readings}>
                    <ul className={styles.metrics}>
                        {ACTIVITY_METRICS.map((aMetric) => {
                            const sPoints = activity.series[aMetric.name] ?? [];
                            const sLast = sPoints.at(-1);
                            const sErrors = aMetric.name === ERRORS;
                            return (
                                <li key={aMetric.name} className={styles.metric} title={aMetric.name === ROWS ? t('workspace.collect.total.hint') : undefined} data-testid={`home-activity-${encodeURIComponent(aMetric.name)}`}>
                                    <span className={styles.metricText}>
                                        <small>{metricLabel(aMetric, t)}</small>
                                        <b className={sErrors && sLast && sLast.value > 0 ? styles.metricAlert : undefined}>
                                            {sLast ? (aMetric.name === ROWS ? compact(sLast.value) : formatValue(sLast.value, aMetric.decimals)) : '–'}
                                            {aMetric.unit ? <small>{aMetric.unit === '/ min' ? t('server-pulse.per-minute.label') : aMetric.unit}</small> : null}
                                        </b>
                                    </span>
                                    <Spark points={sPoints} percent={aMetric.unit === '%'} color={sErrors ? 'var(--neo-error-main, rgb(255, 83, 83))' : LINE_COLORS.first} />
                                </li>
                            );
                        })}
                    </ul>
                    {activity.free !== undefined ? (
                        <div className={styles.storage}>
                            <span>
                                <small>{t('workspace.activity.storage.label')}</small>
                                <em>
                                    {activity.used === undefined
                                        ? t('workspace.activity.free.label', { free: gibibytes(activity.free) })
                                        : t('workspace.activity.storage-used.label', { used: Math.round(activity.used), free: gibibytes(activity.free) })}
                                </em>
                            </span>
                            <div
                                className={styles.track}
                                role="meter"
                                aria-label={t('workspace.activity.storage.aria-label')}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={activity.used ?? 0}
                            >
                                <i style={{ width: `${Math.min(100, Math.max(0, activity.used ?? 0))}%` }} />
                            </div>
                        </div>
                    ) : null}
                </div>
                <div className={styles.activityFoot}>
                    <small title={t('workspace.activity.recorded.tooltip')}>
                        {sStale ? <LuTriangleAlert aria-hidden="true" /> : null}
                        {sLatest ? `${STATZ_TABLE.split('.').at(-1)} · ${t('workspace.activity.period.label', { time: formatClock(sLatest) })}` : t('workspace.activity.waiting.message')}
                    </small>
                    <button type="button" className={styles.link} onClick={onDetails} data-testid="home-activity-details">
                        {t('workspace.activity.details.label')}
                    </button>
                </div>
            </>
        );
    }

    return (
        <section className={styles.activity} aria-labelledby="home-activity-title" data-testid="home-activity">
            <div className={styles.activityHead}>
                <h2 id="home-activity-title" className={styles.heading}>
                    {t('workspace.activity.title')}
                </h2>
                {sDenied || sFailure ? null : (
                    <IconButton
                        variant="ghost"
                        size="icon"
                        className={styles.buttonSmall}
                        icon={<LuRefreshCw size={16} />}
                        aria-label={t('workspace.activity.refresh.label')}
                        title={t('workspace.activity.refresh.label')}
                        disabled={access !== 'yes'}
                        onClick={refresh}
                        data-testid="home-activity-refresh"
                    />
                )}
            </div>
            {sBody}
        </section>
    );
};
