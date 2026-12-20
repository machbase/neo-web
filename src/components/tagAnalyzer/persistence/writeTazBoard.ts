import type { TazBoardSnapshot } from './tazBoardSnapshot';
import { tazFileApi } from './tazFileApi';
import type { FileWriteOptions } from '@/api/repository/fileWriteQueue';

export function writeTazBoard(snapshot: TazBoardSnapshot, writeOptions?: FileWriteOptions): Promise<boolean> {
    // The repository accepts an object. Submit the exact snapshot encoded before
    // entering the file queue, without serializing the live board a second time.
    return tazFileApi.saveTazFile({
        payload: JSON.parse(snapshot.savedCode),
        directoryPath: snapshot.path,
        fileName: snapshot.name,
        ...(writeOptions ? {writeOptions} : {}),
    });
}
