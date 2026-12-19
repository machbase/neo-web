import {hasPendingBoardSave, hasPendingFileWrite, isFileSnapshotCurrent} from '@/api/repository/fileWriteQueue';
import { isValidJSON } from '@/utils';
import { isTazBoardSaved as isTagAnalyzerBoardSaved } from '@/components/tagAnalyzer/persistence/tazDocumentService';

// Tab types that are always considered "saved" (no unsaved indicator)
const ALWAYS_SAVED_TYPES = ['workbench', 'appStore', 'appView', 'DBTable', 'camera', 'blackboxsvr', 'event', 'unknown'];

/**
 * Determine whether a board (tab) has unsaved changes.
 * Returns true if the board is saved (no changes), false if unsaved.
 */
export const isBoardContentSaved = (board: any): boolean => {
    if (ALWAYS_SAVED_TYPES.includes(board.type)) return true;

    switch (board.type) {
        case 'sql':
        case 'tql':
        case 'json':
        case 'csv':
        case 'md':
        case 'html':
        case 'txt':
        case 'css':
        case 'js':
            return board.code === board.savedCode;
        case 'wrk':
            return JSON.stringify(board.sheet) === board.savedCode;
        case 'dsh':
            if (board.savedCode && typeof board.savedCode === 'string' && isValidJSON(board.savedCode)) {
                return JSON.stringify(board.dashboard) === board.savedCode;
            }
            return false;
        case 'taz':
            return isTagAnalyzerBoardSaved(board);
        case 'new':
        case 'term':
            return board.savedCode === board.savedCode;
        case 'key':
        case 'bridge':
        case 'subscriber':
            return !!board.savedCode;
        case 'timer':
            if (board.code && board.savedCode) {
                return (
                    JSON.stringify(
                        Object.keys(board.code)
                            .sort()
                            .reduce((obj: any, key: string) => {
                                obj[key] = board.code[key];
                                return obj;
                            }, {})
                    ) ===
                    JSON.stringify(
                        Object.keys(board.savedCode)
                            .sort()
                            .reduce((obj: any, key: string) => {
                                obj[key] = board.savedCode[key];
                                return obj;
                            }, {})
                    )
                );
            }
            return false;
        case 'shell-manage':
            return JSON.stringify(board.code) === JSON.stringify(board.savedCode);
        case 'backupdb':
            return board?.code?.path !== '';
        default:
            return board.code === board.savedCode;
    }
};

/** The comparison remains pure for editor reconciliation. A rendered saved
 * indicator additionally requires that no tracked operation can change it. */
export const isBoardSaved = (board: any): boolean => {
    if (board.type === 'taz' && board.hasUnsavedTazChanges === true) return false;
    const fileTypes = ['sql','tql','json','csv','md','html','txt','css','js','wrk','dsh','taz'];
    if (fileTypes.includes(board.type) && (hasPendingBoardSave(board.id) ||
        board.path && (hasPendingFileWrite(board.path + board.name) || !isFileSnapshotCurrent(board, board.path + board.name)))) return false;
    return isBoardContentSaved(board);
};
