import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { atom, useRecoilState, useSetRecoilState } from 'recoil';
import { getRequestSession } from '@/api/core/requestSession';
import { listStageEntries, listStages, readStageEntry, type Stage, type StageEntry } from '@/api/repository/stages';
import { NoAnswerError, StatementError } from '@/api/repository/sysTable';
import { registerTabSessionExit } from '@/features/tabs/runtime/sessionExit';
import { gStageTarget, isStageFolder, type StageFileRef } from '@/recoil/stages';
import { failureText } from './stageModel';

export interface StageFolder extends Stage {
    /** Undefined until they are read. */
    files?: readonly StageEntry[];
    /** There are more files than are listed. */
    isCut?: boolean;
    /** Why the last read of its files failed. */
    reason?: string;
    /** The server did not answer it. */
    unanswered?: boolean;
    loading?: boolean;
}

interface StagesState {
    folders: readonly StageFolder[];
    loading: boolean;
    error?: { reason: string; unanswered?: boolean };
    loadedAt?: number;
    /** The stage dropped last; a new one for each. */
    dropped?: { stage: string };
    /** The stage whose permissions were changed last; a new one for each. */
    granted?: { stage: string; at: number };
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
    const { t } = useTranslation();
    const [sState, setState] = useRecoilState(gStages);
    const setTarget = useSetRecoilState(gStageTarget);

    const sReload = useRef<() => Promise<void>>();
    /**
     * A read of a stage was refused, in words that do not say whether it was dropped, renamed or taken from this account
     * meanwhile: the list of stages does, and the screens then tell it from the list. The same of a file that is gone.
     */
    const recheck = useCallback(
        async ({ stage, path }: StageFileRef) => {
            const sSession = getRequestSession();
            const sList = await listStages().catch(() => undefined);
            if (!sList?.ok) return;
            const sNow = sList.data.find((aOne) => aOne.stage === stage);
            const sEntry = sNow?.canRead && !isStageFolder({ path }) ? await readStageEntry(stage, path).catch(() => undefined) : undefined;
            const sIsGone = !!sEntry?.ok && !sEntry.data;
            if (sSession !== getRequestSession()) return;
            setState((aState) => ({
                ...aState,
                folders: aState.folders.flatMap((aOne): StageFolder[] => {
                    if (aOne.stage !== stage) return [aOne];
                    if (!sNow) return [];
                    // what an account may read no longer is not kept
                    if (!sNow.canRead) return [sNow];
                    return [{ ...aOne, ...sNow, ...(sIsGone ? { files: aOne.files?.filter((aFile) => aFile.path !== path) } : {}) }];
                }),
            }));
            // it may be there by another name, which is not in the list yet
            if (!sNow) void sReload.current?.();
        },
        [setState],
    );
    /** The read as it ends, once the list tells what became of its stage. */
    const recheckOnRefusal = useCallback(
        <T,>(aFile: StageFileRef, aRead: Promise<T>): Promise<T> =>
            aRead.catch(async (aError) => {
                if (aError instanceof StatementError && !(aError instanceof NoAnswerError)) await recheck(aFile);
                throw aError;
            }),
        [recheck],
    );

    const readFiles = useCallback(
        async (aStage: string, aRequest: number) => {
            const sSession = getRequestSession();
            const change = (aFolder: Partial<StageFolder>) => {
                if (aRequest !== sLatest || sSession !== getRequestSession()) return;
                setState((aState) => ({ ...aState, folders: aState.folders.map((aOne) => (aOne.stage === aStage && aOne.canRead ? { ...aOne, ...aFolder } : aOne)) }));
            };
            change({ loading: true });
            // cancelled with its session: nothing to say
            const sResult = await listStageEntries(aStage).catch(() => undefined);
            if (sResult && !sResult.ok && !sResult.unanswered) await recheck({ stage: aStage, path: '' });
            change({ loading: false, ...(sResult?.ok ? { ...sResult.data, reason: undefined } : { files: undefined, reason: sResult?.reason, unanswered: sResult?.unanswered }) });
        },
        [setState, recheck],
    );

    const reload = useCallback(async () => {
        const sRequest = ++sLatest;
        const sSession = getRequestSession();
        setState((aState) => ({ ...aState, loading: true }));
        const sResult = await listStages().catch(() => undefined);
        if (sRequest !== sLatest || sSession !== getRequestSession()) return;
        if (!sResult?.ok) return setState((aState) => ({ ...aState, loading: false, error: sResult }));
        // the files on screen stay until the new list of them comes
        setState(({ folders, dropped, granted }) => ({
            loading: false,
            dropped,
            granted,
            loadedAt: Date.now(),
            folders: sResult.data.map((aStage) => ({
                // what an account may read no longer is not kept either
                ...(aStage.canRead ? folders.find(({ stage }) => stage === aStage.stage) : undefined),
                ...aStage,
                loading: aStage.canRead,
            })),
        }));
        for (const { stage, canRead } of sResult.data) if (canRead) void readFiles(stage, sRequest);
    }, [setState, readFiles]);
    sReload.current = reload;

    /** A stage that has been dropped (api/repository/stages dropStage) goes from the list, and with it the file that was shown of it. */
    const forget = useCallback(
        (aStage: string) => {
            setState((aState) => ({
                ...aState,
                folders: aState.folders.filter(({ stage }) => stage !== aStage),
                dropped: { stage: aStage },
            }));
            setTarget((aTarget) => (aTarget?.stage === aStage ? null : aTarget));
            // a list asked for before it went would bring it back
            void reload();
        },
        [setState, setTarget, reload],
    );

    /** A stage goes by another name (api/repository/stages renameStage), and what was shown of it is still shown. */
    const rename = useCallback(
        (aStage: string, aNew: string) => {
            setState((aState) => ({
                ...aState,
                folders: aState.folders.map((aOne) =>
                    aOne.stage === aStage
                        ? { ...aOne, stage: aNew, name: aNew.slice(aNew.indexOf('.') + 1), files: aOne.files?.map((aFile) => ({ ...aFile, stage: aNew })) }
                        : aOne,
                ),
            }));
            setTarget((aTarget) => (aTarget?.stage === aStage ? { ...aTarget, stage: aNew } : aTarget));
            void reload();
        },
        [setState, setTarget, reload],
    );

    /** Permissions of a stage were given or taken. */
    const regrant = useCallback((aStage: string) => setState((aState) => ({ ...aState, granted: { stage: aStage, at: Date.now() } })), [setState]);

    const reloadFolder = useCallback((aStage: string) => void readFiles(aStage, sLatest), [readFiles]);

    const { folders, loading } = sState;
    return {
        ...sState,
        error: sState.error && failureText(sState.error, t),
        /** The server did not answer when the list was asked for. */
        unanswered: sState.error?.unanswered,
        /** The list, or the files of one of them, is being read. */
        reading: loading || folders.some((aFolder) => aFolder.loading),
        folderOf: (aFile: Pick<StageFileRef, 'stage'>) => folders.find(({ stage }) => stage === aFile.stage),
        entryOf: (aFile: StageFileRef) => folders.find(({ stage }) => stage === aFile.stage)?.files?.find(({ path }) => path === aFile.path),
        reload,
        reloadFolder,
        recheck,
        recheckOnRefusal,
        rename,
        regrant,
        forget,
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
