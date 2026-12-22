import { useTranslation } from 'react-i18next';
import { localizeScreenTitle } from '@/i18n/tabTitle';
import { Screen } from '@/design-system/components';

// Import data (#1610) — a frame to fill in: header and body only.
// Tables: `_NEO_IMPORT_JOB` (design ch.1). Four steps: file, column mapping, check, load.
// Register: features/tabs/core/screens.ts (kind 'import'), components/screens/index.ts (renderer).

export const ImportScreen = () => {
    const { t } = useTranslation();
    return (
        <Screen.Root data-testid="screen-import">
            <Screen.Header title={localizeScreenTitle('import', t)} />
            <Screen.Body>
                <Screen.Pending />
            </Screen.Body>
        </Screen.Root>
    );
};
