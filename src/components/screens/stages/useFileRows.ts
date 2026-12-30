import { readFileHead, readFileRows, type FileQuery } from '@/api/repository/catalog';
import { useRead } from '../catalog/useRead';
import type { KnownFile } from './FileGate';
import { shownRows } from './stageModel';
import { useStages } from './useStages';

/** Changes when the file itself does. */
export const versionOf = ({ stage, path, size, modified }: KnownFile) => JSON.stringify([stage, path, size, modified]);

/** There is nothing in it to read: the server answers one with an error of its own. */
export const isZeroFile = ({ size }: KnownFile) => size === 0;

/** The file's first rows, of the part asked for; nothing is read while the key is null. */
export const useFileRows = (aKey: string | null, aQuery: FileQuery, aLimit: number) =>
    useRead(aKey, async () => {
        const sAnswer = await readFileRows(aQuery, aLimit);
        return { ...shownRows(sAnswer), ms: sAnswer.ms };
    });
/** The first rows of the whole file, which tell its columns and how its times are written (`clocks`), and what a TXT holds (`holds`). */
export const useFileHead = (aKey: string | null, aFile: KnownFile, aLimit: number) => {
    const { recheckOnRefusal } = useStages();
    return useRead(isZeroFile(aFile) ? null : aKey, async () => {
        const sAnswer = await recheckOnRefusal(aFile, readFileHead(aFile, aLimit));
        return { ...shownRows(sAnswer), ms: sAnswer.ms, clocks: sAnswer.clocks, holds: sAnswer.holds };
    });
};
export type FileRows = ReturnType<typeof useFileRows>;
