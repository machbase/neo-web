import { useEffect, useState } from 'react';
import { isFileSource, type StudioSource } from '@/api/repository/studio';
import { getUserName, isCurUserEqualAdmin } from '@/utils';
import { useStages } from '../stages/useStages';
import type { StudioData } from './useStudioData';

const NONE: ReadonlySet<string> = new Set();

/** The list has every stage for SYS and an account's own. Another's is not in it either when the right to read it was taken away: that is not told from one removed. */
const isListedFor = (aStage: string) => isCurUserEqualAdmin() || aStage.toUpperCase().startsWith(`${String(getUserName() ?? '').toUpperCase()}.`);

/**
 * The places of the sources whose stage is not on the server any more. That is told by the list of stages, not by the
 * error reading a file gives: a file that cannot be read has the list read again, and one whose stage has gone from the
 * list since it was read is read again.
 */
export const useGoneStages = (aSources: readonly StudioSource[], { described, retry }: Pick<StudioData, 'described' | 'retry'>): ReadonlySet<number> => {
    const { loadedAt, loading, error, reload, folderOf } = useStages();
    const sIsListed = loadedAt !== undefined && error === undefined;
    const placesOf = (aTest: (aAt: number) => boolean) => aSources.flatMap((aSource, i) => (isFileSource(aSource) && aTest(i) ? [i] : []));
    const isMissing = (aAt: number) => {
        const sSource = aSources[aAt];
        return sIsListed && isFileSource(sSource) && isListedFor(sSource.stage) && !folderOf(sSource);
    };
    const keyOf = (aAt: number) => JSON.stringify(aSources[aAt]);

    // those the list was read for after they had failed
    const [sAsked, setAsked] = useState(NONE);
    const sFailed = placesOf((aAt) => described[aAt].error !== undefined);
    const sFailedKeys = sFailed.map(keyOf);
    useEffect(() => {
        if (sFailedKeys.every((aKey) => sAsked.has(aKey))) return setAsked(sFailedKeys.length ? new Set(sFailedKeys) : NONE);
        let sIsLatest = true;
        void reload().then(() => sIsLatest && setAsked(new Set(sFailedKeys)));
        return () => {
            sIsLatest = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sFailedKeys.join(), reload]);

    const sStale = placesOf((aAt) => !!described[aAt].info && !loading && isMissing(aAt));
    useEffect(() => {
        sStale.forEach((aAt) => retry(aSources[aAt]));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sStale.map(keyOf).join()]);

    return new Set(sFailed.filter((aAt) => sAsked.has(keyOf(aAt)) && isMissing(aAt)));
};
