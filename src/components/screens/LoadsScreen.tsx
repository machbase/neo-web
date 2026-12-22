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

const COLUMNS: readonly ScreenTableColumn<LoadJob>[] = [
    { key: 'table', label: 'Table' },
    { key: 'file', label: 'File' },
    { key: 'rows', label: 'Rows', align: 'right' },
    { key: 'status', label: 'Status' },
    { key: 'started', label: 'Started' },
];

const NO_JOBS: readonly LoadJob[] = [];

export const LoadsScreen = () => (
    <Screen.Root data-testid="screen-loads">
        <Screen.Header title="Load history" meta="수정 예정" actions={
                <Button variant="secondary" size="sm" icon={<LuRefreshCw size={14} />} disabled>
                    Refresh
                </Button>
            } />
        <Screen.FilterBar>
            <Input size="sm" leftIcon={<LuSearch size={14} />} placeholder="Search jobs" aria-label="Search jobs" disabled />
        </Screen.FilterBar>
        <Screen.Body>
            <Screen.SectionLabel>JOBS</Screen.SectionLabel>
            <Screen.Split
                detail={
                    <Screen.Detail title="Job detail">
                        <Screen.Pending />
                    </Screen.Detail>
                }
            >
                <Screen.Card flush>
                    <Screen.Table
                        columns={COLUMNS}
                        rows={NO_JOBS}
                        rowKey={(aJob) => aJob.id}
                        empty={
                            // the empty state of the shared frame, in its place: what is missing and where to start
                            <Screen.State variant="empty" title="No load jobs yet">
                                Jobs started from Import data are listed here with their rows and status.
                            </Screen.State>
                        }
                    />
                </Screen.Card>
            </Screen.Split>
        </Screen.Body>
    </Screen.Root>
);
