import { useTranslation } from 'react-i18next';
import { ServerWords } from '../shared/ServerWords';
import { canManageStage } from './stageModel';
import type { StageFolder } from './useStages';

/** What can be done about a stage whose files could not be listed, over what the server said: it does not tell the causes apart. */
export const StageUnreadText = ({ folder: { stage, reason, unanswered } }: { folder: Pick<StageFolder, 'stage' | 'reason' | 'unanswered'> }) => {
    const { t } = useTranslation();
    if (unanswered) return <>{t('workspace.stages.no-answer.hint')}</>;
    return (
        <>
            {t(canManageStage(stage) ? 'workspace.stages.drop.moved.hint' : 'workspace.stages.files.ask-owner.hint')}
            <ServerWords>{reason}</ServerWords>
        </>
    );
};
