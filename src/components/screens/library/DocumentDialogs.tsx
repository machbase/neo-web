import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import type { WorkspaceDocView, WorkspaceFailure } from '@/api/repository/workspaceDocs';
import { Alert, Button, Modal } from '@/design-system/components';
import { DocumentDialog } from './DocumentDialog';
import { workspaceFailureText } from './workspaceFailure';
import dialog from '../shared/Dialog.module.scss';
import styles from './DocumentDialog.module.scss';

export interface DeleteModalProps {
    pDoc: WorkspaceDocView;
    /** Answers why it could not be deleted. */
    pOnDelete: () => Promise<WorkspaceFailure | undefined>;
    pOnClose: () => void;
}

export const DeleteModal = ({ pDoc, pOnDelete, pOnClose }: DeleteModalProps) => {
    const { t } = useTranslation();
    const [sFailure, setFailure] = useState<WorkspaceFailure>();
    const [sIsDeleting, setIsDeleting] = useState(false);

    const handleDelete = async () => {
        if (sIsDeleting) return;
        setIsDeleting(true);
        setFailure(undefined);
        const failure = await pOnDelete();
        setIsDeleting(false);
        setFailure(failure);
    };

    return (
        <DocumentDialog
            title={t('workspace.library.delete.title')}
            isBusy={sIsDeleting}
            onClose={pOnClose}
            className={dialog.ground}
            data-testid="library-delete-modal"
            footer={
                <>
                    <Button variant="secondary" autoFocus className={dialog.plain} disabled={sIsDeleting} onClick={pOnClose}>
                        {t('common.cancel.label')}
                    </Button>
                    <Button variant="danger" loading={sIsDeleting} onClick={() => void handleDelete()} data-testid="library-delete-confirm">
                        {t('explorer.delete.label')}
                    </Button>
                </>
            }
        >
            <p>
                <b>{pDoc.name}</b>
            </p>
            <p>{t('workspace.library.delete.body', { count: pDoc.changes.length })}</p>
            {sFailure ? <Alert title={t('workspace.library.delete.error')} message={workspaceFailureText(sFailure, t)} /> : null}
        </DocumentDialog>
    );
};

export interface Conflict {
    /** What was not done. */
    action: 'restore' | 'delete' | 'rename';
    /** The version that got there first; without it the document could not be read again. */
    version?: number;
}

const NOT_DONE: Record<Conflict['action'], string> = {
    restore: 'workspace.library.restore.error',
    delete: 'workspace.library.delete.error',
    rename: 'workspace.library.rename.error',
};

/** Someone saved first: says what was not done, and leaves the version on screen until it is asked for. */
export const ConflictModal = ({ pConflict, pOnShow, pOnClose }: { pConflict: Conflict; pOnShow: () => void; pOnClose: () => void }) => {
    const { t } = useTranslation();
    return (
        <DocumentDialog
            title={t('workspace.library.conflict.title')}
            onClose={pOnClose}
            className={dialog.ground}
            data-testid="library-conflict-modal"
            footer={
                <>
                    <Modal.Cancel className={dialog.plain}>{t('common.close.label')}</Modal.Cancel>
                    <Modal.Confirm autoFocus onClick={pOnShow} data-testid="library-conflict-show">
                        {t('workspace.library.conflict.label')}
                    </Modal.Confirm>
                </>
            }
        >
            <p>
                {pConflict.version ? t('workspace.library.conflict-version.body', { version: pConflict.version }) : t('workspace.library.conflict.body')}{' '}
                <b>{t(NOT_DONE[pConflict.action])}</b>
            </p>
            <p className={styles.hint}>{t('workspace.library.conflict.hint')}</p>
        </DocumentDialog>
    );
};

export interface NewerModalProps {
    /** The version the changes were made from, and the latest one; without it the document could not be read again. */
    base: number;
    latest?: number;
    isSaving: boolean;
    onSave: () => void;
    /** Gives up the changes for the latest version. */
    onOpen: () => void;
    onClose: () => void;
}

/** Asked before changes are saved over a version they were not made from. */
export const NewerModal = ({ base, latest, isSaving, onSave, onOpen, onClose }: NewerModalProps) => {
    const { t } = useTranslation();
    return (
        <DocumentDialog
            title={t('workspace.library.conflict.title')}
            isBusy={isSaving}
            onClose={onClose}
            className={dialog.ground}
            data-testid="library-newer-modal"
            footer={
                <>
                    <Button variant="secondary" className={dialog.plain} disabled={isSaving} onClick={onClose}>
                        {t('common.cancel.label')}
                    </Button>
                    {latest ? (
                        <>
                            <Button variant="secondary" className={dialog.plain} disabled={isSaving} onClick={onOpen} data-testid="library-newer-open">
                                {t('workspace.library.newer.discard.label', { version: latest })}
                            </Button>
                            <Button loading={isSaving} onClick={onSave} data-testid="library-newer-save">
                                {t('workspace.library.save-version.label', { version: latest + 1 })}
                            </Button>
                        </>
                    ) : null}
                </>
            }
        >
            <p>
                {latest
                    ? t('workspace.library.newer.body', { latest, version: base, next: latest + 1 })
                    : t('workspace.library.newer-unread.body', { version: base })}
            </p>
        </DocumentDialog>
    );
};
