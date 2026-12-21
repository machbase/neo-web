import { encodeTaz, isTazEncodedEqual, type TazDocument } from '@/features/tabs/codecs/tazCodec';
import { generateUUID } from '@/utils';
import type { BoardInfo } from '../board/boardModel';
import { getTazVersionFloor } from './tazFormat';

export type TazBoardSnapshot = BoardInfo & { savedCode: string };

function toTazDocument(board: BoardInfo, documentId: string): TazDocument {
    return {
        documentId,
        version: board.version,
        versionFloor: getTazVersionFloor(board.versionFloor, board.unreadablePanels),
        boardTimeRange: board.boardTimeRange,
        boardNumericRange: board.boardNumericRange ?? { start: '', end: '' },
        panels: board.panels,
        unreadablePanels: board.unreadablePanels ?? [],
    };
}

export function isTazBoardSaved(board: BoardInfo): boolean {
    // No identity allocation during a comparison, even for an old in-memory draft.
    return typeof board.savedCode === 'string' &&
        isTazEncodedEqual(toTazDocument(board, board.documentId ?? ''), board.savedCode);
}

export function createTazBoardSnapshot(board: BoardInfo): TazBoardSnapshot {
    const document = toTazDocument(board, board.documentId ?? generateUUID());
    return {
        ...board,
        documentId: document.documentId,
        versionFloor: document.versionFloor,
        savedCode: encodeTaz(document),
    };
}
