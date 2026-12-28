import {hasPendingBoardSave, hasPendingFileWrite, isFileSnapshotCurrent} from '@/api/repository/fileWriteQueue';
import { isDshContentEqual } from '@/features/tabs/codecs/dshCodec';
import { isTextContentEqual } from '@/features/tabs/codecs/textCodec';
import { EDITABLE_FILE_EXTENSIONS } from '@/features/tabs/core/fileCapabilities';
import { isWorksheetContentEqual } from '@/features/tabs/core/concurrency';
import { SCREEN_KINDS } from '@/features/tabs/core/screens';
import { isTazBoardSaved as isTagAnalyzerBoardSaved } from '@/components/tagAnalyzer/persistence/tazBoardSnapshot';

// Tab types that are always considered "saved" (no unsaved indicator)
const ALWAYS_SAVED_TYPES: readonly string[] = ['appStore', 'appView', 'DBTable', 'camera', 'blackboxsvr', 'event', ...SCREEN_KINDS];

/**
 * Determine whether a board (tab) has unsaved changes.
 * Returns true if the board is saved (no changes), false if unsaved.
 */
export const isBoardContentSaved = (board: any): boolean => {
    if (ALWAYS_SAVED_TYPES.includes(board.type)) return true;

    switch (board.type) {
        case 'unknown':
            return typeof board.code !== 'string' || board.code === board.savedCode;
        case 'sql':
        case 'tql':
        case 'json':
        case 'csv':
        case 'md':
        case 'html':
        case 'txt':
        case 'css':
        case 'js':
            return typeof board.code === 'string' && typeof board.savedCode === 'string'
                ? isTextContentEqual(board.code, board.savedCode)
                : board.code === board.savedCode;
        case 'wrk':
            return isWorksheetContentEqual(board.sheet, board.savedCode);
        case 'dsh':
            return typeof board.savedCode === 'string' && board.dashboard != null && isDshContentEqual(board.dashboard, board.savedCode);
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

// A row is checked on every store notification. Keep only the inputs of the
// last content comparison, never the pending operations or TAZ UI flag.
export function createBoardContentSaved() {
    let previous: unknown[] = [];
    let saved = false;
    return (board: any) => {
        const document = board.type === 'taz'
            ? [board.documentId, board.version, board.versionFloor, board.panels, board.boardTimeRange, board.boardNumericRange, board.unreadablePanels]
            : [board.type === 'wrk' ? board.sheet : board.type === 'dsh' ? board.dashboard : board.code];
        const inputs = [board.type, board.savedCode, board.savedBaseline, ...document];
        if (inputs.length !== previous.length || inputs.some((value, i) => !Object.is(value, previous[i]))) {
            saved = isBoardContentSaved(board);
            previous = inputs;
        }
        return saved;
    };
}

/** The comparison remains pure for editor reconciliation. A rendered saved
 * indicator additionally requires that no tracked operation can change it. */
export const isBoardSaved = (board: any, contentSaved = isBoardContentSaved): boolean => {
    if (board.type === 'taz' && board.hasUnsavedTazChanges === true) return false;
    if (EDITABLE_FILE_EXTENSIONS.includes(board.type) && (hasPendingBoardSave(board.id) ||
        board.path && (hasPendingFileWrite(board.path + board.name) || !isFileSnapshotCurrent(board, board.path + board.name)))) return false;
    return contentSaved(board);
};
