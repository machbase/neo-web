import { useTranslation } from 'react-i18next';
import { localizeScreenTitle } from '@/i18n/tabTitle';
import { Screen } from '@/design-system/components';

// Collection health (#1610) — a frame to fill in: header and body only.
// Tables: No table of its own: reads `_NEO_STATZ` (design ch.1, 2.5).
// Register: features/tabs/core/screens.ts (kind 'collect'), components/screens/index.ts (renderer).

export const CollectScreen = () => {
    const { t } = useTranslation();
    return (
        <Screen.Root data-testid="screen-collect">
            <Screen.Header title={localizeScreenTitle('collect', t)} />
            <Screen.Body>
                <Screen.Pending />
            </Screen.Body>
        </Screen.Root>
    );
};
