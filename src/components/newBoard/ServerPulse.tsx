import { useCallback, useEffect, useId, useState } from 'react';
import moment from 'moment';
import { useTranslation } from 'react-i18next';
import { fetchServerPulse, MetricPoint, PULSE_METRICS, ServerPulse as ServerPulseData } from './serverMetrics';

const REFRESH_MS = 60_000;

const Sparkline = ({ pPoints, pColor }: { pPoints: MetricPoint[]; pColor: string }) => {
    const sGradientId = useId();
    const W = 200;
    const H = 46;
    const PAD = 4;
    if (pPoints.length < 2) return <svg className="pulse-spark" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" />;

    const sValues = pPoints.map((aPoint) => aPoint.value);
    const sLow = Math.min(...sValues);
    const sSpan = Math.max(...sValues) - sLow || 1;
    const sFirst = pPoints[0].time;
    const sDuration = pPoints[pPoints.length - 1].time - sFirst || 1;
    const x = (aTime: number) => PAD + ((aTime - sFirst) / sDuration) * (W - 2 * PAD);
    const y = (aValue: number) => H - PAD - ((aValue - sLow) / sSpan) * (H - 2 * PAD);
    const sLine = pPoints.map((aPoint) => `${x(aPoint.time).toFixed(1)},${y(aPoint.value).toFixed(1)}`).join(' ');
    const sLast = pPoints[pPoints.length - 1];

    return (
        <svg className="pulse-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
            <defs>
                <linearGradient id={sGradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopOpacity="0.35" style={{ stopColor: pColor }} />
                    <stop offset="1" stopOpacity="0" style={{ stopColor: pColor }} />
                </linearGradient>
            </defs>
            <line x1="0" x2={W} y1={H / 2} y2={H / 2} vectorEffect="non-scaling-stroke" style={{ stroke: 'var(--neo-border-color-default, rgba(255, 255, 255, 0.13))' }} />
            <polygon points={`${x(sFirst).toFixed(1)},${H} ${sLine} ${x(sLast.time).toFixed(1)},${H}`} fill={`url(#${sGradientId})`} />
            <polyline points={sLine} fill="none" strokeWidth="1.6" strokeLinejoin="round" vectorEffect="non-scaling-stroke" style={{ stroke: pColor }} />
            <circle cx={x(sLast.time)} cy={y(sLast.value)} r="2.6" style={{ fill: pColor }} />
        </svg>
    );
};

const formatValue = (aValue: number, aDecimals: number) => aValue.toLocaleString('en-US', { minimumFractionDigits: aDecimals, maximumFractionDigits: aDecimals });

/**
 * The server's own metrics from `_NEO_STATZ`, so the first screen after login already has live
 * charts on it. Polls once a minute (the table's own interval) while this New tab is the selected
 * one and the browser tab is visible. Says so when the metrics cannot be read.
 */
export const ServerPulse = ({ pIsActive, pIsOpeningDashboard = false, pOnOpenDashboard }: { pIsActive: boolean; pIsOpeningDashboard?: boolean; pOnOpenDashboard: () => void }) => {
    const { t } = useTranslation();
    const [sPulse, setPulse] = useState<ServerPulseData | undefined | null>(null);

    const load = useCallback(async () => {
        try {
            setPulse(await fetchServerPulse());
        } catch {
            setPulse(undefined);
        }
    }, []);

    useEffect(() => {
        if (!pIsActive) return;
        load();
        const sTimer = window.setInterval(() => {
            if (document.visibilityState === 'visible') load();
        }, REFRESH_MS);
        return () => window.clearInterval(sTimer);
    }, [pIsActive, load]);

    if (sPulse === undefined) return <p className="nb-empty-line">{t('server-pulse.unavailable.error')}</p>;

    const sLatest = sPulse ? Math.max(0, ...PULSE_METRICS.map((aMetric) => sPulse.series[aMetric.name]?.at(-1)?.time ?? 0)) : 0;

    return (
        <div data-testid="new-board-server-pulse">
            <div className="pulse-grid">
                {PULSE_METRICS.map((aMetric) => {
                    const sPoints = sPulse?.series[aMetric.name] ?? [];
                    const sLast = sPoints.at(-1);
                    return (
                        <div className="pulse-tile" key={aMetric.name} data-testid={`pulse-${encodeURIComponent(aMetric.name)}`}>
                            <div className="pulse-key">
                                <span data-testid="label">{aMetric.name === 'sys:append:data:success' ? t('server-pulse.rows-appended.label') : aMetric.name === 'ps:cpu_percent' ? t('server-pulse.cpu.label') : aMetric.name === 'ps:mem_percent' ? t('server-pulse.memory.label') : aMetric.label}</span>
                                <code title={aMetric.name}>{aMetric.name}</code>
                            </div>
                            <div className="pulse-value" data-testid="value">
                                {sLast ? formatValue(sLast.value, aMetric.decimals) : sPulse ? '–' : '…'}
                                {sLast && aMetric.unit ? <span>{aMetric.name === 'sys:append:data:success' ? t('server-pulse.per-minute.label') : aMetric.unit}</span> : null}
                            </div>
                            <Sparkline pPoints={sPoints} pColor={aMetric.color} />
                        </div>
                    );
                })}
                <div className="pulse-tile pulse-tile--cta" data-testid="pulse-recorded">
                    <div className="pulse-key">
                        <span data-testid="label">{t('server-pulse.recorded.label')}</span>
                    </div>
                    <div className="pulse-value pulse-value--small">
                        {sPulse ? sPulse.metricCount : '…'}
                        <span>{t('server-pulse.metrics.label')}</span>
                    </div>
                    <p>{sPulse?.recordingSince ? t('server-pulse.since.label', { date: moment(sPulse.recordingSince).format('YYYY-MM-DD HH:mm') }) : t('server-pulse.in-database.label')}</p>
                    <button
                        type="button"
                        className="new-board-primary"
                        data-testid="new-board-open-server-dashboard"
                        disabled={pIsOpeningDashboard}
                        onClick={pOnOpenDashboard}
                    >
                        {t(pIsOpeningDashboard ? 'server-pulse.opening.label' : 'server-pulse.open-dashboard.label')} <span aria-hidden="true">→</span>
                    </button>
                </div>
            </div>
            {sLatest ? <p className="pulse-asof">{t('server-pulse.last-reading.label', { time: moment(sLatest).format('HH:mm') })}</p> : null}
        </div>
    );
};
