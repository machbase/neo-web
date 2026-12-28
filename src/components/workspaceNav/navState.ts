import { useCallback, useState } from 'react';

// What the left menu keeps in the browser: icons only or names too, which groups are folded and which lists hidden.

const MINI_KEY = 'neo.workspaceNav.mini';
const FOLDED_KEY = 'neo.workspaceNav.folded';
const HIDDEN_KEY = 'neo.workspaceNav.hiddenLists';

/** The menu's widths: with names, and icons only (the mockup's). Home sizes the menu's column by these. */
export const NAV_WIDTH = 216;
export const NAV_MINI_WIDTH = 52;

const read = (aKey: string): string | null => {
    try {
        return localStorage.getItem(aKey);
    } catch {
        return null;
    }
};
const write = (aKey: string, aValue: string) => {
    try {
        localStorage.setItem(aKey, aValue);
    } catch {
        // storage off or full: the choice lasts until the page is left
    }
};

/** Focuses the item that opens a side panel; the fold button when its group is folded away. */
export const focusPanelItem = (aPanel: string) => {
    const sNav = document.querySelector('[data-workspace-nav]');
    const sItem = Array.from(sNav?.querySelectorAll<HTMLButtonElement>('button[data-panel]') ?? []).find((aItem) => aItem.dataset.panel === aPanel);
    (sItem ?? sNav?.querySelector<HTMLButtonElement>('button'))?.focus();
};

/** Icons only (true) or names too; remembered in this browser. */
export const useNavMini = (): [boolean, (aMini: boolean) => void] => {
    const [sMini, setMiniState] = useState<boolean>(() => read(MINI_KEY) === '1');
    const setMini = useCallback((aMini: boolean) => {
        setMiniState(aMini);
        write(MINI_KEY, aMini ? '1' : '0');
    }, []);
    return [sMini, setMini];
};

const readSet = (aKey: string): Set<string> => {
    try {
        const sList = JSON.parse(read(aKey) ?? '[]');
        return new Set(Array.isArray(sList) ? sList.filter((aItem) => typeof aItem === 'string') : []);
    } catch {
        return new Set();
    }
};

/** Whether a screen's list was hidden when the screen was last seen; remembered in this browser, each screen its own. */
export const isListHidden = (aPanel: string) => readSet(HIDDEN_KEY).has(aPanel);
export const setListHidden = (aPanel: string, aHidden: boolean) => {
    const sHidden = readSet(HIDDEN_KEY);
    if (sHidden.has(aPanel) === aHidden) return;
    if (aHidden) sHidden.add(aPanel);
    else sHidden.delete(aPanel);
    write(HIDDEN_KEY, JSON.stringify([...sHidden]));
};

/** The folded groups, by title; remembered in this browser. */
export const useNavFolded = (): [ReadonlySet<string>, (aTitle: string) => void] => {
    const [sFolded, setFolded] = useState<ReadonlySet<string>>(() => readSet(FOLDED_KEY));
    const toggle = useCallback((aTitle: string) => {
        setFolded((aPrev) => {
            const sNext = new Set(aPrev);
            if (sNext.has(aTitle)) sNext.delete(aTitle);
            else sNext.add(aTitle);
            write(FOLDED_KEY, JSON.stringify([...sNext]));
            return sNext;
        });
    }, []);
    return [sFolded, toggle];
};
