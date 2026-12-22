import { Screen } from '@/design-system/components';

// Query history (#1610) — a frame to fill in: header and body only.
// Tables: `_NEO_QUERY_HISTORY` (design ch.1). A 14-day bar (succeeded, cancelled, failed) and a table by day; a row opens its detail under it.
// Register: features/tabs/core/screens.ts (kind 'history'), components/screens/index.ts (renderer).

export const HistoryScreen = () => (
    <Screen.Root data-testid="screen-history">
        <Screen.Header title="Query history" />
        <Screen.Body>
            <Screen.Pending />
        </Screen.Body>
    </Screen.Root>
);
