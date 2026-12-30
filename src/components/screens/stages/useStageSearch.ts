import type { TFunction } from 'i18next';
import { useRef, useState } from 'react';
import { findStageEntries, type StageEntry } from '@/api/repository/stages';
import useDebounce from '@/hooks/useDebounce';
import { useRead } from '../catalog/useRead';

export interface StageSearch {
    /** Every file found so far, one text after another: a picked one stays when the text changes. */
    found: readonly StageEntry[];
    searching: boolean;
    /** The stages with more files like it than were found. */
    cut: readonly string[];
    /** The stages that could not be searched. */
    failed: readonly string[];
}

const NOTHING: Pick<StageSearch, 'cut' | 'failed'> = { cut: [], failed: [] };

/**
 * Asks the stages whose files are not all listed (`isCut`) for the ones with the text in their path (#1610). The rest is
 * searched where it is listed. `aVersion`: what is found is let go of when the lists are read again.
 */
export const useStageSearch = (aCutStages: readonly string[], aText: string, aVersion: unknown): StageSearch => {
    const sLists = useRef({ of: aVersion, turn: 0 });
    if (sLists.current.of !== aVersion) sLists.current = { of: aVersion, turn: sLists.current.turn + 1 };
    const { turn } = sLists.current;
    const sText = aText.trim().toLowerCase();
    const [sAsked, setAsked] = useState('');
    const [sFound, setFound] = useState<{ turn: number; files: readonly StageEntry[] }>({ turn, files: [] });
    useDebounce([sText], () => setAsked(sText), 250);
    const sKey = sText && sAsked === sText && aCutStages.length ? JSON.stringify([turn, sText, aCutStages]) : null;
    const read = useRead(sKey, async () => {
        const sResults = await Promise.all(aCutStages.map((aStage) => findStageEntries(aStage, sText)));
        const files = sResults.flatMap((aResult) => (aResult.ok ? aResult.data.files : []));
        setFound((aNow) => {
            const sBefore = aNow.turn === turn ? aNow.files : [];
            const sNew = new Set(files.map(({ stage, path }) => `${stage}/${path}`));
            return { turn, files: [...sBefore.filter(({ stage, path }) => !sNew.has(`${stage}/${path}`)), ...files] };
        });
        return {
            key: sKey,
            cut: aCutStages.filter((_, i) => {
                const sResult = sResults[i];
                return sResult.ok && sResult.data.isCut;
            }),
            failed: aCutStages.filter((_, i) => !sResults[i].ok),
        };
    });
    const sIsAnswered = !!sKey && read.data?.key === sKey;
    return {
        found: sFound.turn === turn ? sFound.files : [],
        searching: !!sText && aCutStages.length > 0 && !sIsAnswered && !read.error,
        ...(sIsAnswered && read.data ? { cut: read.data.cut, failed: read.data.failed } : NOTHING),
    };
};

/** A stage's list with what was found past its end. */
export const withFound = <T extends Pick<StageEntry, 'stage' | 'path'>>(aListed: readonly T[], aFound: readonly T[]): readonly T[] => {
    const keyOf = ({ stage, path }: T) => `${stage}/${path}`;
    const sListed = new Set(aListed.map(keyOf));
    const sRest = aFound.filter((aFile) => !sListed.has(keyOf(aFile)));
    return sRest.length ? [...aListed, ...sRest] : aListed;
};

/** What to know of the files of these stages that are not listed; nothing once all that are looked for were found. */
export const searchNote = (aStages: readonly string[], aText: string, { searching, cut, failed }: StageSearch, t: TFunction) => {
    if (!aStages.length) return undefined;
    if (!aText.trim()) return t('workspace.stages.folder.more.message');
    if (searching) return t('workspace.stages.search.rest.message');
    if (aStages.some((aStage) => failed.includes(aStage))) return t('workspace.stages.search.rest.error');
    return aStages.some((aStage) => cut.includes(aStage)) ? t('workspace.stages.search.more.message') : undefined;
};
