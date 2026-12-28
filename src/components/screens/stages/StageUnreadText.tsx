import { useTranslation } from 'react-i18next';
import { ServerWords } from '../shared/ServerWords';
import { canDropStages } from './DropStageModal';
import type { StageFolder } from './useStages';

/** What can be done about a stage whose files could not be listed, over what the server said: it does not tell the causes apart. */
export const StageUnreadText = ({ folder: { reason, unanswered } }: { folder: StageFolder }) => {
    const { t } = useTranslation();
    if (unanswered) return <>{t('workspace.stages.no-answer.hint')}</>;
    return (
        <>
            {t(canDropStages() ? 'workspace.stages.drop.moved.hint' : 'workspace.stages.files.ask-owner.hint')}
            <ServerWords>{reason}</ServerWords>
        </>
    );
};
