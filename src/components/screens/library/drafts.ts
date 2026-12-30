import { useSyncExternalStore } from 'react';
import { accountName } from '@/api/repository/sysTable';

// What was changed in My workspace and not saved yet (#1610), by document. Kept outside the screen, so that it is there
// after another document, or another tab, was looked at. Not in Recoil: its value reaches a field a moment after the key
// that made it, and letters typed fast are lost. Gone when the page is read again.

export interface Draft {
    /** The version it was made from. */
    base: number;
    text: string;
}

/** Of the account signed in: another may sign in without the page being read again. */
let sAccount = '';
let sDrafts = new Map<string, Draft>();
const sKept = new Map<string, Map<string, Draft>>();
const sListeners = new Set<() => void>();

const drafts = () => {
    const sNow = accountName();
    if (sNow !== sAccount) {
        sAccount = sNow;
        sDrafts = sKept.get(sNow) ?? new Map<string, Draft>();
        sKept.set(sNow, sDrafts);
    }
    return sDrafts;
};
const put = (aId: string, aDraft: Draft | undefined) => {
    if (aDraft) drafts().set(aId, aDraft);
    else if (!drafts().delete(aId)) return;
    sListeners.forEach((aListener) => aListener());
};
const subscribe = (aListener: () => void) => {
    sListeners.add(aListener);
    return () => void sListeners.delete(aListener);
};

export const readDraft = (aId: string): Draft | undefined => drafts().get(aId);
export const useDraft = (aId: string) => useSyncExternalStore(subscribe, () => readDraft(aId));

/** Keeps the text as it is now. One like the version that is the latest is no change: there is nothing to save. */
export const changeDraft = (aDoc: { id: string; version: number; content: string }, aText: string) =>
    put(aDoc.id, aText === aDoc.content ? undefined : { base: readDraft(aDoc.id)?.base ?? aDoc.version, text: aText });

export const dropDraft = (aId: string) => put(aId, undefined);

/** `aText` is in, as that version: what was typed while it was on its way goes on from there. */
export const settleDraft = (aId: string, aVersion: number, aText: string) => {
    const sDraft = readDraft(aId);
    if (sDraft) put(aId, sDraft.text === aText ? undefined : { base: aVersion, text: sDraft.text });
};

/** That version holds what the one before it did, as a new name does: what was made from that one goes on from it. */
export const carryDraft = (aId: string, aVersion: number) => {
    const sDraft = readDraft(aId);
    if (sDraft?.base === aVersion - 1) put(aId, { ...sDraft, base: aVersion });
};

/** For the tests: as when the page is read. */
export const clearDrafts = () => {
    sKept.clear();
    sAccount = '';
};
