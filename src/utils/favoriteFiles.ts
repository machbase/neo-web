import { useMemo, useSyncExternalStore } from 'react';
import { getUserName } from '@/utils';
import { sameFile, type RecentFile } from '@/utils/recentFiles';

/** The files starred on Home, in the order they were starred. Kept as the recent files are: in this browser, by login name, the location only. */
export type FavoriteFile = Pick<RecentFile, 'name' | 'path'>;

const CHANGE_EVENT = 'neo-favorite-files-change';
const storageKey = () => `favoriteFiles:${String(getUserName() ?? '').toUpperCase()}`;

const read = (): string => {
    try {
        return localStorage.getItem(storageKey()) ?? '[]';
    } catch {
        return '[]';
    }
};

const parse = (aText: string): FavoriteFile[] => {
    try {
        const sList = JSON.parse(aText);
        return Array.isArray(sList) ? sList.filter((aItem) => typeof aItem?.name === 'string' && typeof aItem?.path === 'string') : [];
    } catch {
        return [];
    }
};

/** Whether it could be written. */
const write = (aList: FavoriteFile[]): boolean => {
    try {
        localStorage.setItem(storageKey(), JSON.stringify(aList));
    } catch {
        return false;
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
    return true;
};

/** Stars the file, or takes its star away; answers whether it is starred now. */
export const toggleFavoriteFile = ({ name, path }: FavoriteFile): boolean => {
    const sList = parse(read());
    const sRest = sList.filter((aItem) => !sameFile(aItem, { name, path }));
    const sStarred = sRest.length === sList.length;
    return write(sStarred ? [...sRest, { name, path }] : sRest) ? sStarred : !sStarred;
};

/** A starred document goes by its new name. */
export const renameFavoriteFile = ({ name, path }: FavoriteFile) => {
    const sList = parse(read());
    if (sList.some((aItem) => sameFile(aItem, { name, path }) && aItem.name !== name))
        write(sList.map((aItem) => (sameFile(aItem, { name, path }) ? { name, path } : aItem)));
};

export const removeFavoriteFile = (aFile: FavoriteFile) => {
    const sList = parse(read());
    const sRest = sList.filter((aItem) => !sameFile(aItem, aFile));
    if (sRest.length < sList.length) write(sRest);
};

const subscribe = (aOnChange: () => void) => {
    window.addEventListener(CHANGE_EVENT, aOnChange);
    window.addEventListener('storage', aOnChange);
    return () => {
        window.removeEventListener(CHANGE_EVENT, aOnChange);
        window.removeEventListener('storage', aOnChange);
    };
};

export const useFavoriteFiles = (): FavoriteFile[] => {
    const sText = useSyncExternalStore(subscribe, read);
    return useMemo(() => parse(sText), [sText]);
};
