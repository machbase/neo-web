import { useCallback, useEffect, useState } from 'react';
import { useLocalStorage } from '@/hooks/useLocalStorage';

type Folded = ReadonlySet<string>;
const NONE: Folded = new Set();
const without = (aFolded: Folded, aGroup: string): Folded => (aFolded.has(aGroup) ? new Set([...aFolded].filter((aOne) => aOne !== aGroup)) : aFolded);

/**
 * The folded groups of a list (#1610), remembered in this browser under `aKey` when there is one. Looking for something
 * (`aLookedFor`: a search, a filter) starts with every group open and has folds of its own: no match hides in a group
 * folded before, and the groups are as they were once it is over.
 */
export const useFolds = (aLookedFor: string, aKey?: string) => {
    const { getLocalItem, setLocalItem } = useLocalStorage();
    const [sFolded, setFolded] = useState<Folded>(() => {
        const sKept = aKey ? getLocalItem<unknown>(aKey) : null;
        return Array.isArray(sKept) ? new Set(sKept.map(String)) : NONE;
    });
    const [sAside, setAside] = useState({ lookedFor: aLookedFor, folded: NONE });
    // another search, or none: what was folded for the one before is forgotten, so coming back to it finds every match
    if (sAside.lookedFor !== aLookedFor) setAside({ lookedFor: aLookedFor, folded: NONE });
    const sNow = aLookedFor ? sAside.folded : sFolded;

    useEffect(() => {
        if (aKey) setLocalItem(aKey, [...sFolded]);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [aKey, sFolded]);

    const toggle = (aGroup: string) => {
        const sNext = sNow.has(aGroup) ? without(sNow, aGroup) : new Set([...sNow, aGroup]);
        if (aLookedFor) setAside({ lookedFor: aLookedFor, folded: sNext });
        else setFolded(sNext);
    };
    /** Opens the group for what is in it to be seen, now and once the search is over. */
    const unfold = useCallback((aGroup: string) => {
        setFolded((aFolded) => without(aFolded, aGroup));
        setAside((aOne) => (aOne.folded.has(aGroup) ? { ...aOne, folded: without(aOne.folded, aGroup) } : aOne));
    }, []);

    return { isFolded: (aGroup: string) => sNow.has(aGroup), toggle, unfold };
};
