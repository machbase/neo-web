import type { TFunction } from 'i18next';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuLayoutDashboard, LuRefreshCw, LuTimer, LuTriangleAlert } from 'react-icons/lu';
import { Button, Dropdown, IconButton, Screen } from '@/design-system/components';
import { STATZ_TABLE } from '@/components/newBoard/serverMetrics';
import { presetLabel } from '../catalog/catalogModel';
import { useHomeOpen } from '../home/useHomeOpen';
import { dayClock, periodText, reasonText } from './monitorFormat';
import { PRESETS, STALE_MS, type Metrics } from './metricSeries';
import { PeriodModal } from './PeriodModal';
import type { MetricsState } from './useMetrics';
import styles from './Monitor.module.scss';

/** Whose part it is: both screens stay mounted, so their test ids differ. */
export type MonitorScreen = 'system' | 'collect';

const presetName = (aMinutes: number, t: TFunction) => {
    if (aMinutes === 60) return t('workspace.monitor.last-hour.label');
    if (aMinutes <= 1440) return t('workspace.monitor.last-hours.label', { hours: aMinutes / 60 });
    return t('workspace.history.period.label', { days: aMinutes / 1440 });
};

const meta = ({ data, readAt = 0 }: MetricsState, t: TFunction) => {
    if (data?.status !== 'ok' || !data.recordedAt) return '';
    const { stepMinutes } = data.window;
    const time = dayClock(data.recordedAt, readAt);
    return stepMinutes === 1 ? t('workspace.monitor.recorded.hint', { time }) : t('workspace.monitor.recorded-average.hint', { time, minutes: stepMinutes });
};

/** The title row over the metrics: when they were recorded and what else is told there (`aside`), the period, how often to read, and the server's own dashboard of them. */
export const MetricsHeader = ({ screen, title, metrics, aside }: { screen: MonitorScreen; title: string; metrics: MetricsState; aside?: ReactNode }) => {
    const { t } = useTranslation();
    const { data, period, pick, reset, auto, setAuto, refresh, reading, readAt = 0 } = metrics;
    const open = useHomeOpen();
    const [sIsPicking, setPicking] = useState(false);
    if (data?.status !== 'ok' || !data.recordedAt)
        return <Screen.Header title={title} actions={<RefreshButton screen={screen} reading={reading} onRefresh={refresh} />} />;
    return (
        <>
            <Screen.Header title={title}>
                <p className={aside ? `${styles.meta} ${styles.metaShared}` : styles.meta}>
                    {aside ? <span title={meta(metrics, t)}>{meta(metrics, t)}</span> : meta(metrics, t)}
                    {aside}
                </p>
                <div className={styles.controls}>
                    {typeof period === 'object' ? (
                        <span className={styles.zoomed} data-testid={`${screen}-period-custom`}>
                            {periodText(period.from, period.to, readAt)}
                            <button type="button" onClick={reset} data-testid={`${screen}-period-reset`}>
                                {t('tag-range.reset.label')}
                            </button>
                        </span>
                    ) : null}
                    <div className={styles.segments} role="group" aria-label={t('tql-options.period.label')}>
                        {PRESETS.map(({ value, minutes }) => (
                            <button
                                key={value}
                                type="button"
                                aria-pressed={period === value}
                                aria-label={presetName(minutes, t)}
                                title={presetName(minutes, t)}
                                onClick={() => pick(value)}
                                data-testid={`${screen}-period-${value}`}
                            >
                                {presetLabel(value)}
                            </button>
                        ))}
                    </div>
                    <IconButton
                        variant="ghost"
                        size="icon"
                        className={`${styles.iconButton} ${styles.pickPeriod}`}
                        icon={<LuTimer size={16} />}
                        aria-label={t('workspace.monitor.custom.title')}
                        title={t('workspace.monitor.custom.title')}
                        onClick={() => setPicking(true)}
                        data-testid={`${screen}-period-pick`}
                    />
                    <Dropdown.Root
                        className={styles.auto}
                        options={[
                            { value: 'on', label: t('workspace.monitor.auto-on.label') },
                            { value: 'off', label: t('workspace.monitor.auto-off.label') },
                        ]}
                        value={auto ? 'on' : 'off'}
                        onChange={(aValue) => setAuto(aValue === 'on')}
                    >
                        <Dropdown.Trigger data-testid={`${screen}-auto`} />
                        <Dropdown.Menu>
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                    <RefreshButton screen={screen} reading={reading} onRefresh={refresh} />
                    <Button
                        variant="secondary"
                        size="sm"
                        className={`${styles.button} ${styles.buttonQuiet}`}
                        icon={<LuLayoutDashboard size={15} />}
                        onClick={() => open.example({ id: 'server-metrics' })}
                        data-testid={`${screen}-dashboard`}
                    >
                        {t('workspace.monitor.dashboard.label')}
                    </Button>
                </div>
            </Screen.Header>
            {sIsPicking ? (
                <PeriodModal
                    screen={screen}
                    from={data.window.from}
                    to={data.window.to}
                    onClose={() => setPicking(false)}
                    onPick={(aPeriod) => {
                        setPicking(false);
                        pick(aPeriod);
                    }}
                />
            ) : null}
        </>
    );
};

export const RefreshButton = ({ screen, reading, onRefresh }: { screen: MonitorScreen; reading: boolean; onRefresh: () => void }) => {
    const { t } = useTranslation();
    return (
        <IconButton
            variant="ghost"
            size="icon"
            className={`${styles.iconButton} ${reading ? styles.isReading : ''}`}
            icon={<LuRefreshCw size={16} />}
            aria-label={t('dashboard-controls.refresh.label')}
            title={t('dashboard-controls.refresh.label')}
            onClick={onRefresh}
            data-testid={`${screen}-refresh`}
        />
    );
};

export const RetryButton = ({ screen, onRetry, children }: { screen: MonitorScreen; onRetry: () => void; children?: ReactNode }) => {
    const { t } = useTranslation();
    return (
        <Button variant="primary" size="sm" className={styles.button} icon={<LuRefreshCw size={15} />} onClick={onRetry} data-testid={`${screen}-retry`}>
            {children ?? t('error-card.retry.label')}
        </Button>
    );
};

/** A line over the data that is here: it is not as new as it should be, and why. */
export const Notice = ({ screen, children }: { screen: MonitorScreen; children: ReactNode }) => (
    <div className={styles.notice} role="status" data-testid={`${screen}-notice`}>
        <LuTriangleAlert aria-hidden="true" />
        <span>{children}</span>
    </div>
);

/** The metrics, or why there are none. */
export const MetricsBody = ({ screen, metrics, children }: { screen: MonitorScreen; metrics: MetricsState; children: (aMetrics: Metrics) => ReactNode }) => {
    const { t } = useTranslation();
    const { data, reason, refresh, reset, period, readAt = 0 } = metrics;
    const sTable = STATZ_TABLE.split('.').at(-1);
    if (!data)
        return reason === undefined ? (
            <p className={styles.reading} role="status">
                {t('workspace.monitor.loading.message')}
            </p>
        ) : (
            <Screen.State variant="error" title={t('workspace.monitor.load.error')} actions={<RetryButton screen={screen} onRetry={refresh} />}>
                {reasonText(reason)}
            </Screen.State>
        );
    if (data.status === 'denied')
        return (
            <Screen.State variant="denied" title={t('workspace.monitor.denied.title')}>
                {t('workspace.monitor.denied.body', { table: sTable })}
            </Screen.State>
        );
    if (data.status === 'missing')
        return (
            <Screen.State
                variant="empty"
                title={t('workspace.monitor.missing.title')}
                actions={
                    <RetryButton screen={screen} onRetry={refresh}>
                        {t('workspace.check-again.label')}
                    </RetryButton>
                }
            >
                {t('workspace.monitor.missing.body', { table: sTable })}
            </Screen.State>
        );
    if (!data.recordedAt)
        return (
            <Screen.State
                variant="empty"
                title={t('workspace.monitor.empty.title')}
                actions={
                    <RetryButton screen={screen} onRetry={refresh}>
                        {t('dashboard-controls.refresh.label')}
                    </RetryButton>
                }
            >
                {t('workspace.monitor.empty.body')}
            </Screen.State>
        );
    const sIsEmpty = Object.values(data.buckets).every((aBuckets) => !aBuckets.length);
    return (
        <>
            {reason !== undefined ? <Notice screen={screen}>{t('workspace.monitor.refresh.error', { reason: reasonText(reason) })}</Notice> : null}
            {readAt - data.recordedAt > STALE_MS ? (
                <Notice screen={screen}>{t('workspace.monitor.stale.message', { time: dayClock(data.recordedAt, readAt) })}</Notice>
            ) : null}
            {sIsEmpty ? (
                <Screen.State
                    variant="empty"
                    title={t('workspace.monitor.no-data.title')}
                    actions={
                        typeof period === 'object' ? (
                            <Button
                                variant="secondary"
                                size="sm"
                                className={`${styles.button} ${styles.buttonQuiet}`}
                                onClick={reset}
                                data-testid={`${screen}-period-back`}
                            >
                                {t('workspace.monitor.back.label')}
                            </Button>
                        ) : undefined
                    }
                >
                    {t('workspace.monitor.no-data.body')}
                </Screen.State>
            ) : (
                <div className={styles.page}>{children(data)}</div>
            )}
        </>
    );
};
