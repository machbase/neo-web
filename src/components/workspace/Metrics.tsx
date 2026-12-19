import { useEffect, useState } from 'react';
import { LuActivity, LuArrowUpRight, LuRefreshCw, LuTriangleAlert } from 'react-icons/lu';
import { fetchQuery } from '@/api/repository/database';
import { buildPulseSeriesQuery, parsePulseRows, PULSE_METRICS, type MetricPoint } from '../newBoard/serverMetrics';
import { useStatzAccess } from '../newBoard/widgetAccess';
import { useWorkspace } from './workspace';
import { Empty } from './ui';

const metrics = [
    ...PULSE_METRICS,
    { name: 'sys:append:data:failure', label: 'Append errors', unit: '/ min', decimals: 0, color: '' },
];
type Pulse = { series: Record<string, MetricPoint[]>; free?: number; used?: number; at: number };
function usePulse(active: boolean) {
    const access = useStatzAccess();
    const [pulse, setPulse] = useState<Pulse>();
    const [error, setError] = useState('');
    const [rev, update] = useState(0);
    useEffect(() => {
        if (!active || access !== 'yes') return;
        let disposed = false,
            pending = false;
        const read = async () => {
            if (disposed || pending || document.hidden) return;
            pending = true;
            try {
                const [stats, disk] = await Promise.all([
                    fetchQuery(buildPulseSeriesQuery(metrics)),
                    fetchQuery('SELECT TOTAL_SPACE, USED_SPACE, USED_RATIO FROM V$STORAGE_USAGE LIMIT 1'),
                ]);
                if (disposed) return;
                if (!stats.svrState) throw new Error(stats.svrReason || 'Could not read server metrics.');
                const space = disk.svrState && disk.svrData?.rows?.[0];
                setPulse({
                    series: parsePulseRows(stats.svrData.rows, metrics),
                    free: space ? (space[0] - space[1]) / 1024 : undefined,
                    used: space ? Number(space[2]) : undefined,
                    at: Date.now(),
                });
                setError('');
            } catch (e) {
                if (!disposed) setError(String(e));
            } finally {
                pending = false;
            }
        };
        void read();
        const t = window.setInterval(read, 60000);
        document.addEventListener('visibilitychange', read);
        return () => {
            disposed = true;
            window.clearInterval(t);
            document.removeEventListener('visibilitychange', read);
        };
    }, [active, access, rev]);
    return {
        pulse,
        error:
            access === 'no'
                ? 'Metrics unavailable. Check access to SYS._NEO_STATZ or enable collection in Settings.'
                : error,
        refresh: () => update((i) => i + 1),
    };
}

function Spark({ points }: { points: MetricPoint[] }) {
    if (!points.length) return null;
    const values = points.map((p) => p.value);
    const min = Math.min(...values),
        max = Math.max(...values),
        first = points[0].time,
        end = points[points.length - 1].time;
    const path = points
        .map(
            (p, i) =>
                (i ? 'L' : 'M') +
                (end === first ? 98 : 2 + ((p.time - first) * 96) / (end - first)) +
                ' ' +
                (max === min ? 16 : 29 - (26 * (p.value - min)) / (max - min)),
        )
        .join(' ');
    return (
        <svg viewBox="0 0 100 32" className="nw-spark" aria-hidden="true">
            <path d={path + ' L98 32 L2 32 Z'} fill="currentColor" opacity=".08" />
            <path d={path} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
            <circle
                cx="98"
                cy={max === min ? 16 : 29 - (26 * (values[values.length - 1] - min)) / (max - min)}
                r="2"
                fill="currentColor"
            />
        </svg>
    );
}
export function Metrics({ active, compact = false }: { active: boolean; compact?: boolean }) {
    const { pulse, error, refresh } = usePulse(active);
    const { page } = useWorkspace();
    const rows = metrics.map((m) => ({ ...m, points: pulse?.series[m.name] || [] }));
    const last = Math.max(...rows.map(({ points }) => points[points.length - 1]?.time || 0));
    const stale = !!pulse && last > 0 && pulse.at - last > 180000;
    return (
        <section className={'nw-card nw-metrics' + (compact ? ' is-stacked' : '')}>
            <div className="nw-between">
                <h2>
                    <LuActivity />
                    Server activity
                </h2>
                <button
                    className="nw-icon"
                    title="Refresh server metrics"
                    aria-label="Refresh server metrics"
                    onClick={refresh}
                >
                    <LuRefreshCw />
                </button>
            </div>
            {error && <Empty error>{error}</Empty>}
            {pulse && (
                <>
                    <div className="nw-metric-list">
                        {rows.map(({ name, label, unit, decimals, points }) => {
                            const latest = points[points.length - 1];
                            return (
                                <div
                                    key={name}
                                    className="nw-metric"
                                    title={latest ? new Date(latest.time).toLocaleString() : 'No measurement yet'}
                                >
                                    <div>
                                        <span>{label}</span>
                                        <strong>
                                            {latest
                                                ? latest.value.toLocaleString(undefined, { maximumFractionDigits: decimals })
                                                : '—'}{' '}
                                            <small>{unit}</small>
                                        </strong>
                                    </div>
                                    <Spark points={points} />
                                </div>
                            );
                        })}
                    </div>
                    {pulse.free !== undefined && (
                        <div className="nw-capacity">
                            <div className="nw-between">
                                <span>Storage</span>
                                <b>{pulse.free.toLocaleString(undefined, { maximumFractionDigits: 1 })} GiB free</b>
                            </div>
                            <progress aria-label="Storage used" max={100} value={pulse.used} />
                        </div>
                    )}
                    <div className="nw-between nw-foot">
                        {last ? (
                            <span>
                                {stale && <LuTriangleAlert />}
                                {stale ? 'Last update ' : 'Sampled '}
                                {new Date(last).toLocaleTimeString()} · 1 hr
                            </span>
                        ) : (
                            <span>Waiting for the first sample</span>
                        )}
                        {compact && (
                            <button className="nw-text" onClick={() => page('system')}>
                                Details <LuArrowUpRight />
                            </button>
                        )}
                    </div>
                </>
            )}
            {!pulse && !error && <Empty>Reading metrics…</Empty>}
        </section>
    );
}
