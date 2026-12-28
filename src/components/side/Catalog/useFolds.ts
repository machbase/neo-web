import { useCallback, useEffect, useState } from 'react';
import { useLocalStorage } from '@/hooks/useLocalStorage';

type Turned = ReadonlySet<string>;
const NONE: Turned = new Set();
const turn = (aTurned: Turned, aGroup: string): Turned => (aTurned.has(aGroup) ? new Set([...aTurned].filter((aOne) => aOne !== aGroup)) : new Set([...aTurned, aGroup]));
const noneShut = () => false;

/**
 * The folded groups of a list (#1610), remembered in this browser under `aKey` when there is one. A group starts open,
 * unless `aIsShut` (a stable function) says it starts folded: only those turned from how they start are kept. Looking for
 * something (`aLookedFor`: a search, a filter) starts with every group open and has folds of its own: no match hides in a
 * group folded before, and the groups are as they were once it is over.
 */
export const useFolds = (aLookedFor: string, aKey?: string, aIsShut: (aGroup: string) => boolean = noneShut) => {
    const { getLocalItem, setLocalItem } = useLocalStorage();
    const [sTurned, setTurned] = useState<Turned>(() => {
        const sKept = aKey ? getLocalItem<unknown>(aKey) : null;
        return Array.isArray(sKept) ? new Set(sKept.map(String)) : NONE;
    });
    const [sAside, setAside] = useState({ lookedFor: aLookedFor, folded: NONE });
    // another search, or none: what was folded for the one before is forgotten, so coming back to it finds every match
    if (sAside.lookedFor !== aLookedFor) setAside({ lookedFor: aLookedFor, folded: NONE });

    useEffect(() => {
        if (aKey) setLocalItem(aKey, [...sTurned]);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [aKey, sTurned]);

    const isFolded = (aGroup: string) => (aLookedFor ? sAside.folded.has(aGroup) : sTurned.has(aGroup) !== aIsShut(aGroup));
    const toggle = (aGroup: string) => {
        if (aLookedFor) setAside({ lookedFor: aLookedFor, folded: turn(sAside.folded, aGroup) });
        else setTurned(turn(sTurned, aGroup));
    };
    /** Opens the groups for what is in them to be seen, now and once the search is over. */
    const unfold = useCallback(
        (...aGroups: string[]) => {
            setTurned((aTurned) => aGroups.filter((aGroup) => aTurned.has(aGroup) !== aIsShut(aGroup)).reduce(turn, aTurned));
            setAside((aOne) => {
                const sFolded = aGroups.filter((aGroup) => aOne.folded.has(aGroup));
                return sFolded.length ? { ...aOne, folded: sFolded.reduce(turn, aOne.folded) } : aOne;
            });
        },
        [aIsShut],
    );

    return { isFolded, toggle, unfold };
};
