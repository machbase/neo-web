import { useSyncExternalStore } from 'react';
import type { CatalogRange } from '@/api/repository/catalog';
import { baseSourceKey, sourceKey, type StudioSource } from '@/api/repository/studio';
import type { WorkspaceDoc } from '@/api/repository/workspaceDocs';
import { registerTabSessionExit } from '@/features/tabs/runtime/sessionExit';
import { getUserName } from '@/utils';
import { decodeStudio, emptySetup, encodeStudio, MAX_SOURCES, normalizeDiff, type StudioDiff, type StudioSetup } from './studioModel';

// One analysis at a time (#1610), kept outside the tab: it is there when Analysis studio is opened again. A reload of
// the page keeps it too, with the document it belongs to, since a comparison is a minute's picking.

export type StudioDoc = Pick<WorkspaceDoc, 'id' | 'name' | 'version'>;
export interface StudioState {
    setup: StudioSetup;
    /** The document of My workspace it was opened from or saved as. */
    doc?: StudioDoc;
    /** The content of `doc` at its version. */
    saved?: string;
    /** The part dragged over on a chart. It is not saved. */
    zoom?: CatalogRange;
    /** A document asked for while there are changes to lose. */
    asked?: { doc: StudioDoc; content: string };
}

const KEY = 'neo.studio';

const restore = (): StudioState => {
    try {
        const { user, content, doc, saved } = JSON.parse(sessionStorage.getItem(KEY) ?? '');
        // another account's
        if (user === getUserName()) return { setup: decodeStudio(content), doc, saved };
    } catch {
        // nothing kept, or not readable
    }
    return { setup: emptySetup() };
};

let sState: StudioState | undefined;
let sDraftId = 0;
let sUncertainNames: string[] = [];
let sUncertainDoc: { id: string; version: number } | undefined;
const sListeners = new Set<() => void>();
const subscribe = (aListener: () => void) => {
    sListeners.add(aListener);
    return () => void sListeners.delete(aListener);
};
export const getStudio = (): StudioState => (sState ??= restore());
export const useStudio = () => useSyncExternalStore(subscribe, getStudio);
export const getStudioDraftId = () => sDraftId;
export const getStudioUncertainNames = (): readonly string[] => sUncertainNames;
export const markStudioUncertainName = (aName: string, aExpectedDraftId?: number) => {
    if (aExpectedDraftId !== undefined && aExpectedDraftId !== sDraftId) return;
    const sTrimmed = aName.trim();
    const sKey = sTrimmed.toLowerCase();
    if (!sKey || sUncertainNames.some((aOne) => aOne.toLowerCase() === sKey)) return;
    sUncertainNames = [...sUncertainNames, sTrimmed];
    sListeners.forEach((aListener) => aListener());
};
export const markStudioUncertainDoc = (aDoc: Pick<StudioDoc, 'id' | 'version'>, aExpectedDraftId?: number) => {
    if (aExpectedDraftId !== undefined && aExpectedDraftId !== sDraftId) return;
    sUncertainDoc = { id: aDoc.id, version: aDoc.version };
    sListeners.forEach((aListener) => aListener());
};
export const isStudioUncertainDoc = (aDoc?: Pick<StudioDoc, 'id' | 'version'>) =>
    !!aDoc && !!sUncertainDoc && sUncertainDoc.id === aDoc.id && sUncertainDoc.version === aDoc.version;

const set = (aNext: StudioState) => {
    sState = aNext;
    try {
        const { setup, doc, saved } = aNext;
        sessionStorage.setItem(KEY, JSON.stringify({ user: getUserName(), content: encodeStudio(setup), doc, saved }));
    } catch {
        // no room: a reload starts empty
    }
    sListeners.forEach((aListener) => aListener());
};
registerTabSessionExit(() => {
    sDraftId += 1;
    sUncertainNames = [];
    sUncertainDoc = undefined;
    sState = undefined;
    sessionStorage.removeItem(KEY);
    sListeners.forEach((aListener) => aListener());
});

export const isStudioChanged = ({ setup, doc, saved }: StudioState) => (doc ? encodeStudio(setup) !== saved : setup.sources.length > 0);

/** Remaps `diff` indices after removing a source at `aRemovedAt`, dropping `diff` when either endpoint is removed. */
const remapDiffOnRemove = (aDiff: StudioDiff | undefined, aRemovedAt: number, aNextCount: number): StudioDiff | undefined => {
    if (!aDiff || aNextCount < 2) return undefined;
    if (aDiff.left === aRemovedAt || aDiff.right === aRemovedAt) return undefined;
    const shift = (aIndex: number) => (aIndex > aRemovedAt ? aIndex - 1 : aIndex);
    return normalizeDiff({ left: shift(aDiff.left), right: shift(aDiff.right), metric: aDiff.metric }, aNextCount);
};

/** Another period or other sources are looked at as a whole again. */
export const changeSetup = (aPart: Partial<StudioSetup>) => {
    const sNow = getStudio();
    const sNext: StudioSetup = { ...sNow.setup, ...aPart };
    const sDiff = normalizeDiff(sNext.diff, sNext.sources.length);
    const setup: StudioSetup = { ...sNext, ...(sDiff ? { diff: sDiff } : { diff: undefined }) };
    if (!setup.diff) delete setup.diff;
    if (!setup.layout || setup.layout === 'auto') delete setup.layout;
    set({ ...sNow, setup, zoom: 'sources' in aPart || 'period' in aPart ? undefined : sNow.zoom });
};
export const setZoom = (zoom?: CatalogRange) => set({ ...getStudio(), zoom });

/** Whether `aCandidate` duplicates `aExisting`: distinct explicit value columns on the same base source are allowed. */
const isDuplicateSource = (aExisting: StudioSource, aCandidate: StudioSource): boolean => {
    if (sourceKey(aExisting) === sourceKey(aCandidate)) return true;
    // Unresolved entry without `value` duplicates an existing entry of the same base only when candidate has no value.
    return !aCandidate.value && baseSourceKey(aExisting) === baseSourceKey(aCandidate);
};

/** Puts them after the ones there are. Tells which went in, which were in already, and which found no room. */
export const addSources = (aSources: readonly StudioSource[]) => {
    const sList = [...getStudio().setup.sources];
    const sResult = { added: [] as StudioSource[], present: [] as StudioSource[], left: [] as StudioSource[] };
    for (const aSource of aSources) {
        if (sList.some((aOther) => isDuplicateSource(aOther, aSource))) sResult.present.push(aSource);
        else if (sList.length >= MAX_SOURCES) sResult.left.push(aSource);
        else {
            sList.push(aSource);
            sResult.added.push(aSource);
        }
    }
    if (sResult.added.length) changeSetup({ sources: sList });
    return sResult;
};

/** Removes a source by its index or matching key, remapping any diff pair cleanly. */
export const removeSourceAt = (aIndex: number) => {
    const { setup } = getStudio();
    if (aIndex < 0 || aIndex >= setup.sources.length) return;
    const sNext = setup.sources.filter((_, i) => i !== aIndex);
    changeSetup({ sources: sNext, diff: remapDiffOnRemove(setup.diff, aIndex, sNext.length) });
};

export const removeSource = (aSource: StudioSource) => {
    const sIndex = getStudio().setup.sources.findIndex((aOther) => sourceKey(aOther) === sourceKey(aSource));
    if (sIndex >= 0) removeSourceAt(sIndex);
};

/** Another column of the source at `aIndex`: keeps the period and zoom, preventing exact duplicate (source, value) pairs. */
export const changeColumnAt = (aIndex: number, aPart: { value?: string; time?: string }) => {
    const { setup, zoom } = getStudio();
    const sTarget = setup.sources[aIndex];
    if (!sTarget) return;
    const sUpdated: StudioSource = { ...sTarget, ...aPart };
    // Avoid collapsing two slots into the exact same (source, value) pair.
    if (setup.sources.some((aOther, i) => i !== aIndex && sourceKey(aOther) === sourceKey(sUpdated))) return;
    changeSetup({ sources: setup.sources.map((aOther, i) => (i === aIndex ? sUpdated : aOther)) });
    setZoom(zoom);
};

/** Another column of the same source: the period and the part on screen stay. */
export const changeColumn = (aSource: StudioSource, aPart: { value?: string; time?: string }) => {
    const sIndex = getStudio().setup.sources.findIndex((aOther) => sourceKey(aOther) === sourceKey(aSource));
    if (sIndex >= 0) changeColumnAt(sIndex, aPart);
};

/** Resolves default columns discovered for an unresolved source; deduplicates cleanly if another slot already holds that exact (source, value). */
export const resolveSource = (aSource: StudioSource, aPart: { value?: string; time?: string }) => {
    const { setup, zoom } = getStudio();
    const sIndex = setup.sources.findIndex((aOther) => sourceKey(aOther) === sourceKey(aSource));
    if (sIndex < 0) return;
    const sTarget = setup.sources[sIndex];
    const sUpdated: StudioSource = { ...sTarget, ...aPart };
    const sCollides = setup.sources.some((aOther, i) => i !== sIndex && sourceKey(aOther) === sourceKey(sUpdated));
    if (sCollides) {
        if (!sTarget.value) {
            const sNext = setup.sources.filter((_, i) => i !== sIndex);
            changeSetup({ sources: sNext, diff: remapDiffOnRemove(setup.diff, sIndex, sNext.length) });
            setZoom(zoom);
        }
        return;
    }
    changeSetup({ sources: setup.sources.map((aOther, i) => (i === sIndex ? sUpdated : aOther)) });
    setZoom(zoom);
};

export const newStudio = () => {
    sDraftId += 1;
    sUncertainNames = [];
    sUncertainDoc = undefined;
    set({ setup: emptySetup() });
};
/** `aContent` is the document's at that version. Throws when it is not an analysis. */
export const loadStudio = (doc: StudioDoc, aContent: string) => {
    const setup = decodeStudio(aContent);
    sDraftId += 1;
    sUncertainNames = [];
    sUncertainDoc = undefined;
    // as this screen writes it: another way of writing it is no change
    set({ setup, doc, saved: encodeStudio(setup) });
};
/** Loads the document, or asks first when that would lose something. One that is here already stays as it is. */
export const openStudio = (aDoc: StudioDoc, aContent: string) => {
    const sNow = getStudio();
    if (sNow.doc?.id === aDoc.id && sNow.doc.version === aDoc.version) return;
    if (!isStudioChanged(sNow)) return loadStudio(aDoc, aContent);
    decodeStudio(aContent);
    askStudio({ doc: aDoc, content: aContent });
};
/** `aContent` is what was sent; the screen may have been changed since. Ignored when another draft has taken over. */
export const settleStudio = (doc: StudioDoc, aContent: string, aExpectedDraftId?: number): boolean => {
    if (aExpectedDraftId !== undefined && aExpectedDraftId !== sDraftId) return false;
    sUncertainDoc = undefined;
    set({ ...getStudio(), doc, saved: aContent });
    return true;
};
export const askStudio = (asked: StudioState['asked']) => set({ ...getStudio(), asked });

/** The document has another name at `aDoc.version`; the version before it was the same but for that. */
export const renameStudio = (aDoc: StudioDoc) => {
    const sNow = getStudio();
    if (sNow.doc?.id !== aDoc.id) return;
    set({ ...sNow, doc: { ...aDoc, version: sNow.doc.version === aDoc.version - 1 ? aDoc.version : sNow.doc.version } });
};
/** After a newer version: what is here is saved over it. */
export const relinkStudio = (doc: StudioDoc) => {
    sUncertainDoc = undefined;
    set({ ...getStudio(), doc, saved: '' });
};
export const unlinkStudio = () => {
    sUncertainDoc = undefined;
    set({ ...getStudio(), doc: undefined, saved: undefined });
};
