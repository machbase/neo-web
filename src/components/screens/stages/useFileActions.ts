import { useSetRecoilState, type SetterOrUpdater } from 'recoil';
import { SCREEN_TITLES, type ScreenKind } from '@/features/tabs/core/screens';
import { useManagementTabs } from '@/features/tabs/runtime';
import { gImportStageFiles, gLoadsTarget, gStageTarget, gStudioSources, type StageFileRef } from '@/recoil/stages';

/** Where a file of a stage goes from here: each leaves word for the other screen, then opens it. */
export const useFileActions = () => {
    const { open } = useManagementTabs();
    const setStageTarget = useSetRecoilState(gStageTarget);
    const setImportFiles = useSetRecoilState(gImportStageFiles);
    const setSources = useSetRecoilState(gStudioSources);
    const setLoads = useSetRecoilState(gLoadsTarget);
    const go =
        <T>(aScreen: ScreenKind, aSet: SetterOrUpdater<T>) =>
        (aValue: T) => {
            aSet(() => aValue);
            open(aScreen, { name: SCREEN_TITLES[aScreen], code: undefined, savedCode: false });
        };
    const one = ({ stage, path }: StageFileRef): StageFileRef => ({ stage, path });
    return {
        showInStages: (aFile: StageFileRef) => go('stages', setStageTarget)(one(aFile)),
        load: (aFile: StageFileRef) => go('import', setImportFiles)([one(aFile)]),
        addToStudio: (aFile: StageFileRef) => go('studio', setSources)([one(aFile)]),
        showLoads: (aTarget: { job: string } | { database: string; user: string; table: string }) => go('loads', setLoads)(aTarget),
    };
};
