import { decodeTaz } from '@/features/tabs/codecs/tazCodec';
import type { BoardInfo } from './boardModel';
import { getOutdatedTazFormatWarning, getTazFormatVersion } from '../persistence/tazFormat';
import { createTazBoardSnapshot } from '../persistence/tazBoardSnapshot';
import { writeTazBoard } from '../persistence/writeTazBoard';
import { UncertainFileWriteError } from '@/api/repository/fileWriteQueue';
import type { FileWriteOptions, FileWriteContext } from '@/api/repository/fileWriteQueue';
import { isSuccessfulFileWrite } from '@/utils/fileRequestResult';

export { isTazBoardSaved } from '../persistence/tazBoardSnapshot';

export function loadTazBoard(
    parsedTaz: unknown,
    id: string,
    name: string,
    path: string,
): BoardInfo {
    const document = decodeTaz(parsedTaz);
    // The tab carries this warning until save. The wire format never supplies it.
    const loadWarning = getOutdatedTazFormatWarning(document.version, document.panels.length);
    return createTazBoardSnapshot({
        ...document,
        id,
        name,
        path,
        type: 'taz',
        code: '',
        savedCode: false,
        loadWarning,
    });
}

export async function saveTazBoard(
    boardInfo: BoardInfo,
    options?: FileWriteOptions & { onSaved?: (board: BoardInfo, context: FileWriteContext) => void | Promise<void> },
): Promise<BoardInfo | undefined> {
    try {
        const sSavedBoard = createTazBoardSnapshot({
            ...boardInfo,
            version: getTazFormatVersion(boardInfo),
            code: '',
            loadWarning: undefined,
        });
        const writeOptions = options ? {
            ...options,
            onResult: async (result: any, context: FileWriteContext) => {
                await options.onResult?.(result, context);
                if (isSuccessfulFileWrite(result)) await options.onSaved?.(sSavedBoard, context);
            },
        } : undefined;
        const sDidSave = await writeTazBoard(sSavedBoard, writeOptions);
        return sDidSave ? sSavedBoard : undefined;
    } catch (error) {
        if (error instanceof UncertainFileWriteError) throw error;
        return undefined;
    }
}
