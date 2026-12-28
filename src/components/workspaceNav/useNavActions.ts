import { useCallback, useEffect, useRef } from 'react';
import { useRecoilValue } from 'recoil';
import { gLicense, gSelectedExtension } from '@/recoil/recoil';
import { useManagementTabs, useTabRuntimeCommands, useTabSelector, useTabsRuntimeStore, type GBoardListType } from '@/features/tabs/runtime';
import type { TabsState } from '@/features/tabs/core';
import { SCREEN_TITLES, isScreenKind } from '@/features/tabs/core/screens';
import { newBoardFields } from '@/components/newBoard/useNewBoardOpen';
import { NEW_PANELS, SCREEN_PANEL, type NavItem, type PanelId } from './menu';
import { isListHidden, setListHidden } from './navState';

// What the left menu's items do (#1610) and which one is current.
//
// - panel   opens or closes its side panel, as the old icon column did (the EULA asked first); never current.
// - screen  opens its singleton tab; a screen with a list (library, catalog, stages) opens that list's panel too,
//           and when it is already current with the panel open, the click only closes the panel.
// - tool    the last tab of that kind, or a new editor of it (a New tab turned into one, as its cards do).
// - jsh     the JSH terminal tab, or a new one.
// The current item is the open tab's (one tab, one item). A new panel (a screen's list) belongs to its screen:
// it is as it was left when that screen's tab becomes current, open or hidden, and closes when another does; the
// menu's item always opens it. The existing panels stay open whatever tab is picked.

/** A server's list entry (the shells list Home reads): what a New tab card opens. */
export interface ServerEntry {
    type: string;
    label: string;
    id?: string;
    icon?: string;
    theme?: string;
}

const isJsh = (aEntry: Pick<ServerEntry, 'type' | 'id'>) => aEntry.type === 'term' && aEntry.id === 'JSH';

/** The menu key of a tab: its kind, `jsh` for the JSH terminal. */
const keyOfActive = (aState: TabsState): string => {
    const sPayload = aState.tabById[aState.activeTabId]?.payload;
    if (!sPayload) return '';
    if (sPayload.kind === 'term') return sPayload.shell?.id === 'JSH' ? 'jsh' : 'term';
    return sPayload.kind;
};

/** Opens a side panel from outside the menu (the home screen's "Connect sources"), the way its menu item does. */
const sPanelOpeners = new Set<(aId: PanelId) => boolean>();
/** True once it is open: with the EULA to agree to first, it is not. */
export const requestSidePanel = (aId: PanelId) => [...sPanelOpeners].map((aOpen) => aOpen(aId)).includes(true);
/** For another row of a screen's list: opens the list, with the focus in its search field (side/Catalog/ListSearch). */
export const chooseFromList = (aId: PanelId) => {
    if (requestSidePanel(aId)) requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-list-search]')?.focus());
};

export interface NavActionsProps {
    pOpenSideBar: () => void;
    pCloseSideBar: () => void;
    pIsSidebar: boolean;
    pSetEula: (open: boolean) => void;
    pTabList: readonly ServerEntry[] | undefined;
}

export const useNavActions = ({ pOpenSideBar, pCloseSideBar, pIsSidebar, pSetEula, pTabList }: NavActionsProps) => {
    const sSelectedExtension = useRecoilValue(gSelectedExtension);
    const sLicense = useRecoilValue(gLicense);
    const { selectSidePanel, selectTab, updateBoards } = useTabRuntimeCommands();
    const { commands } = useTabsRuntimeStore();
    const { open: openPage } = useManagementTabs();
    const sCurrent = useTabSelector(keyOfActive);

    const sHasJsh = !!pTabList?.some(isJsh);
    const isPanelOpen = (aId: PanelId | undefined) => !!aId && pIsSidebar && sSelectedExtension === aId;

    // Changing the side panel asks for the EULA first, as the old icon column did.
    const canChangePanel = () => {
        pSetEula(true);
        return !sLicense?.eulaRequired;
    };
    const openPanel = (aId: PanelId) => {
        setListHidden(aId, false);
        if (!pIsSidebar) pOpenSideBar();
        selectSidePanel(aId);
    };
    const closePanel = () => {
        selectSidePanel('');
        pCloseSideBar();
    };
    const closeNewPanel = () => {
        if (pIsSidebar && (NEW_PANELS as readonly string[]).includes(sSelectedExtension)) closePanel();
    };

    /** The last tab (in tab order) that matches. */
    const lastTab = (aMatch: (aState: TabsState, aId: string) => boolean) => {
        const sState = commands.getState();
        return [...sState.order].reverse().find((aId) => aMatch(sState, aId));
    };
    /** A new tab of the entry's kind: a New tab, turned into it as picking its card would. */
    const openNew = (aEntry: ServerEntry) => {
        const sId = commands.openTab({ kind: 'new' });
        const sFields = newBoardFields(aEntry) as unknown as Partial<GBoardListType>;
        updateBoards((aBoards) => aBoards.map((aBoard) => (aBoard.id === sId ? { ...aBoard, ...sFields, id: sId } : aBoard)));
    };
    const entryFor = (aType: string, aLabel: string): ServerEntry =>
        pTabList?.find((aEntry) => (aType === 'jsh' ? isJsh(aEntry) : aEntry.type === aType)) ?? { type: aType, label: aLabel };

    const run = (aItem: NavItem) => {
        switch (aItem.opens) {
            case 'panel': {
                if (!canChangePanel()) return;
                if (isPanelOpen(aItem.panel)) closePanel();
                else openPanel(aItem.panel);
                return;
            }
            case 'screen': {
                if (aItem.panel && sCurrent === aItem.key && isPanelOpen(aItem.panel)) {
                    if (canChangePanel()) closePanel();
                    return;
                }
                openPage(aItem.key, { name: SCREEN_TITLES[aItem.key], code: undefined, savedCode: false });
                if (aItem.panel) {
                    if (canChangePanel()) openPanel(aItem.panel);
                } else closeNewPanel();
                return;
            }
            case 'tool': {
                const sId = lastTab((aState, aId) => aState.tabById[aId as keyof TabsState['tabById']]?.payload.kind === aItem.key);
                if (sId) selectTab(sId);
                else openNew(entryFor(aItem.key, aItem.label));
                closeNewPanel();
                return;
            }
            case 'jsh': {
                const sId = lastTab((aState, aId) => {
                    const sPayload = aState.tabById[aId as keyof TabsState['tabById']]?.payload;
                    return sPayload?.kind === 'term' && sPayload.shell?.id === 'JSH';
                });
                if (sId) selectTab(sId);
                else openNew(entryFor('jsh', aItem.label));
                closeNewPanel();
                return;
            }
        }
    };

    // A screen's list follows its tab: picking the tab (in the tab bar too) puts it as it was left there, another tab
    // closes it. While the screen is current, what becomes of its list is remembered; another panel over it is not.
    const sShown = pIsSidebar ? sSelectedExtension : '';
    const sPanelRef = useRef({ eulaRequired: !!sLicense?.eulaRequired, openPanel, closePanel });
    sPanelRef.current = { eulaRequired: !!sLicense?.eulaRequired, openPanel, closePanel };
    const sSeenRef = useRef<string>();
    useEffect(() => {
        const sHasArrived = sSeenRef.current !== sCurrent;
        sSeenRef.current = sCurrent;
        const sNow = sPanelRef.current;
        if (sNow.eulaRequired) return;
        const sList = isScreenKind(sCurrent) ? SCREEN_PANEL[sCurrent] : undefined;
        if (!sHasArrived) {
            if (sList && (sShown === '' || sShown === sList)) setListHidden(sList, sShown === '');
        } else if (sList && !isListHidden(sList)) {
            if (sShown !== sList) sNow.openPanel(sList);
        } else if ((NEW_PANELS as readonly string[]).includes(sShown)) sNow.closePanel();
    }, [sCurrent, sShown]);

    // requestSidePanel: open (never toggle) the panel, the EULA asked first as for a menu item.
    useEffect(() => {
        const sOpen = (aId: PanelId) => {
            if (!canChangePanel()) return false;
            openPanel(aId);
            return true;
        };
        sPanelOpeners.add(sOpen);
        return () => void sPanelOpeners.delete(sOpen);
    });

    // A closed side bar has no panel (as before).
    useEffect(() => {
        if (!pIsSidebar) selectSidePanel('');
    }, [pIsSidebar, selectSidePanel]);

    const isCurrent = useCallback((aItem: NavItem) => aItem.opens !== 'panel' && aItem.key === sCurrent, [sCurrent]);
    const isVisible = useCallback((aItem: NavItem) => aItem.opens !== 'jsh' || sHasJsh, [sHasJsh]);

    return { run, isCurrent, isVisible, isPanelOpen };
};
