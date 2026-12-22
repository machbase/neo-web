import { useCallback, useEffect } from 'react';
import { atom, useRecoilState } from 'recoil';
import { getRequestSession } from '@/api/core/requestSession';
import { listStageEntries, listStages, type Stage, type StageEntry } from '@/api/repository/stages';
import { registerTabSessionExit } from '@/features/tabs/runtime/sessionExit';
import type { StageFileRef } from '@/recoil/stages';

export interface StageFolder extends Stage {
    /** Undefined until they are read. */
    files?: readonly StageEntry[];
    /** There are more files than are listed. */
    isCut?: boolean;
    /** Why the last read of its files failed. */
    reason?: string;
    loading?: boolean;
}

interface StagesState {
    folders: readonly StageFolder[];
    loading: boolean;
    error?: string;
    loadedAt?: number;
}

/** The stages this account sees and their files: the side panels' lists (Stages, Data explorer) and the screens'. */
const gStages = atom<StagesState>({
    key: 'gStages',
    default: { folders: [], loading: false },
    // another account's stages
    effects: [({ resetSelf }) => registerTabSessionExit(() => resetSelf())],
});

/** With none asked for: the first file that can be read, or else the first there is. */
export const firstFile = (aFolders: readonly StageFolder[]): StageFileRef | undefined => {
    const sFiles = aFolders.flatMap(({ files = [] }) => files);
    return sFiles.find(({ format }) => format) ?? (aFolders.some(({ loading }) => loading) ? undefined : sFiles[0]);
};

let sLatest = 0;

export const useStages = () => {
    const [sState, setState] = useRecoilState(gStages);

    const readFiles = useCallback(
        async (aStage: string, aRequest: number) => {
            const sSession = getRequestSession();
            const change = (aFolder: Partial<StageFolder>) => {
                if (aRequest !== sLatest || sSession !== getRequestSession()) return;
                setState((aState) => ({ ...aState, folders: aState.folders.map((aOne) => (aOne.stage === aStage ? { ...aOne, ...aFolder } : aOne)) }));
            };
            change({ loading: true });
            // cancelled with its session: nothing to say
            const sResult = await listStageEntries(aStage).catch(() => undefined);
            change({ loading: false, ...(sResult?.ok ? { ...sResult.data, reason: undefined } : { files: undefined, reason: sResult?.reason }) });
        },
        [setState],
    );

    const reload = useCallback(async () => {
        const sRequest = ++sLatest;
        const sSession = getRequestSession();
        setState((aState) => ({ ...aState, loading: true }));
        const sResult = await listStages().catch(() => undefined);
        if (sRequest !== sLatest || sSession !== getRequestSession()) return;
        if (!sResult?.ok) return setState((aState) => ({ ...aState, loading: false, error: sResult?.reason }));
        // the files on screen stay until the new list of them comes
        setState(({ folders }) => ({
            loading: false,
            loadedAt: Date.now(),
            folders: sResult.data.map((aStage) => ({ ...folders.find(({ stage }) => stage === aStage.stage), ...aStage, loading: aStage.canRead })),
        }));
        for (const { stage, canRead } of sResult.data) if (canRead) void readFiles(stage, sRequest);
    }, [setState, readFiles]);

    const reloadFolder = useCallback((aStage: string) => void readFiles(aStage, sLatest), [readFiles]);

    const { folders, loading } = sState;
    return {
        ...sState,
        /** The list, or the files of one of them, is being read. */
        reading: loading || folders.some((aFolder) => aFolder.loading),
        folderOf: (aFile: Pick<StageFileRef, 'stage'>) => folders.find(({ stage }) => stage === aFile.stage),
        entryOf: (aFile: StageFileRef) => folders.find(({ stage }) => stage === aFile.stage)?.files?.find(({ path }) => path === aFile.path),
        reload,
        reloadFolder,
    };
};

/** For a screen that may be there without the side panel, which reads the list each time it opens. */
export const useStagesOnce = () => {
    const stages = useStages();
    const { loadedAt, loading, reload } = stages;
    useEffect(() => {
        if (loadedAt === undefined && !loading) void reload();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return stages;
};
