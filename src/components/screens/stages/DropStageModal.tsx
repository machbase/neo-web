import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { LuTrash2 } from 'react-icons/lu';
import { dropStage, type DropFailure, type Stage } from '@/api/repository/stages';
import { Alert, Button, Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';
import { TaggedText } from '@/i18n/TaggedText';
import { isCurUserEqualAdmin } from '@/utils';
import { DocumentDialog } from '../library/DocumentDialog';
import catalog from '../catalog/Catalog.module.scss';
import dialog from '../shared/Dialog.module.scss';
import { stageLabel } from './stageModel';
import { useStages } from './useStages';

export type DroppedStage = Pick<Stage, 'stage' | 'folder'>;

/** The server lets SYS alone drop a stage, whoever's it is. */
export const canDropStages = isCurUserEqualAdmin;

/** For a screen's state that a stage is at the bottom of: beside its first button. */
export const DropStageButton = ({ onClick }: { onClick: () => void }) => {
    const { t } = useTranslation();
    return canDropStages() ? (
        <Button variant="secondary" className={catalog.button} icon={<LuTrash2 size={15} />} onClick={onClick} data-testid="stage-drop">
            {t('workspace.stages.drop.label')}
        </Button>
    ) : null;
};

/** After a stage was dropped: the focus goes to the screen's title, when what had it is gone and no row of the side panel took it. */
export const useTitleFocusAfterDrop = (aScreen: string) => {
    const { dropped } = useStages();
    const sSeen = useRef(dropped);
    useEffect(() => {
        if (!dropped || dropped === sSeen.current) return;
        sSeen.current = dropped;
        const sFrame = requestAnimationFrame(() => {
            if (document.activeElement === document.body) document.querySelector<HTMLElement>(`[data-testid="${aScreen}"] [data-screen-title]`)?.focus();
        });
        return () => cancelAnimationFrame(sFrame);
    }, [dropped, aScreen]);
};

/** Asks, then drops the stage. Its folder on the server stays, and so do the files in it. */
export const DropStageModal = ({ pStage: { stage, folder }, pOnClose }: { pStage: DroppedStage; pOnClose: () => void }) => {
    const { t } = useTranslation();
    const { forget } = useStages();
    const [sFailure, setFailure] = useState<DropFailure>();
    const [sIsBusy, setIsBusy] = useState(false);
    const sName = stageLabel(stage);
    const reasonOf = ({ cause, reason }: DropFailure) =>
        cause === 'in-use' ? t('workspace.stages.drop.in-use.message') : cause === 'refused' ? reason : t('workspace.no-response.error');

    const handleDrop = async () => {
        if (sIsBusy) return;
        setIsBusy(true);
        setFailure(undefined);
        try {
            const sResult = await dropStage(stage);
            if (sResult.ok) {
                showTranslatedToast(Toast.success, (aT) => aT('workspace.stages.drop.success', { name: sName }), { id: 'stage-drop' });
                pOnClose();
                return forget(stage);
            }
            setFailure(sResult);
        } catch {
            // cancelled with its session
        }
        setIsBusy(false);
    };

    return (
        <DocumentDialog
            title={t('workspace.stages.drop.label')}
            isBusy={sIsBusy}
            onClose={pOnClose}
            className={dialog.ground}
            data-testid="stage-drop-modal"
            footer={
                <>
                    <Button variant="secondary" autoFocus className={dialog.plain} disabled={sIsBusy} onClick={pOnClose}>
                        {t('common.cancel.label')}
                    </Button>
                    {/* it lost the focus while it waited: refused, it takes it again */}
                    <Button
                        key={String(!!sFailure)}
                        autoFocus={!!sFailure}
                        variant="danger"
                        loading={sIsBusy}
                        onClick={() => void handleDrop()}
                        data-testid="stage-drop-confirm"
                    >
                        {t('workspace.stages.drop.confirm.label')}
                    </Button>
                </>
            }
        >
            <p>
                <TaggedText i18nKey="workspace.stages.drop.body" values={{ stage: sName, folder }} components={{ name: <b />, path: <code /> }} />
            </p>
            <p>{t('workspace.stages.drop.effect.body')}</p>
            {sFailure ? (
                <div role="alert">
                    <Alert
                        title={t(sFailure.cause === 'unsure' ? 'workspace.stages.drop.unsure.error' : 'workspace.stages.drop.error')}
                        message={reasonOf(sFailure)}
                    />
                </div>
            ) : null}
        </DocumentDialog>
    );
};
