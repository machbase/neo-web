import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import type { WorkspaceDocView, WorkspaceFailure } from '@/api/repository/workspaceDocs';
import { Alert, Button, Modal } from '@/design-system/components';
import { workspaceFailureText } from './workspaceFailure';
import styles from './Library.module.scss';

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
        <Modal.Root isOpen onClose={pOnClose} className={styles.dialog} data-testid="library-delete-modal">
            <Modal.Header>
                <Modal.Title>{t('workspace.library.delete.title')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <p>
                    <b>{pDoc.name}</b>
                </p>
                <p>
                    {t('workspace.library.delete.body', { count: pDoc.changes.length })}
                </p>
                {sFailure ? <Alert title={t('workspace.library.delete.error')} message={workspaceFailureText(sFailure, t)} /> : null}
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel autoFocus className={styles.plain}>{t('common.cancel.label')}</Modal.Cancel>
                <Button variant="danger" loading={sIsDeleting} onClick={() => void handleDelete()} data-testid="library-delete-confirm">
                    {t('explorer.delete.label')}
                </Button>
            </Modal.Footer>
        </Modal.Root>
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
        <Modal.Root isOpen onClose={pOnClose} className={styles.dialog} data-testid="library-conflict-modal">
            <Modal.Header>
                <Modal.Title>{t('workspace.library.conflict.title')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <p>
                    {pConflict.version ? t('workspace.library.conflict-version.body', { version: pConflict.version }) : t('workspace.library.conflict.body')}{' '}
                    <b>{t(NOT_DONE[pConflict.action])}</b>
                </p>
                <p className={styles.note}>{t('workspace.library.conflict.hint')}</p>
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel className={styles.plain}>{t('common.close.label')}</Modal.Cancel>
                <Modal.Confirm autoFocus onClick={pOnShow} data-testid="library-conflict-show">
                    {t('workspace.library.conflict.label')}
                </Modal.Confirm>
            </Modal.Footer>
        </Modal.Root>
    );
};
