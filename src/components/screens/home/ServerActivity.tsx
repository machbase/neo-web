import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { LuActivity, LuCircleAlert, LuLock, LuRefreshCw, LuTriangleAlert } from 'react-icons/lu';
import { fetchQuery } from '@/api/repository/database';
import { buildPulseSeriesQuery, parsePulseRows, PULSE_METRICS, STATZ_TABLE, type MetricPoint, type ServerMetric } from '@/components/newBoard/serverMetrics';
import { useStatzAccess } from '@/components/newBoard/widgetAccess';
import { Button, IconButton } from '@/design-system/components';
import styles from './Home.module.scss';

// The home screen's server activity card (#1610; the 148 build's, drawn as the mockup's .hsv): rows
// appended, CPU and memory (the New tab's server pulse, PULSE_METRICS) and append errors, each its latest
// value and the last hour as a small line; the storage left (V$STORAGE_USAGE); when it was read. Reads
// once a minute while the home tab is the one shown and the browser tab is visible.

const REFRESH_MS = 60_000;
/** A reading older than this is said to be old. */
const STALE_MS = 180_000;
const ERRORS = 'sys:append:data:failure';

const ACTIVITY_METRICS: ServerMetric[] = [...PULSE_METRICS, { name: ERRORS, label: 'Append errors', unit: '/ min', decimals: 0, color: '' }];

interface Activity {
    series: Record<string, MetricPoint[]>;
    /** GiB left, when the storage could be read. */
    free?: number;
    /** Percent used. */
    used?: number;
    readAt: number;
}

type Reading = { status: 'loading' } | { status: 'error'; reason: string } | { status: 'ok'; activity: Activity };

const STORAGE_QUERY = 'SELECT TOTAL_SPACE, USED_SPACE, USED_RATIO FROM V$STORAGE_USAGE LIMIT 1';

const readActivity = async (): Promise<Activity> => {
    const [sStats, sDisk] = await Promise.all([fetchQuery(buildPulseSeriesQuery(ACTIVITY_METRICS)), fetchQuery(STORAGE_QUERY)]);
    if (!sStats.svrState) throw new Error(sStats.svrReason || 'The server did not return its metrics.');
    const sSpace = sDisk.svrState ? sDisk.svrData?.rows?.[0] : undefined;
    const sTotal = Number(sSpace?.[0]);
    const sUsed = Number(sSpace?.[1]);
    const sRatio = Number(sSpace?.[2]);
    return {
        series: parsePulseRows(sStats.svrData?.rows, ACTIVITY_METRICS),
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
                if (!sDisposed) setReading({ status: 'error', reason: aError instanceof Error ? aError.message : String(aError) });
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

/** The last hour as a line: no axis, no labels — the value beside it says the number. */
const Spark = ({ points, quiet }: { points: MetricPoint[]; quiet?: boolean }) => {
    const sClass = `${styles.spark} ${quiet ? styles.sparkQuiet : ''}`;
    if (points.length < 2) return <svg className={sClass} viewBox="0 0 120 32" aria-hidden="true" />;
    const sValues = points.map((aPoint) => aPoint.value);
    const sLow = Math.min(...sValues);
    const sHigh = Math.max(...sValues);
    const sFirst = points[0].time;
    const sLast = points[points.length - 1].time;
    const x = (aTime: number) => (sLast === sFirst ? 118 : 2 + ((aTime - sFirst) * 116) / (sLast - sFirst));
    const y = (aValue: number) => (sHigh === sLow ? 16 : 29 - (26 * (aValue - sLow)) / (sHigh - sLow));
    const sLine = points.map((aPoint, i) => `${i ? 'L' : 'M'}${x(aPoint.time).toFixed(1)} ${y(aPoint.value).toFixed(1)}`).join(' ');
    return (
        <svg className={sClass} viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true">
            <path d={sLine} vectorEffect="non-scaling-stroke" />
        </svg>
    );
};

const formatValue = (aValue: number, aDecimals: number) =>
    aValue.toLocaleString('en-US', { minimumFractionDigits: aDecimals, maximumFractionDigits: aDecimals });
const formatClock = (aTime: number) => new Date(aTime).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** A note in the card: an error or no access (the mockup's .nt). */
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
    /** Opens the system status screen. */
    onDetails: () => void;
}

export const ServerActivity = ({ active, onDetails }: ServerActivityProps) => {
    const sAccess = useStatzAccess();
    const { reading, refresh } = useActivity(active, sAccess === 'yes');
    const sDenied = sAccess === 'no';
    const sFailed = !sDenied && reading.status === 'error';

    let sBody: ReactNode;
    if (sDenied) {
        sBody = (
            <Note variant="denied" icon={<LuLock size={15} />} title="This account cannot see the server metrics.">
                Ask for access with the SYS account if you need them.
            </Note>
        );
    } else if (reading.status === 'error') {
        sBody = (
            <>
                <Note variant="error" icon={<LuCircleAlert size={15} />} title="Could not read the server metrics.">
                    {reading.reason}
                </Note>
                <Button
                    variant="secondary"
                    size="sm"
                    className={`${styles.button} ${styles.buttonQuiet}`}
                    icon={<LuRefreshCw size={14} />}
                    onClick={refresh}
                    data-testid="home-activity-retry"
                >
                    Retry
                </Button>
            </>
        );
    } else if (sAccess === 'checking' || reading.status === 'loading') {
        sBody = <p className={styles.empty}>Reading server activity…</p>;
    } else {
        const { activity } = reading;
        const sLatest = Math.max(0, ...ACTIVITY_METRICS.map((aMetric) => activity.series[aMetric.name]?.at(-1)?.time ?? 0));
        const sStale = sLatest > 0 && activity.readAt - sLatest > STALE_MS;
        sBody = (
            <>
                <ul className={styles.metrics}>
                    {ACTIVITY_METRICS.map((aMetric) => {
                        const sPoints = activity.series[aMetric.name] ?? [];
                        const sLast = sPoints.at(-1);
                        const sErrors = aMetric.name === ERRORS;
                        return (
                            <li key={aMetric.name} className={styles.metric} data-testid={`home-activity-${encodeURIComponent(aMetric.name)}`}>
                                <span className={styles.metricText}>
                                    <small>{aMetric.label}</small>
                                    <b className={sErrors && sLast && sLast.value > 0 ? styles.metricAlert : undefined}>
                                        {sLast ? formatValue(sLast.value, aMetric.decimals) : '–'}
                                        {aMetric.unit ? <small>{aMetric.unit}</small> : null}
                                    </b>
                                </span>
                                <Spark points={sPoints} quiet={sErrors} />
                            </li>
                        );
                    })}
                </ul>
                {activity.free !== undefined ? (
                    <div className={styles.storage}>
                        <span>
                            <small>Storage</small>
                            <em>{formatValue(activity.free, 1)} GiB free</em>
                        </span>
                        <div
                            className={styles.track}
                            role="meter"
                            aria-label="Storage used"
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={activity.used ?? 0}
                        >
                            <i style={{ width: `${Math.min(100, Math.max(0, activity.used ?? 0))}%` }} />
                        </div>
                    </div>
                ) : null}
                <div className={styles.activityFoot}>
                    <small title="Recorded every minute">
                        {sStale ? <LuTriangleAlert aria-hidden="true" /> : null}
                        {sLatest ? `${STATZ_TABLE.split('.').at(-1)} · last hour to ${formatClock(sLatest)}` : 'Waiting for the first reading'}
                    </small>
                    <button type="button" className={styles.link} onClick={onDetails} data-testid="home-activity-details">
                        Details
                    </button>
                </div>
            </>
        );
    }

    return (
        <section className={styles.activity} aria-labelledby="home-activity-title" data-testid="home-activity">
            <div className={styles.activityHead}>
                <h2 id="home-activity-title">
                    <LuActivity aria-hidden="true" />
                    Server activity
                </h2>
                {sDenied || sFailed ? null : (
                    <IconButton
                        variant="ghost"
                        size="icon"
                        icon={<LuRefreshCw size={15} />}
                        aria-label="Refresh server activity"
                        title="Refresh server activity"
                        disabled={sAccess !== 'yes'}
                        onClick={refresh}
                        data-testid="home-activity-refresh"
                    />
                )}
            </div>
            {sBody}
        </section>
    );
};
