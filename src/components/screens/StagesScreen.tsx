import { useTranslation } from 'react-i18next';
import { localizeScreenTitle } from '@/i18n/tabTitle';
import { Screen } from '@/design-system/components';

// Stages (#1610) — a frame to fill in: header and body only.
// Tables: No table of its own: the engine's STAGE (design ch.1, 2.5). The list is the side panel (StagesPanel); the body is the file's information, its loads and its first 200 rows.
// Register: features/tabs/core/screens.ts (kind 'stages'), components/screens/index.ts (renderer).

export const StagesScreen = () => {
    const { t } = useTranslation();
    return (
        <Screen.Root data-testid="screen-stages">
            <Screen.Header title={localizeScreenTitle('stages', t)} />
            <Screen.Body>
                <Screen.Pending />
            </Screen.Body>
        </Screen.Root>
    );
};
