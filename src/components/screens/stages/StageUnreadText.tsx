import { useTranslation } from 'react-i18next';
import { canDropStages } from './DropStageModal';

/** Why a stage's files could not be listed, and what can be done if it was for its folder: the server does not tell that apart. */
export const StageUnreadText = ({ reason }: { reason: string }) => {
    const { t } = useTranslation();
    return (
        <>
            {reason}
            {canDropStages() ? (
                <>
                    <br />
                    {t('workspace.stages.drop.moved.hint')}
                </>
            ) : null}
        </>
    );
};
