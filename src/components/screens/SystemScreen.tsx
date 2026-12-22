import { useTranslation } from 'react-i18next';
import { localizeScreenTitle } from '@/i18n/tabTitle';
import { Screen } from '@/design-system/components';

// System status (#1610) — a frame to fill in: header and body only.
// Tables: No table of its own: reads `_NEO_STATZ`, and `V$STORAGE_USAGE` for storage (design ch.1, 2.5).
// Register: features/tabs/core/screens.ts (kind 'system'), components/screens/index.ts (renderer).

export const SystemScreen = () => {
    const { t } = useTranslation();
    return (
        <Screen.Root data-testid="screen-system">
            <Screen.Header title={localizeScreenTitle('system', t)} />
            <Screen.Body>
                <Screen.Pending />
            </Screen.Body>
        </Screen.Root>
    );
};
