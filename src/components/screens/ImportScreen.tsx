import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { LuCheck } from 'react-icons/lu';
import { useRecoilState, useSetRecoilState } from 'recoil';
import { recordsImportJobs } from '@/api/repository/importJobs';
import { listStageEntries } from '@/api/repository/stages';
import { Screen, Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';
import { localizeScreenTitle } from '@/i18n/tabTitle';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { useManagementTabs } from '@/features/tabs/runtime';
import { gCatalogTarget } from '@/recoil/catalog';
import { gImportFiles } from '@/recoil/importFiles';
import { gImportStageFiles, gLoadsTarget, type StageFileRef } from '@/recoil/stages';
import { useFileDrop } from './home/useFileDrop';
import { CheckStep } from './import/CheckStep';
import { ColumnsStep } from './import/ColumnsStep';
import { DropZone, FilesStep, ParquetNotice } from './import/FilesStep';
import { FileView } from './import/FileView';
import { addFiles, chooseStageFiles, getImport, goToStep, isLoading, loadTarget, tableDisplayPath, useImport, type ImportState } from './import/importStore';
import { LoadStep } from './import/LoadStep';
import { rowsText } from './import/text';
import { baseName, FILE_TYPES, isParquet, isReadableFile, isStageSource, isZstd, stageSourceOf } from './import/source';
import { StagePicker } from './import/StagePicker';
import { failureText, stageLabel } from './stages/stageModel';
import styles from './import/Import.module.scss';

// Import data (#1610): files of this computer or of a stage into a table, in four steps. The state is in importStore, outside the tab.

const STEPS: readonly { id: string; name: (t: TFunction) => string }[] = [
    { id: 'files', name: (t) => t('workspace.import.step.files.label') },
    { id: 'columns', name: (t) => t('workspace.import.step.columns.label') },
    { id: 'check', name: (t) => t('workspace.import.step.check.label') },
    { id: 'load', name: (t) => t('workspace.import.step.load.label') },
];

const Steps = ({ state: { step, load } }: { state: ImportState }) => {
    const { t } = useTranslation();
    return (
        <ol className={styles.steps} aria-label={t('workspace.import.steps.aria-label')}>
            {STEPS.map(({ id, name }, i) => {
                const sIsDone = i < step || load?.status === 'done';
                return (
                    <li key={id} className={sIsDone ? styles.done : undefined} aria-current={i === step ? 'step' : undefined}>
                        <button type="button" disabled={i >= step || !!load} onClick={() => goToStep(i as 0 | 1 | 2)} data-testid={`import-step-${id}`}>
                            <i>{sIsDone ? <LuCheck size={12} /> : i + 1}</i>
                            {name(t)}
                        </button>
                    </li>
                );
            })}
        </ol>
    );
};

const isBusy = () => {
    if (!isLoading()) return false;
    showTranslatedToast(Toast.error, (t) => t('workspace.import.busy.error'), { id: 'import-files' });
    return true;
};
/** Takes files chosen, dropped, or handed over by another screen. */
const take = (aFiles: readonly File[]) => {
    const { files, load } = getImport();
    const sReadable = aFiles.filter(({ name }) => isReadableFile(name));
    const sRefused = aFiles.filter((aFile) => !sReadable.includes(aFile) && !isParquet(aFile.name));
    if (sReadable.length && !load && files.some(({ file }) => isStageSource(file))) {
        showTranslatedToast(Toast.error, (t) => t('workspace.import.mixed.error'), { id: 'import-files' });
        return;
    }
    if (sRefused.length)
        showTranslatedToast(
            Toast.error,
            (t) => t('workspace.import.unreadable.error', { files: sRefused.map(({ name }) => name).join(', '), types: FILE_TYPES.join(' ') }),
            { id: 'import-files' },
        );
    // with nothing to add, what is here stays: the result of a load too
    if (sReadable.length) void addFiles(sReadable);
};
/** Takes a stage's files another screen names: how large they are and when they changed is asked of the stage. */
const takeStage = async (aFiles: readonly StageFileRef[]) => {
    const { stage } = aFiles[0];
    const sListed = await listStageEntries(stage).catch(() => undefined);
    if (!sListed || isBusy()) return;
    if (!sListed.ok) {
        showTranslatedToast(Toast.error, (t) => t('workspace.import.stage-read.error', { stage: stageLabel(stage), reason: failureText(sListed, t) }), {
            id: 'import-files',
        });
        return;
    }
    const sFound = sListed.data.files.filter((aEntry) => aFiles.some((aFile) => aFile.stage === stage && aFile.path === aEntry.path));
    const sUsed = sFound.filter(({ path, format }) => format && !isZstd(path));
    const sLeft = aFiles.filter(({ path }) => !sUsed.some((aEntry) => aEntry.path === path));
    if (sLeft.length)
        showTranslatedToast(Toast.error, (t) => t('workspace.import.gone.error', { files: sLeft.map(({ path }) => baseName(path)).join(', ') }), {
            id: 'import-files',
        });
    void chooseStageFiles(sUsed.map(stageSourceOf));
};

export const ImportScreen = () => {
    const { t } = useTranslation();
    const state = useImport();
    const [sHanded, setHanded] = useRecoilState(gImportFiles);
    const [sHandedStage, setHandedStage] = useRecoilState(gImportStageFiles);
    const setLoadsTarget = useSetRecoilState(gLoadsTarget);
    const [sIsPicking, setIsPicking] = useState(false);
    const [sParquet, setParquet] = useState<readonly string[]>([]);
    const setCatalogTarget = useSetRecoilState(gCatalogTarget);
    const management = useManagementTabs();
    const sInput = useRef<HTMLInputElement>(null);
    const receive = (aFiles: readonly File[]) => {
        if (!aFiles.length || isBusy()) return;
        setParquet(aFiles.filter(({ name }) => isParquet(name)).map(({ name }) => name));
        take(aFiles);
    };
    const drop = useFileDrop(receive);
    const { files, step, viewing } = state;

    useEffect(() => {
        if (!sHanded.length) return;
        setHanded([]);
        receive(sHanded);
    }, [sHanded, setHanded]);
    useEffect(() => {
        if (!sHandedStage.length) return;
        setHandedStage([]);
        if (isBusy()) return;
        setParquet([]);
        void takeStage(sHandedStage);
    }, [sHandedStage, setHandedStage]);

    const pick = () => !isBusy() && setIsPicking(true);
    const openHistory = () => {
        setLoadsTarget({ job: getImport().load!.job });
        management.open('loads', { name: SCREEN_TITLES.loads, code: undefined, savedCode: false });
    };
    const choose = () => sInput.current!.click();
    const openTable = () => {
        setCatalogTarget(loadTarget(getImport()));
        management.open('catalog', { name: SCREEN_TITLES.catalog, code: undefined, savedCode: false });
    };
    const sTotal = files.reduce((aSum, { rows }) => aSum + rows, 0);
    const sTable = step > 0 ? tableDisplayPath(state) : '';

    return (
        <div className={styles.dropArea} {...drop.handlers}>
            <Screen.Root className={styles.screen} data-testid="screen-import">
                {files.length && viewing ? (
                    <FileView state={state} />
                ) : (
                    <>
                        <Screen.Header
                            title={localizeScreenTitle('import', t)}
                            meta={
                                files.length ? (
                                    <>
                                        {files.length === 1 ? files[0].file.name : t('workspace.import.files.label', { count: files.length })} (
                                        {rowsText(sTotal, t)}){sTable ? ' → ' : ''}
                                        {sTable ? <b>{sTable}</b> : null}
                                    </>
                                ) : undefined
                            }
                        />
                        <Steps state={state} />
                        {sParquet.length ? (
                            // with no file here the drop zone has the button
                            <ParquetNotice names={sParquet} onStage={files.length ? pick : undefined} onClose={() => setParquet([])} />
                        ) : null}
                        {!files.length ? (
                            <Screen.Body>
                                <DropZone again={state.again} onChoose={choose} onStage={pick} />
                            </Screen.Body>
                        ) : step === 0 ? (
                            <FilesStep state={state} onChoose={choose} onStage={pick} />
                        ) : step === 1 ? (
                            <ColumnsStep state={state} />
                        ) : step === 2 ? (
                            <CheckStep state={state} />
                        ) : (
                            <LoadStep state={state} onOpenTable={openTable} onOpenHistory={recordsImportJobs() ? openHistory : undefined} />
                        )}
                    </>
                )}
            </Screen.Root>
            <input
                ref={sInput}
                type="file"
                multiple
                hidden
                // a Parquet file can be chosen, to be told where it goes
                accept={[...FILE_TYPES, '.parquet'].join(',')}
                onChange={(aEvent) => {
                    receive(Array.from(aEvent.target.files ?? []));
                    // the same file can be chosen again
                    aEvent.target.value = '';
                }}
                data-testid="import-file-input"
            />
            {sIsPicking ? (
                <StagePicker
                    chosen={state.load ? [] : files.map(({ file }) => file).filter(isStageSource)}
                    replaces={!state.load && files.some(({ file }) => !isStageSource(file))}
                    onClose={() => setIsPicking(false)}
                    onChoose={(aFiles) => {
                        setParquet([]);
                        void chooseStageFiles(aFiles);
                    }}
                />
            ) : null}
            {drop.isOver ? (
                <div className={styles.dropOverlay} aria-hidden="true" data-testid="import-drop-overlay">
                    {t('workspace.import.drop-over.label')}
                </div>
            ) : null}
        </div>
    );
};
