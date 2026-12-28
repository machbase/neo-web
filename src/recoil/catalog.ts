import { atom } from 'recoil';

/** What the data explorer (#1610) shows: picked in its side panel, or asked for by another screen before it opens the tab. */
export interface CatalogTarget {
    database: string;
    user: string;
    table: string;
    tags?: readonly string[];
    /** Epoch ms. Absent: the screen's own period. */
    from?: number;
    to?: number;
}

export const gCatalogTarget = atom<CatalogTarget | null>({ key: 'gCatalogTarget', default: null });
