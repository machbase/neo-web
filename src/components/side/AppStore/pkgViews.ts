// Open/close/select for the pill switcher, as hooks rather than raw atom writes.
//
// THE INVARIANT THEY EXIST TO HOLD: `gActivePkgView` must always be either `null`
// or a name that is still in `gOpenPkgViews`. Closing the active pill therefore
// has to touch BOTH atoms, and there are three call sites that close one — the ×
// on the pill, a successful uninstall, and the panel itself. Written out at each
// of them, the uninstall path is the one that would eventually forget, leaving
// the panel showing a package view with no pill to leave it by.
//
// Split into three hooks so the components that only WRITE do not subscribe:
// `usePkgCommand` runs inside every catalog card, and having it read the open
// list would re-render the whole catalog each time a pill opens.

import { useCallback } from 'react';
import { useRecoilValue, useSetRecoilState } from 'recoil';
import { gActivePkgView, gOpenPkgViews } from '@/recoil/appStore';
import { probePkgHtml } from './pkgHtml';
import { useAppStoreTabs } from './appTabs';
import { useTabRuntimeCommands } from '@/features/tabs/runtime';
import { useAtomTransaction } from '@/recoil/useAtomTransaction';
import { useClosePkgView } from '@/features/tabs/runtime/TabSessionExitBridge';

export { useClosePkgView };

/**
 * The text a pill shows.
 *
 * `neo-pkg-opcua-client` in a 200px-wide bar is one pill and no room for a
 * second. Every package in the hub carries the same `neo-pkg-` prefix, so it
 * distinguishes nothing while costing eight characters of a very short line.
 *
 * Only that prefix is dropped. Trimming further (a `-client` suffix, say) would
 * be guessing at a convention that does not exist, and two packages could then
 * collapse onto the same label. The full name stays in the pill's `title`.
 *
 * Lives here rather than in PkgPillBar.tsx because a component file that also
 * exports plain functions breaks fast refresh for the whole module.
 */
export const pillLabel = (name: string): string => (name.startsWith('neo-pkg-') ? name.slice('neo-pkg-'.length) : name) || name;

/** Opens a package view, or switches to it when the pill already exists. */
export const useOpenPkgView = () => {
    const transact = useAtomTransaction();
    const { getLatestRequestController } = useTabRuntimeCommands();
    return useCallback((name: string) => {
        if (!name) return;
        getLatestRequestController().invalidate(['focus', 'sidePanel']);
        transact(({ get, set }) => {
            const open = get(gOpenPkgViews);
            if (!open.includes(name)) set(gOpenPkgViews, [...open, name]);
            set(gActivePkgView, name);
        });
    }, [transact, getLatestRequestController]);
};

/**
 * Opens a package view ONLY IF the package has one — i.e. it ships `side.html`.
 *
 * The gate lives here because three call sites need it and each one used to probe
 * for itself: the catalog card, the main area's app-tab sync, and anything else
 * that wants to reveal a package in the panel. A pill for a package with no
 * `side.html` is a permanently empty panel the user has to close again.
 */
export const useRevealPkgView = () => {
    const openView = useOpenPkgView();
    const { getLatestRequestController } = useTabRuntimeCommands();
    return useCallback(async (name: string) => {
        if (!name) return false;
        const requests = getLatestRequestController();
        const app = requests.issue(['appView', name]);
        const sideFocus = requests.issue(['focus', 'sidePanel']);
        try {
            const { side } = await probePkgHtml(name);
            if (!side || !requests.isCurrent(app) || !requests.isCurrent(sideFocus)) return false;
            openView(name);
            return true;
        } finally {
            requests.release(app);
            requests.release(sideFocus);
        }
    }, [openView, getLatestRequestController]);
};

function useSelectSideView() {
    const setActive = useSetRecoilState(gActivePkgView);
    const { getLatestRequestController } = useTabRuntimeCommands();
    return useCallback((name: string | null) => {
        const requests = getLatestRequestController();
        requests.invalidate(['focus', 'sidePanel']);
        setActive(name);
        return requests;
    }, [getLatestRequestController, setActive]);
}

// A pill selects the sidebar immediately. While main.html is being probed,
// a newer main selection can still keep the new tab in the background.
export const useSelectPkgView = () => {
    const selectSideView = useSelectSideView();
    const { openAppViewTab } = useAppStoreTabs();
    return useCallback(async (name: string | null) => {
        const requests = selectSideView(name);
        if (!name) return;
        const app = requests.issue(['appView', name]);
        const mainFocus = requests.issue(['focus', 'main']);
        const sideFocus = requests.issue(['focus', 'sidePanel']);
        try {
            const { main } = await probePkgHtml(name);
            // MainContent reveals the selected app in the sidebar. A newer catalog
            // selection must keep a late tab in the background without cancelling other main requests.
            if (main && requests.isCurrent(app)) openAppViewTab(name, requests.isCurrent(mainFocus) && requests.isCurrent(sideFocus));
        } finally {
            requests.release(app);
            requests.release(mainFocus);
            requests.release(sideFocus);
        }
    }, [selectSideView, openAppViewTab]);
};

// A side-only package has no tab. The transaction closes its pill directly.
export const useClosePkgSession = () => useTabRuntimeCommands().closePkgSession;

/** The full read/write surface, for the panel that renders the bar. */
export const usePkgViews = () => {
    const sOpen = useRecoilValue(gOpenPkgViews);
    const sActive = useRecoilValue(gActivePkgView);
    const openView = useOpenPkgView();
    const closeView = useClosePkgView();
    const selectView = useSelectSideView();

    return { openViews: sOpen, activeView: sActive, openView, closeView, selectView };
};
