import { useTranslation } from 'react-i18next';
import { LuRefreshCw, LuSearch } from 'react-icons/lu';
import { Button, Input, Screen, type ScreenTableColumn } from '@/design-system/components';

// Load history (#1610) — a frame to fill in. It also shows each part of the shared frame
// (design-system/components/Screen) in its place, with no data: header with a meta line and a button,
// filter row, section label, a thin-line card holding the table, and the detail card on the right.
// The empty, error and no-permission states are Screen.State (see Screen/index.test.tsx).
// Tables: `_NEO_IMPORT_JOB` (design ch.1). One row per job; a running job is shown large.
// Register: features/tabs/core/screens.ts (kind 'loads'), components/screens/index.ts (renderer).

interface LoadJob {
    id: string;
}

const NO_JOBS: readonly LoadJob[] = [];

export const LoadsScreen = () => {
    const { t } = useTranslation();
    const columns: readonly ScreenTableColumn<LoadJob>[] = [
        { key: 'table', label: t('workspace.loads.table.label') },
        { key: 'file', label: t('workspace.loads.file.label') },
        { key: 'rows', label: t('workspace.loads.rows.label'), align: 'right' },
        { key: 'status', label: t('workspace.loads.status.label') },
        { key: 'started', label: t('workspace.loads.started.label') },
    ];

    return (
        <Screen.Root data-testid="screen-loads">
            <Screen.Header
                title={t('workspace.loads.title')}
                meta={t('workspace.pending.message')}
                actions={
                    <Button variant="secondary" size="sm" icon={<LuRefreshCw size={14} />} disabled>
                        {t('dashboard-controls.refresh.label')}
                    </Button>
                }
            />
            <Screen.FilterBar>
                <Input size="sm" leftIcon={<LuSearch size={14} />} placeholder={t('workspace.loads.search.placeholder')} aria-label={t('workspace.loads.search.placeholder')} disabled />
            </Screen.FilterBar>
            <Screen.Body>
                <Screen.SectionLabel>{t('workspace.loads.jobs.title')}</Screen.SectionLabel>
                <Screen.Split
                    detail={
                        <Screen.Detail title={t('workspace.loads.detail.title')}>
                            <Screen.Pending />
                        </Screen.Detail>
                    }
                >
                    <Screen.Card flush>
                        <Screen.Table
                            columns={columns}
                            rows={NO_JOBS}
                            rowKey={(aJob) => aJob.id}
                            empty={
                                // the empty state of the shared frame, in its place: what is missing and where to start
                                <Screen.State variant="empty" title={t('workspace.loads.empty.title')}>
                                    {t('workspace.loads.empty.body')}
                                </Screen.State>
                            }
                        />
                    </Screen.Card>
                </Screen.Split>
            </Screen.Body>
        </Screen.Root>
    );
};
