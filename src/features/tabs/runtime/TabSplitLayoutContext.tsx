import { createContext, useContext, useState, type PropsWithChildren } from 'react';

function useLayoutState(kind?: string) {
    const [sGroupWidth, setGroupWidth] = useState<(string | number)[]>(() =>
        kind === 'appStore' ? ['75%', '25%'] : ['50%', '50%']
    );
    const [isVertical, setIsVertical] = useState(true);
    return { sGroupWidth, setGroupWidth, isVertical, setIsVertical };
}

const Layout = createContext<ReturnType<typeof useLayoutState> | null>(null);

// The panel outlives both the detail component and its error fallback.
export function TabSplitLayoutProvider({ kind, children }: PropsWithChildren<{ kind: string }>) {
    return <Layout.Provider value={useLayoutState(kind)}>{children}</Layout.Provider>;
}

export function useTabSplitLayout(kind?: string) {
    const local = useLayoutState(kind);
    return useContext(Layout) ?? local;
}
