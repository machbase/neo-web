import { Screen } from '@/design-system/components';

// My workspace (#1610) — a frame to fill in: header and body only.
// Tables: `_NEO_WS_ACCESS`, `_NEO_WS_REVISION` (design ch.1). The list is the side panel (LibraryPanel in panels.tsx); the body is the picked document: its content, the accounts it is shared with, its versions.
// Register: features/tabs/core/screens.ts (kind 'library'), components/screens/index.ts (renderer).

export const LibraryScreen = () => (
    <Screen.Root data-testid="screen-library">
        <Screen.Header title="My workspace" />
        <Screen.Body>
            <Screen.Pending />
        </Screen.Body>
    </Screen.Root>
);
