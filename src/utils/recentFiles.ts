import { useMemo, useSyncExternalStore } from 'react';
import { getUserName } from '@/utils';

/**
 * Files the user opened or saved, newest first, for the New tab's "Recent" list.
 *
 * Kept in this browser's localStorage and keyed by login name, so two accounts on one browser do
 * not see each other's files. Only the location is stored — the content is fetched again on open,
 * so a file that was renamed or removed since fails to open and is dropped from the list then.
 */
export interface RecentFile {
    name: string;
    /** Directory with leading and trailing slash, as the file tree spells it (`/dir/`). */
    path: string;
    openedAt: number;
}
type FileLocation = Pick<RecentFile, 'name' | 'path'>;

const MAX_RECENT_FILES = 8;
const CHANGE_EVENT = 'neo-recent-files-change';

/**
 * A document of My workspace (#1610) is kept as a file is, with its id where a file has its directory, which starts
 * with a slash. In a list of its own: the New tab, which opens files, does not have them.
 */
const DOCUMENT = 'workspace:';
export const documentLocation = ({ id, name }: { id: string; name: string }): FileLocation => ({ name, path: `${DOCUMENT}${id}` });
export const documentIdOf = ({ path }: Pick<RecentFile, 'path'>) => (path.startsWith(DOCUMENT) ? path.slice(DOCUMENT.length) : undefined);

type List = 'recentFiles' | 'recentDocuments';
const listOf = (aFile: FileLocation): List => (documentIdOf(aFile) === undefined ? 'recentFiles' : 'recentDocuments');
const storageKey = (aList: List) => `${aList}:${String(getUserName() ?? '').toUpperCase()}`;

const isRecentFile = (aItem: any): aItem is RecentFile =>
    typeof aItem?.name === 'string' && aItem.name !== '' && typeof aItem?.path === 'string' && typeof aItem?.openedAt === 'number';

/** A document is the same one under another name. */
export const sameFile = (aFile: FileLocation, bFile: FileLocation) =>
    aFile.path === bFile.path && (aFile.name === bFile.name || documentIdOf(aFile) !== undefined);

const EMPTY: RecentFile[] = [];
const sCaches: Partial<Record<List, { key: string; raw: string | null; list: RecentFile[] }>> = {};

const readList = (aList: List): RecentFile[] => {
    const sKey = storageKey(aList);
    const sCache = sCaches[aList];
    let sRaw: string | null = null;
    try {
        sRaw = localStorage.getItem(sKey);
    } catch {
        return EMPTY;
    }
    // useSyncExternalStore compares snapshots by identity, so hand back the same array until the
    // stored text actually changes.
    if (sCache && sCache.key === sKey && sCache.raw === sRaw) return sCache.list;
    let sList: RecentFile[] = EMPTY;
    try {
        const sParsed = sRaw ? JSON.parse(sRaw) : [];
        if (Array.isArray(sParsed)) sList = sParsed.filter(isRecentFile).slice(0, MAX_RECENT_FILES);
    } catch {
        sList = EMPTY;
    }
    sCaches[aList] = { key: sKey, raw: sRaw, list: sList };
    return sList;
};
export const getRecentFiles = () => readList('recentFiles');
export const getRecentDocuments = () => readList('recentDocuments');

const writeList = (aList: List, aFiles: RecentFile[]) => {
    try {
        localStorage.setItem(storageKey(aList), JSON.stringify(aFiles));
    } catch {
        return;
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
};

const newestOf = (...aLists: RecentFile[][]) =>
    aLists
        .flat()
        .sort((aItem, bItem) => bItem.openedAt - aItem.openedAt)
        .slice(0, MAX_RECENT_FILES);

export const recordRecentFile = (aFile: { name: string; path: string }) => {
    if (!aFile?.name) return;
    const sEntry: RecentFile = { name: aFile.name, path: aFile.path || '/', openedAt: Date.now() };
    const sList = listOf(sEntry);
    writeList(sList, [sEntry, ...readList(sList).filter((aItem) => !sameFile(aItem, sEntry))].slice(0, MAX_RECENT_FILES));
};

/** A document goes by its new name, at the place it has. */
export const renameRecentFile = (aFile: FileLocation) => {
    const sList = listOf(aFile);
    const sFiles = readList(sList);
    if (sFiles.some((aItem) => sameFile(aItem, aFile) && aItem.name !== aFile.name))
        writeList(
            sList,
            sFiles.map((aItem) => (sameFile(aItem, aFile) ? { ...aItem, name: aFile.name } : aItem)),
        );
};

export const removeRecentFile = (aFile: { name: string; path: string }) => {
    const sList = listOf(aFile);
    writeList(
        sList,
        readList(sList).filter((aItem) => !sameFile(aItem, aFile)),
    );
};

/** Puts back an entry taken off the list, at its place in time; one opened again since stays as it is. */
export const restoreRecentFile = (aFile: RecentFile) => {
    const sList = listOf(aFile);
    if (readList(sList).some((aItem) => sameFile(aItem, aFile))) return;
    writeList(sList, newestOf(readList(sList), [aFile]));
};

const subscribe = (aOnChange: () => void) => {
    // `storage` keeps other browser tabs of the app in step; the custom event covers this one.
    window.addEventListener(CHANGE_EVENT, aOnChange);
    window.addEventListener('storage', aOnChange);
    return () => {
        window.removeEventListener(CHANGE_EVENT, aOnChange);
        window.removeEventListener('storage', aOnChange);
    };
};

export const useRecentFiles = () => useSyncExternalStore(subscribe, getRecentFiles, () => EMPTY);

/** The files and the documents, as Home lists them. */
export const useRecentFilesAndDocuments = () => {
    const sFiles = useRecentFiles();
    const sDocuments = useSyncExternalStore(subscribe, getRecentDocuments, () => EMPTY);
    return useMemo(() => newestOf(sFiles, sDocuments), [sFiles, sDocuments]);
};
