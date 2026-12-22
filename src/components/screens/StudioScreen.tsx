import { useTranslation } from 'react-i18next';
import { localizeScreenTitle } from '@/i18n/tabTitle';
import { Screen } from '@/design-system/components';

// Analysis studio (#1610) — a frame to fill in: header and body only.
// Tables: No table of its own; saved as a workspace document of the existing kind `analysis` (design ch.6.2). Reads the engine's STAGE and tables (design 2.5).
// Register: features/tabs/core/screens.ts (kind 'studio'), components/screens/index.ts (renderer).

export const StudioScreen = () => {
    const { t } = useTranslation();
    return (
        <Screen.Root data-testid="screen-studio">
            <Screen.Header title={localizeScreenTitle('studio', t)} />
            <Screen.Body>
                <Screen.Pending />
            </Screen.Body>
        </Screen.Root>
    );
};
