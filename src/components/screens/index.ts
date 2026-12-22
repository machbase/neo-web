import type { ComponentType } from 'react';
import type { ScreenKind } from '@/features/tabs/core/screens';
import { HomeScreen } from './HomeScreen';
import { LibraryScreen } from './LibraryScreen';
import { HistoryScreen } from './HistoryScreen';
import { CatalogScreen } from './CatalogScreen';
import { StagesScreen } from './StagesScreen';
import { ImportScreen } from './ImportScreen';
import { LoadsScreen } from './LoadsScreen';
import { StudioScreen } from './StudioScreen';
import { SystemScreen } from './SystemScreen';
import { CollectScreen } from './CollectScreen';

// Each workspace screen's component, by its tab kind (features/tabs/core/screens.ts). The tab renderer
// map (mainContent/TabContentRendererMap.tsx) draws a screen tab with the one named here.
export const SCREEN_COMPONENTS: Readonly<Record<ScreenKind, ComponentType>> = {
    home: HomeScreen,
    library: LibraryScreen,
    history: HistoryScreen,
    catalog: CatalogScreen,
    stages: StagesScreen,
    import: ImportScreen,
    loads: LoadsScreen,
    studio: StudioScreen,
    system: SystemScreen,
    collect: CollectScreen,
};
