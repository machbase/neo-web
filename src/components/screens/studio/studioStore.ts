import { useSyncExternalStore } from 'react';
import type { CatalogRange } from '@/api/repository/catalog';
import { sourceKey, type StudioSource } from '@/api/repository/studio';
import type { WorkspaceDoc } from '@/api/repository/workspaceDocs';
import { registerTabSessionExit } from '@/features/tabs/runtime/sessionExit';
import { getUserName } from '@/utils';
import { decodeStudio, emptySetup, encodeStudio, MAX_SOURCES, type StudioSetup } from './studioModel';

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
const sListeners = new Set<() => void>();
const subscribe = (aListener: () => void) => {
    sListeners.add(aListener);
    return () => void sListeners.delete(aListener);
};
export const getStudio = (): StudioState => (sState ??= restore());
export const useStudio = () => useSyncExternalStore(subscribe, getStudio);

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
    sState = undefined;
    sessionStorage.removeItem(KEY);
    sListeners.forEach((aListener) => aListener());
});

export const isStudioChanged = ({ setup, doc, saved }: StudioState) => (doc ? encodeStudio(setup) !== saved : setup.sources.length > 0);

/** Another period or other sources are looked at as a whole again. */
export const changeSetup = (aPart: Partial<StudioSetup>) => {
    const sNow = getStudio();
    set({ ...sNow, setup: { ...sNow.setup, ...aPart }, zoom: 'sources' in aPart || 'period' in aPart ? undefined : sNow.zoom });
};
export const setZoom = (zoom?: CatalogRange) => set({ ...getStudio(), zoom });

/** Puts them after the ones there are. Tells which went in, which were in already, and which found no room. */
export const addSources = (aSources: readonly StudioSource[]) => {
    const sList = [...getStudio().setup.sources];
    const sResult = { added: [] as StudioSource[], present: [] as StudioSource[], left: [] as StudioSource[] };
    for (const aSource of aSources) {
        if (sList.some((aOther) => sourceKey(aOther) === sourceKey(aSource))) sResult.present.push(aSource);
        else if (sList.length >= MAX_SOURCES) sResult.left.push(aSource);
        else {
            sList.push(aSource);
            sResult.added.push(aSource);
        }
    }
    if (sResult.added.length) changeSetup({ sources: sList });
    return sResult;
};
export const removeSource = (aSource: StudioSource) =>
    changeSetup({ sources: getStudio().setup.sources.filter((aOther) => sourceKey(aOther) !== sourceKey(aSource)) });
/** Another column of the same source: the period and the part on screen stay. */
export const changeColumn = (aSource: StudioSource, aPart: { value?: string; time?: string }) => {
    const { setup, zoom } = getStudio();
    changeSetup({ sources: setup.sources.map((aOther) => (sourceKey(aOther) === sourceKey(aSource) ? { ...aOther, ...aPart } : aOther)) });
    setZoom(zoom);
};

export const newStudio = () => set({ setup: emptySetup() });
/** `aContent` is the document's at that version. Throws when it is not an analysis. */
export const loadStudio = (doc: StudioDoc, aContent: string) => {
    const setup = decodeStudio(aContent);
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
/** `aContent` is what was sent; the screen may have been changed since. */
export const settleStudio = (doc: StudioDoc, aContent: string) => set({ ...getStudio(), doc, saved: aContent });
export const askStudio = (asked: StudioState['asked']) => set({ ...getStudio(), asked });

/** The document has another name at `aDoc.version`; the version before it was the same but for that. */
export const renameStudio = (aDoc: StudioDoc) => {
    const sNow = getStudio();
    if (sNow.doc?.id !== aDoc.id) return;
    set({ ...sNow, doc: { ...aDoc, version: sNow.doc.version === aDoc.version - 1 ? aDoc.version : sNow.doc.version } });
};
/** After a newer version: what is here is saved over it. */
export const relinkStudio = (doc: StudioDoc) => set({ ...getStudio(), doc, saved: '' });
export const unlinkStudio = () => set({ ...getStudio(), doc: undefined, saved: undefined });
