import { useState, type ReactNode } from 'react';
import { RecoilRoot, type MutableSnapshot } from 'recoil';
import { createTabsRuntimeStore, TabsRuntimeProvider, type TabsRuntimeOptions } from './zustandTabStore';
import type { GBoardListType } from './types';
import { TabSessionExitBridge } from './TabSessionExitBridge';
import { useTabBoards, useSelectedTabId } from './hooks';

export function withConfirmedBaseline<T extends Pick<GBoardListType, 'path' | 'name' | 'savedCode'>>(board: T) {
    return {
        ...board,
        savedBaseline: {
            status: 'confirmed', value: board.savedCode, fileRef: { path: board.path, name: board.name },
            token: expect.any(String), observedAt: expect.any(Number),
        },
    };
}

export interface TabsTestRootProps extends TabsRuntimeOptions {
    /** Optional initializer for remaining NON-TAB Recoil atoms (e.g. gFileTree, gTimerList). */
    initializeState?: (snapshot: MutableSnapshot) => void;
    children: ReactNode;
}

export function TabsTestRoot({
    initialBoards,
    initialSelectedTab,
    initializeState,
    children,
}: TabsTestRootProps) {
    const [store] = useState(() => createTabsRuntimeStore({ initialBoards, initialSelectedTab }));
    return (
        <TabsRuntimeProvider store={store}>
            <RecoilRoot initializeState={initializeState}>
                <TabSessionExitBridge />
                {children}
            </RecoilRoot>
        </TabsRuntimeProvider>
    );
}

export function TabsStateObserver({
    onChange,
}: {
    onChange: (state: { boards: GBoardListType[]; selectedTabId: string }) => void;
}) {
    const boards = useTabBoards();
    const selectedTabId = useSelectedTabId();
    onChange({ boards, selectedTabId });
    return null;
}
