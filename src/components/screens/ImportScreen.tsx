import { Screen } from '@/design-system/components';

// Import data (#1610) — a frame to fill in: header and body only.
// Tables: `_NEO_IMPORT_JOB` (design ch.1). Four steps: file, column mapping, check, load.
// Register: features/tabs/core/screens.ts (kind 'import'), components/screens/index.ts (renderer).

export const ImportScreen = () => (
    <Screen.Root data-testid="screen-import">
        <Screen.Header title="Import data" />
        <Screen.Body>
            <Screen.Pending />
        </Screen.Body>
    </Screen.Root>
);
