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
    /** How many accounts see it; undefined when they do and how many is not known. */
    pShared: number | undefined;
    /** Answers why it could not be deleted. */
    pOnDelete: () => Promise<WorkspaceFailure | undefined>;
    pOnClose: () => void;
}

export const DeleteModal = ({ pDoc, pShared, pOnDelete, pOnClose }: DeleteModalProps) => {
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
            {pShared === 0 ? null : <p>{pShared ? t('workspace.library.delete-shared.body', { count: pShared }) : t('workspace.library.delete-shared-unknown.body')}</p>}
            {sFailure ? <Alert title={t('workspace.library.delete.error')} message={workspaceFailureText(sFailure, t)} /> : null}
        </DocumentDialog>
    );
};

export interface Conflict {
    /** What was not done. */
    action: 'restore' | 'share' | 'share-latest' | 'delete' | 'rename';
    /** The version that got there first; without it the document could not be read again. */
    version?: number;
}

const NOT_DONE: Record<Conflict['action'], string> = {
    restore: 'workspace.library.restore.error',
    share: 'workspace.library.conflict-share-first.body',
    'share-latest': 'workspace.library.share-latest.error',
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
