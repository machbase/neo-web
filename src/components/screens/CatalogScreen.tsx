import { useTranslation } from 'react-i18next';
import { localizeScreenTitle } from '@/i18n/tabTitle';
import { Screen } from '@/design-system/components';

// Data explorer (#1610) — a frame to fill in: header and body only.
// Sources: tables and staged files, picked in the side panel (CatalogPanel). Both open in the same grid (design 4장 5단계).
// Tables: none of its own: the catalog (`M$SYS_TABLES`, `M$SYS_COLUMNS`) and the engine's STAGE (design ch.1, 2.5).
// Register: features/tabs/core/screens.ts (kind 'catalog'), components/screens/index.ts (renderer).

export const CatalogScreen = () => {
    const { t } = useTranslation();
    return (
        <Screen.Root data-testid="screen-catalog">
            <Screen.Header title={localizeScreenTitle('catalog', t)} />
            <Screen.Body>
                <Screen.Pending />
            </Screen.Body>
        </Screen.Root>
    );
};
