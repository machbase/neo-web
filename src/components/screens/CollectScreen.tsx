import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { Screen } from '@/design-system/components';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { localizeScreenTitle } from '@/i18n/tabTitle';
import { MetricsBody, MetricsHeader, RefreshButton } from './monitor/MetricsPage';
import { MonitorTabs } from './monitor/MonitorTabs';
import { dayClock } from './monitor/monitorFormat';
import { useMetrics } from './monitor/useMetrics';
import { FlowView } from './collect/FlowView';
import { FLOW_METRICS } from './collect/metricNames';
import { TagHealthView } from './collect/TagHealthView';
import { useTagHealth } from './collect/useTagHealth';
import styles from './monitor/Monitor.module.scss';

// Collection health (#1610), drawn as the mockup (neo-web-1610-시안소스/v3, pages2.js M.collect and more.js): the append
// traffic of the whole server, and whether each tag of a table still gets its readings.
// Tables: `_NEO_STATZ` (api/repository/systemStatus.ts), V$<TABLE>_STAT and the table itself for an opened tag
// (api/repository/collectHealth.ts). Register: features/tabs/core/screens.ts (kind 'collect'), components/screens/index.ts.

const TABS = [
    { value: 'flow', label: 'workspace.collect.flow.label' },
    { value: 'tags', label: 'workspace.collect.tags.label' },
] as const;
type Tab = (typeof TABS)[number]['value'];

export const CollectScreen = () => {
    const { t } = useTranslation();
    const sTitle = localizeScreenTitle('collect', t);
    const [sTab, setTab] = useState<Tab>('flow');
    const sIsActive = useActiveTabKind() === 'collect';
    const metrics = useMetrics(sIsActive && sTab === 'flow', FLOW_METRICS);
    const health = useTagHealth(sIsActive && sTab === 'tags');
    const { stats } = health;
    return (
        <Screen.Root className={styles.screen} data-testid="screen-collect">
            {sTab === 'flow' ? (
                <MetricsHeader screen="collect" title={sTitle} metrics={metrics} />
            ) : (
                <Screen.Header
                    title={sTitle}
                    meta={stats.readAt ? t('workspace.monitor.read-at.hint', { time: dayClock(stats.readAt, Date.now(), true) }) : ''}
                    actions={<RefreshButton screen="collect" reading={stats.reading || health.tables.reading} onRefresh={health.refresh} />}
                />
            )}
            <MonitorTabs tabs={TABS.map(({ value, label }) => ({ value, label: t(label) }))} value={sTab} onPick={setTab} label={sTitle} testId="collect-tab" />
            {sTab === 'flow' ? (
                <MetricsBody screen="collect" metrics={metrics}>
                    {(aMetrics) => <FlowView metrics={aMetrics} now={metrics.readAt ?? 0} onZoom={metrics.pick} />}
                </MetricsBody>
            ) : (
                <TagHealthView health={health} />
            )}
        </Screen.Root>
    );
};
