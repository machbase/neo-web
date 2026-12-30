import { useTranslation } from 'react-i18next';
import { useState, type ReactNode } from 'react';
import { LuBoxes, LuRefreshCw, LuTriangleAlert } from 'react-icons/lu';
import { readStageEntry, type StageEntry } from '@/api/repository/stages';
import { Button, Screen } from '@/design-system/components';
import type { StageFileRef } from '@/recoil/stages';
import { Waiting } from '../shared/Waiting';
import { DropStageButton, DropStageModal, useTitleFocusAfterDrop, type DroppedStage } from './DropStageModal';
import { StageUnreadText } from './StageUnreadText';
import { stageLabel } from './stageModel';
import type { useStages } from './useStages';
import { answered, useRead } from '../catalog/useRead';

/** A file as its stage lists it; one past the end of the list has no size or time to tell. */
export type KnownFile = StageFileRef & Partial<Pick<StageEntry, 'size' | 'modified' | 'format'>>;

export interface FileGateProps {
    file: StageFileRef;
    stages: ReturnType<typeof useStages>;
    /** Opens the list to choose another file from. */
    onChoose: () => void;
    children: (aFile: KnownFile) => ReactNode;
    className?: string;
    'data-testid': string;
}

/** Shows the file once its stage has listed it, or says why it cannot be shown. */
export const FileGate = ({ file, stages, onChoose, children, className, 'data-testid': testId }: FileGateProps) => {
    const { t } = useTranslation();
    const { error, loading, loadedAt, reload, reloadFolder } = stages;
    // held here with its stage: the dialog stays while the file under it comes or changes
    const [sDropping, setDropping] = useState<DroppedStage>();
    useTitleFocusAfterDrop(testId);
    const sFolder = stages.folderOf(file);
    const sEntry = stages.entryOf(file);
    // past the end of the list: asked for by its name
    const sIsPast = !sEntry && !!sFolder?.isCut;
    const past = useRead(sIsPast ? JSON.stringify([file.stage, file.path, loadedAt]) : null, () =>
        stages.recheckOnRefusal(file, answered(readStageEntry(file.stage, file.path))),
    );
    const sPast = sIsPast && past.data?.path === file.path && past.data.stage === file.stage ? past.data : undefined;
    const sKnown: KnownFile | undefined = sEntry ?? sPast;
    const sName = stageLabel(file.stage);
    const state = () => {
        if (loadedAt === undefined && error)
            return (
                <Screen.State
                    variant="error"
                    icon={<LuTriangleAlert size={22} />}
                    title={t('workspace.stages.list.error')}
                    actions={
                        <Button loading={loading} icon={<LuRefreshCw size={15} />} onClick={() => void reload()}>
                            {t('new-board.try-again.label')}
                        </Button>
                    }
                >
                    {error}
                </Screen.State>
            );
        if (sFolder && !sFolder.canRead)
            return (
                <Screen.State variant="denied" title={t('workspace.stages.denied.title', { stage: sName })}>
                    {t('workspace.stages.denied.body')}
                </Screen.State>
            );
        if (sFolder?.reason)
            return (
                <Screen.State
                    variant="error"
                    icon={<LuTriangleAlert size={22} />}
                    title={t('workspace.stages.files.error', { stage: sName })}
                    actions={
                        <>
                            <Button loading={sFolder.loading} icon={<LuRefreshCw size={15} />} onClick={() => reloadFolder(file.stage)}>
                                {t('new-board.try-again.label')}
                            </Button>
                            <DropStageButton stage={file.stage} onClick={() => setDropping(sFolder)} />
                        </>
                    }
                >
                    <StageUnreadText folder={sFolder} />
                </Screen.State>
            );
        if (sIsPast && past.error)
            return (
                <Screen.State
                    variant="error"
                    icon={<LuTriangleAlert size={22} />}
                    title={t('workspace.stages.file.read.error')}
                    actions={
                        <Button loading={past.loading} icon={<LuRefreshCw size={15} />} onClick={past.reload}>
                            {t('new-board.try-again.label')}
                        </Button>
                    }
                >
                    <StageUnreadText folder={{ stage: file.stage, reason: past.reason, unanswered: !past.reason }} />
                </Screen.State>
            );
        if (loadedAt === undefined || loading || (sFolder && !sFolder.files) || (sIsPast && past.loading))
            return (
                <Screen.Body>
                    <Waiting label={t('workspace.controls.loading.label')} />
                </Screen.Body>
            );
        return (
            <Screen.State
                variant="empty"
                icon={<LuBoxes size={22} />}
                title={t(sFolder ? 'workspace.stages.missing.title' : 'workspace.stages.gone.title')}
                actions={<Button onClick={onChoose}>{t('workspace.stages.choose.label')}</Button>}
            >
                {sFolder ? t('workspace.stages.missing.body') : t('workspace.stages.gone.body', { stage: sName })}
            </Screen.State>
        );
    };
    return (
        <>
            {sKnown ? (
                children(sKnown)
            ) : (
                <Screen.Root className={className} data-testid={testId}>
                    {sFolder?.reason ? (
                        <Screen.Header title={sName} meta={sFolder.folder ? t('workspace.stages.stage.folder.label', { folder: sFolder.folder }) : undefined} />
                    ) : (
                        <Screen.Header title={file.path} meta={t('workspace.stages.stage.name.label', { stage: sName })} />
                    )}
                    {state()}
                </Screen.Root>
            )}
            {sDropping ? <DropStageModal pStage={sDropping} pOnClose={() => setDropping(undefined)} /> : null}
        </>
    );
};
