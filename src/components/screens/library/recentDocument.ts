import type { WorkspaceDoc } from '@/api/repository/workspaceDocs';
import { removeFavoriteFile, renameFavoriteFile } from '@/utils/favoriteFiles';
import { documentLocation, recordRecentFile, removeRecentFile, renameRecentFile } from '@/utils/recentFiles';

/** The document was opened, or has a new version: it comes first among Home's recent files, by the name it has now. */
export const recordDocument = (aDoc: Pick<WorkspaceDoc, 'id' | 'name'>) => {
    recordRecentFile(documentLocation(aDoc));
    renameFavoriteFile(documentLocation(aDoc));
};

/** The name the document turned out to have: a list read before may have an older one. */
export const renameDocument = (aDoc: Pick<WorkspaceDoc, 'id' | 'name'>) => {
    renameRecentFile(documentLocation(aDoc));
    renameFavoriteFile(documentLocation(aDoc));
};

/** The document was deleted: Home has it no more. */
export const forgetDocument = (id: string) => {
    removeRecentFile(documentLocation({ id, name: '' }));
    removeFavoriteFile(documentLocation({ id, name: '' }));
};
