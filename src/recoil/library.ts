import { atom } from 'recoil';
import type { WorkspaceDoc, WorkspaceFailure } from '@/api/repository/workspaceDocs';

export interface LibraryState {
    docs: WorkspaceDoc[];
    loading: boolean;
    /** When `docs` was read, once it was. */
    loadedAt?: number;
    error?: WorkspaceFailure;
}

export const EMPTY_LIBRARY: LibraryState = { docs: [], loading: false };

/** My workspace's document list: the side panel and the screen read the same one. */
export const gLibrary = atom<LibraryState>({ key: 'gLibrary', default: EMPTY_LIBRARY });

/** The document picked in the list; '' before one is. */
export const gLibraryDocId = atom<string>({ key: 'gLibraryDocId', default: '' });
