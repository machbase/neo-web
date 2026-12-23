import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import { LuBoxes, LuRefreshCw, LuTriangleAlert } from 'react-icons/lu';
import { formatOfFile, type StageEntry } from '@/api/repository/stages';
import { Button, Screen } from '@/design-system/components';
import type { StageFileRef } from '@/recoil/stages';
import { Waiting } from '../shared/Waiting';
import { stageLabel } from './stageModel';
import type { useStages } from './useStages';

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
    const sFolder = stages.folderOf(file);
    const sEntry = stages.entryOf(file);
    if (sEntry) return <>{children(sEntry)}</>;
    if (sFolder?.isCut) return <>{children({ stage: file.stage, path: file.path, format: formatOfFile(file.path) })}</>;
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
                        <Button loading={sFolder.loading} icon={<LuRefreshCw size={15} />} onClick={() => reloadFolder(file.stage)}>
                            {t('new-board.try-again.label')}
                        </Button>
                    }
                >
                    {sFolder.reason}
                </Screen.State>
            );
        if (loadedAt === undefined || loading || (sFolder && !sFolder.files))
            return (
                <Screen.Body>
                    <Waiting label={t('workspace.controls.loading.label')} />
                </Screen.Body>
            );
        return (
            <Screen.State
                variant="empty"
                icon={<LuBoxes size={22} />}
                title={t('workspace.stages.missing.title')}
                actions={<Button onClick={onChoose}>{t('workspace.stages.choose.label')}</Button>}
            >
                {t('workspace.stages.missing.body')}
            </Screen.State>
        );
    };
    return (
        <Screen.Root className={className} data-testid={testId}>
            <Screen.Header title={file.path} meta={t('workspace.stages.stage.name.label', { stage: sName })} />
            {state()}
        </Screen.Root>
    );
};
