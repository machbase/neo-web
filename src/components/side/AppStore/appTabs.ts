// The two main-area tabs the App Store panel can open, in one place.
//
// Extracted from `item.tsx` when the package view gained a ⚙ (open the detail
// tab) and a ＋ (open the package's own UI): the catalog card and the package
// view now open the same two tabs from two different components, and a second
// copy of "find the existing appStore tab, otherwise mint one" is how the two
// drift into disagreeing about tab identity.

import { useCallback } from 'react';
import { useTabCommands } from '@/features/tabs/store';
import { useManagementTabs } from '@/features/tabs/runtime';
import type { APP_INFO, PKG_STATUS } from '@/api/repository/appStore';

/** The package DETAIL tab (README, versions, uninstall). At most one, reused. */
export const APP_STORE_TAB_TYPE = 'appStore';
/** A package's own `main.html`, one tab per package. */
export const APP_VIEW_TAB_TYPE = 'appView';

/**
 * Does this URL serve HTML? Used to decide whether a package HAS a UI before
 * offering to open one — a package without `main.html` returns the server's 404
 * page, and a tab pointed at that is worse than a disabled button.
 */
export const checkHtmlExists = async (url: string): Promise<boolean> => {
    try {
        const res = await fetch(url, { method: 'GET', headers: { Accept: 'text/html' } });
        return res.ok && (res.headers.get('content-type')?.includes('text/html') ?? false);
    } catch {
        return false;
    }
};

export const useAppStoreTabs = () => {
    const { openTab } = useTabCommands();

    const { open } = useManagementTabs();
    const openPkgDetailTab = useCallback((app: APP_INFO, status: PKG_STATUS, activate = true) => {
        const code = { app, status };
        open(APP_STORE_TAB_TYPE, { name: 'PKG: ' + app.name, code, savedCode: code }, activate);
    }, [open]);

    /** One tab PER PACKAGE — these are different applications, not one viewer. */
    const openAppViewTab = useCallback((appName: string, activate = true) => {
        openTab({ kind: 'appView', page: { appName } }, activate);
    }, [openTab]);

    return { openPkgDetailTab, openAppViewTab };
};
