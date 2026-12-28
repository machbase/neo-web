import { useTranslation } from 'react-i18next';
import { LuFile } from 'react-icons/lu';
import { DOCUMENT_TABLE, type WorkspaceFailure } from '@/api/repository/workspaceDocs';
import { SETUP } from '@/api/repository/sysTableSetup';
import { Button, Modal } from '@/design-system/components';
import { SetupSteps } from '../setup/SetupSteps';
import { DocumentDialog } from './DocumentDialog';
import dialog from '../shared/Dialog.module.scss';

export interface FirstSaveModalProps {
    setup: NonNullable<WorkspaceFailure['setup']>;
    /** It is being tried again. */
    running: boolean;
    onClose: () => void;
    /** Not there for what is not an open tab. */
    onSaveFile?: () => void;
    onRetry: () => void;
    className?: string;
}

/** The first document could not be saved, because its table could not be made (#1610): where that stopped, and what can be done. */
export const FirstSaveModal = ({ setup: { steps, failure }, running, onClose, onSaveFile, onRetry, className = '' }: FirstSaveModalProps) => {
    const { t } = useTranslation();
    const { at, cause } = failure;
    const sTextKey = running
        ? 'workspace.library.setup.running.body'
        : cause === 'shape'
          ? 'workspace.library.setup.shape.error'
          : cause === 'unanswered' && at === SETUP.table
            ? 'workspace.library.setup.unanswered.error'
            : at === SETUP.table
              ? 'workspace.library.setup.table.error'
              : at === SETUP.indexes
                ? 'workspace.library.setup.indexes.error'
                : 'workspace.library.setup.check.error';

    return (
        <DocumentDialog
            title={t(running ? 'workspace.library.setup.saving.title' : 'workspace.library.setup.failed.title')}
            isWide
            isBusy={running}
            onClose={onClose}
            className={className}
            data-testid="library-setup-modal"
            footer={
                <>
                    <Modal.Cancel className={dialog.plain}>{t('common.close.label')}</Modal.Cancel>
                    {onSaveFile ? (
                        <Button
                            variant="secondary"
                            className={dialog.plain}
                            icon={<LuFile size={15} />}
                            disabled={running}
                            onClick={onSaveFile}
                            data-testid="library-setup-file"
                        >
                            {t('workspace.library.setup.file.label')}
                        </Button>
                    ) : null}
                    <Modal.Confirm disabled={running} onClick={onRetry} data-testid="library-setup-retry">
                        {t('new-board.try-again.label')}
                    </Modal.Confirm>
                </>
            }
        >
            <p role="status">
                {t(sTextKey)} <b>{t('workspace.library.setup.kept.body')}</b>
            </p>
            <SetupSteps
                narrow
                spec={DOCUMENT_TABLE}
                use={{ name: t('workspace.library.setup.use.label'), note: t('workspace.library.setup.use.hint') }}
                steps={steps}
                failure={running ? undefined : failure}
            />
        </DocumentDialog>
    );
};
