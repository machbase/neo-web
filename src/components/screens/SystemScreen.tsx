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
import { SqlErrorsView } from './system/SqlErrorsView';

// System status (#1610), drawn as the mockup (neo-web-1610-시안소스/v3, pages2.js M.system): the server's own metrics,
// the open database sessions, and the SQL that failed since this sign-in.
// Tables: `_NEO_STATZ`, V$STORAGE_USAGE, V$SESSION, V$VERSION (api/repository/systemStatus.ts). Failed SQL is in memory
// (api/repository/sqlErrors.ts). Register: features/tabs/core/screens.ts (kind 'system'), components/screens/index.ts.

const TABS = [
    { value: 'metrics', label: 'workspace.system.metrics.label' },
    { value: 'sessions', label: 'workspace.system.sessions.label' },
    { value: 'errors', label: 'workspace.system.errors.label' },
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
        <Screen.Root data-testid="screen-system">
            {sTab === 'metrics' ? (
                <MetricsHeader screen="system" title={sTitle} metrics={metrics} />
            ) : sTab === 'sessions' ? (
                <Screen.Header
                    title={sTitle}
                    meta={sessions.readAt ? t('workspace.monitor.read-at.hint', { time: dayClock(sessions.readAt, Date.now(), true) }) : ''}
                    actions={<RefreshButton screen="system" reading={sessions.reading} onRefresh={sessions.refresh} />}
                />
            ) : (
                <Screen.Header title={sTitle} />
            )}
            <MonitorTabs tabs={TABS.map(({ value, label }) => ({ value, label: t(label) }))} value={sTab} onPick={setTab} label={sTitle} testId="system-tab" />
            {sTab === 'metrics' ? (
                <MetricsBody screen="system" metrics={metrics}>
                    {(aMetrics) => (
                        <MetricsView metrics={aMetrics} isLive={typeof metrics.period === 'string'} now={metrics.readAt ?? 0} onZoom={metrics.pick} />
                    )}
                </MetricsBody>
            ) : sTab === 'sessions' ? (
                <SessionsView data={sessions.data} readAt={sessions.readAt} reason={sessions.reason} onRetry={sessions.refresh} />
            ) : (
                <SqlErrorsView />
            )}
        </Screen.Root>
    );
};
