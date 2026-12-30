import { useEffect, useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { Moved } from '@/components/screens/library/useMove';

const keyOf = ({ kind, id }: Moved) => `${kind}:${id}`;
const NONE: ReadonlySet<string> = new Set();

/** On a Mac, Ctrl with a click is its right click. */
const sIsMac = window.navigator.platform.includes('Mac');
const isAdding = ({ metaKey, ctrlKey }: MouseEvent | KeyboardEvent) => (sIsMac ? metaKey : ctrlKey);
/** Whether it is the row's own, and not a button's in it. */
const isOnRow = ({ target }: MouseEvent | KeyboardEvent) => {
    const sButton = (target as HTMLElement).closest('button');
    return !sButton || sButton.matches('[data-side-row]');
};
const isTyping = (aTarget: EventTarget | null) => aTarget instanceof HTMLElement && (aTarget.isContentEditable || aTarget.matches('input, textarea, select'));

/**
 * The documents and folders picked together, of those on screen (`aShown`, in their order): Cmd or Ctrl with a click adds or takes
 * away one, Shift picks all up to it, and Enter does the same from the keyboard. One that is no longer on screen is no longer picked.
 */
export const usePicked = (aShown: readonly Moved[], aIsBusy: boolean) => {
    const [sKeys, setKeys] = useState(NONE);
    /** Where a range starts: the row last clicked. */
    const [sAnchor, setAnchor] = useState('');
    const sPicked = aShown.filter((aOne) => sKeys.has(keyOf(aOne)));
    // folded, filtered away or deleted: it does not come back picked either
    if (sPicked.length !== sKeys.size) setKeys(new Set(sPicked.map(keyOf)));

    const isListening = sPicked.length > 0 && !aIsBusy;
    useEffect(() => {
        if (!isListening) return;
        const handleKey = (aEvent: globalThis.KeyboardEvent) => {
            // a field's, a menu's or a dialog's own
            if (aEvent.key !== 'Escape' || aEvent.defaultPrevented || isTyping(aEvent.target) || document.querySelector('[role="dialog"], [role="menu"]')) return;
            setKeys(NONE);
        };
        document.addEventListener('keydown', handleKey);
        return () => document.removeEventListener('keydown', handleKey);
    }, [isListening]);

    const pick = (aOne: Moved, aIsRange: boolean, aIsAdding: boolean) => {
        const sKey = keyOf(aOne);
        if (aIsRange) {
            const sTo = aShown.findIndex((aItem) => keyOf(aItem) === sKey);
            const sStart = aShown.findIndex((aItem) => keyOf(aItem) === sAnchor);
            const sFrom = sStart < 0 ? sTo : sStart;
            if (sStart < 0) setAnchor(sKey);
            setKeys(new Set([...(aIsAdding ? sKeys : NONE), ...aShown.slice(Math.min(sFrom, sTo), Math.max(sFrom, sTo) + 1).map(keyOf)]));
            return;
        }
        const sNext = new Set(sKeys);
        if (!sNext.delete(sKey)) sNext.add(sKey);
        setKeys(sNext);
        setAnchor(sKey);
    };

    return {
        picked: sPicked,
        isPicked: (aOne: Moved) => sKeys.has(keyOf(aOne)),
        clear: () => setKeys(NONE),
        /** Takes these away: they have moved. */
        drop: (aOnes: readonly Moved[]) =>
            setKeys((aKeys) => {
                const sGone = new Set(aOnes.map(keyOf));
                return new Set([...aKeys].filter((aKey) => !sGone.has(aKey)));
            }),
        /** Of the list: a workspace, or a kind, is not picked, and such a click does not fold it over what is. */
        listPickProps: {
            onClickCapture: (aEvent: MouseEvent) => {
                if ((aEvent.shiftKey || isAdding(aEvent)) && isOnRow(aEvent) && !(aEvent.target as HTMLElement).closest('[data-pick]')) aEvent.stopPropagation();
            },
        },
        /** Of what holds the row of a document or a folder. */
        pickProps: (aOne: Moved) => ({
            'data-pick': '',
            onClickCapture: (aEvent: MouseEvent) => {
                if (!isOnRow(aEvent)) return;
                if (aEvent.shiftKey || isAdding(aEvent)) {
                    aEvent.preventDefault();
                    aEvent.stopPropagation();
                    return pick(aOne, aEvent.shiftKey, isAdding(aEvent));
                }
                setAnchor(keyOf(aOne));
                // a folder only opens and folds
                if (aOne.kind === 'doc') setKeys(NONE);
            },
            onKeyDown: (aEvent: KeyboardEvent) => {
                if (aEvent.key !== 'Enter' || !isAdding(aEvent) || !isOnRow(aEvent)) return;
                aEvent.preventDefault();
                aEvent.stopPropagation();
                pick(aOne, aEvent.shiftKey, true);
            },
        }),
    };
};
