import { createContext, useContext, type ReactNode } from 'react';
import { useTabTargetDatabase } from '@/components/database/targetDatabase/useTabTargetDatabase';

export type TabTargetDatabaseValue = ReturnType<typeof useTabTargetDatabase>;

const TabTargetDatabaseContext = createContext<TabTargetDatabaseValue | null>(null);

/**
 * Mounted inside `<Tabs.Panel key={tabId}>` ABOVE the outer `<ErrorBoundary>` with `key={kind}`
 * so outer error auto-recovery preserves the chosen target database while kind swap / tab close /
 * session reset / single-DB transition resets it cleanly.
 */
export function TabTargetDatabaseProvider({ children }: { children: ReactNode }) {
    const value = useTabTargetDatabase();
    return <TabTargetDatabaseContext.Provider value={value}>{children}</TabTargetDatabaseContext.Provider>;
}

export function useOptionalTabTargetDatabase(): TabTargetDatabaseValue | null {
    return useContext(TabTargetDatabaseContext);
}

function LocalTabTargetDatabaseBridge({ children }: { children: (value: TabTargetDatabaseValue) => ReactNode }) {
    const value = useTabTargetDatabase();
    return <>{children(value)}</>;
}

/**
 * Resolves the outer panel-scoped target database when present, or instantiates a single local
 * `useTabTargetDatabase()` when rendered standalone in unit tests (zero duplicate fetches).
 */
export function TabTargetDatabaseResolver({ children }: { children: (value: TabTargetDatabaseValue) => ReactNode }) {
    const provided = useContext(TabTargetDatabaseContext);
    if (provided) return <>{children(provided)}</>;
    return <LocalTabTargetDatabaseBridge>{children}</LocalTabTargetDatabaseBridge>;
}
