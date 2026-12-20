import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { createTabStore } from './createTabStore';
import type { TabStoreApi } from './createTabStore';

import { createTazBoardSnapshot } from '@/components/tagAnalyzer/persistence/tazBoardSnapshot';
import type { BoardInfo } from '@/components/tagAnalyzer/board/boardModel';
import { isTazEncodedEqual } from '../codecs/tazCodec';
import { isDshContentEqual } from '../codecs/dshCodec';
import type { TazDocument } from '../core';
import { getTabSessionRevision, registerTabSessionExit } from '../runtime/sessionExit';

export const appTabOptions = {
    encodeTazSnapshot: (document: TazDocument) => createTazBoardSnapshot({
        ...document, id: '', type: 'taz', name: '', path: '', code: '', savedCode: false,
    } as BoardInfo).savedCode,
    compareTaz: isTazEncodedEqual,
    compareDashboard: isDshContentEqual,
};
export const defaultTabStore = createTabStore({ ...appTabOptions, initialSessionRevision: getTabSessionRevision() });
// The root error screen survives unmounting of the sidebar and the entire router.
registerTabSessionExit(defaultTabStore.exitSession);

const TabStoreContext = createContext(defaultTabStore);

export function TabStoreProvider({ store = defaultTabStore, children }: { store?: TabStoreApi; children: ReactNode }) {
    return <TabStoreContext.Provider value={store}>{children}</TabStoreContext.Provider>;
}

export function useTabStoreApi(): TabStoreApi {
    return useContext(TabStoreContext);
}
