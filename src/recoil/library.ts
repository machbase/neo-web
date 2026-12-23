import { atom } from 'recoil';
import type { WorkspaceShare } from '@/api/repository/workspaceAccess';
import type { WorkspaceDoc, WorkspaceFailure } from '@/api/repository/workspaceDocs';

export interface LibraryState {
    docs: WorkspaceDoc[];
    loading: boolean;
    /** When `docs` was read, once it was. */
    loadedAt?: number;
    error?: WorkspaceFailure;
    /** Whom each document is shared with, by its id; undefined while that is not known. */
    shares?: Record<string, WorkspaceShare[]>;
    /** They could not be read, the last time they were asked for. */
    sharesUnread?: boolean;
}

export const EMPTY_LIBRARY: LibraryState = { docs: [], loading: false };

/** My workspace's document list: the side panel and the screen read the same one. */
export const gLibrary = atom<LibraryState>({ key: 'gLibrary', default: EMPTY_LIBRARY });

/** The document picked in the list; '' before one is. */
export const gLibraryDocId = atom<string>({ key: 'gLibraryDocId', default: '' });

/** The tab that is to be closed, or (`others`) every one but it. */
export interface ClosingTabs {
    tabId: string;
    others?: boolean;
}

/**
 * What a tab asks of My workspace: to be kept there as a new document (`studio`: Analysis studio's), what to do about a
 * newer version of its own, or (`close`) about what is not saved in the documents about to be closed.
 */
export interface TabDialog {
    kind: 'add' | 'studio' | 'newer' | 'close';
    tabId: string;
    /** Asked on the way to closing these: they are closed once it is saved. */
    closing?: ClosingTabs;
    /** The name the new document is offered. */
    name?: string;
}
export const gLibraryTabDialog = atom<TabDialog | undefined>({ key: 'gLibraryTabDialog', default: undefined });

/** What the side panel's menu asks of the screen, for the document it has just picked. */
export const gLibraryAsk = atom<{ kind: 'rename' | 'delete'; id: string } | undefined>({ key: 'gLibraryAsk', default: undefined });
