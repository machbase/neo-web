import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { Screen } from '@/design-system/components';
import { readSessions } from '@/api/repository/systemStatus';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { localizeScreenTitle } from '@/i18n/tabTitle';
import { MetricsBody, MetricsHeader, RefreshButton } from './monitor/MetricsPage';
import { MonitorTabs } from './monitor/MonitorTabs';
import { dayClock } from './monitor/monitorFormat';
import { useMetrics } from './monitor/useMetrics';
import { usePolled } from './monitor/usePolled';
import { MetricsView } from './system/MetricsView';
import { SYSTEM_METRICS } from './system/metricNames';
import { SessionsView } from './system/SessionsView';
import { StorageNote } from './system/StorageNote';
import styles from './monitor/Monitor.module.scss';

// System status (#1610), drawn as the mockup (neo-web-1610-시안소스/v3, pages2.js M.system): the server's own metrics
// and the open database sessions.
// Tables: `_NEO_STATZ`, V$STORAGE_USAGE, V$SESSION, V$VERSION (api/repository/systemStatus.ts).
// Register: features/tabs/core/screens.ts (kind 'system'), components/screens/index.ts.

const TABS = [
    { value: 'metrics', label: 'workspace.system.metrics.label' },
    { value: 'sessions', label: 'workspace.system.sessions.label' },
] as const;
type Tab = (typeof TABS)[number]['value'];

export const SystemScreen = () => {
    const { t } = useTranslation();
    const sTitle = localizeScreenTitle('system', t);
    const [sTab, setTab] = useState<Tab>('metrics');
    const sIsActive = useActiveTabKind() === 'system';
    const metrics = useMetrics(sIsActive && sTab === 'metrics', SYSTEM_METRICS);
    const sessions = usePolled(readSessions, { active: sIsActive && sTab === 'sessions', every: null });
    return (
        <Screen.Root className={styles.screen} data-testid="screen-system">
            {sTab === 'metrics' ? (
                <MetricsHeader
                    screen="system"
                    title={sTitle}
                    metrics={metrics}
                    aside={metrics.data?.status === 'ok' ? <StorageNote storage={metrics.data.storage} /> : null}
                />
            ) : (
                <Screen.Header
                    title={sTitle}
                    meta={sessions.readAt ? t('workspace.monitor.read-at.hint', { time: dayClock(sessions.readAt, Date.now(), true) }) : ''}
                    actions={<RefreshButton screen="system" reading={sessions.reading} onRefresh={sessions.refresh} />}
                />
            )}
            <MonitorTabs tabs={TABS.map(({ value, label }) => ({ value, label: t(label) }))} value={sTab} onPick={setTab} label={sTitle} testId="system-tab" />
            {sTab === 'metrics' ? (
                <MetricsBody screen="system" metrics={metrics}>
                    {(aMetrics) => <MetricsView metrics={aMetrics} now={metrics.readAt ?? 0} onZoom={metrics.pick} />}
                </MetricsBody>
            ) : (
                <SessionsView data={sessions.data} readAt={sessions.readAt} reason={sessions.reason} onRetry={sessions.refresh} />
            )}
        </Screen.Root>
    );
};
