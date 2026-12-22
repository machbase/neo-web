import { useState } from 'react';
import type { WorkspaceDocView } from '@/api/repository/workspaceDocs';
import { Alert, Button, Modal } from '@/design-system/components';
import styles from './Library.module.scss';

export interface DeleteModalProps {
    pDoc: WorkspaceDocView;
    /** Answers why it could not be deleted. */
    pOnDelete: () => Promise<string | undefined>;
    pOnClose: () => void;
}

export const DeleteModal = ({ pDoc, pOnDelete, pOnClose }: DeleteModalProps) => {
    const [sFailure, setFailure] = useState<string>();
    const [sIsDeleting, setIsDeleting] = useState(false);

    const handleDelete = async () => {
        if (sIsDeleting) return;
        setIsDeleting(true);
        setFailure(undefined);
        const sReason = await pOnDelete();
        setIsDeleting(false);
        setFailure(sReason);
    };

    return (
        <Modal.Root isOpen onClose={pOnClose} className={styles.dialog} data-testid="library-delete-modal">
            <Modal.Header>
                <Modal.Title>Delete document</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <p>
                    <b>{pDoc.name}</b>
                </p>
                <p>
                    The document and its {pDoc.changes.length === 1 ? 'saved version' : `${pDoc.changes.length} saved versions`} will be deleted.
                    {' '}This cannot be undone.
                </p>
                {sFailure ? <Alert title="The document was not deleted." message={sFailure} /> : null}
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel autoFocus>Cancel</Modal.Cancel>
                <Button variant="danger" loading={sIsDeleting} onClick={() => void handleDelete()} data-testid="library-delete-confirm">
                    Delete
                </Button>
            </Modal.Footer>
        </Modal.Root>
    );
};

export interface Conflict {
    /** What was not done. */
    action: 'restore' | 'delete';
    /** The version that got there first; without it the document could not be read again. */
    version?: number;
}

const NOT_DONE: Record<Conflict['action'], string> = {
    restore: 'The version was not restored.',
    delete: 'The document was not deleted.',
};

/** Someone saved first: says what was not done, and leaves the version on screen until it is asked for. */
export const ConflictModal = ({ pConflict, pOnShow, pOnClose }: { pConflict: Conflict; pOnShow: () => void; pOnClose: () => void }) => (
    <Modal.Root isOpen onClose={pOnClose} className={styles.dialog} data-testid="library-conflict-modal">
        <Modal.Header>
            <Modal.Title>There is a newer version</Modal.Title>
            <Modal.Close />
        </Modal.Header>
        <Modal.Body>
            <p>
                {pConflict.version ? `v${pConflict.version} was saved while you had this document open.` : 'A newer version was saved while you had this document open.'}{' '}
                <b>{NOT_DONE[pConflict.action]}</b>
            </p>
            <p className={styles.note}>Look at the newer version, then try again.</p>
        </Modal.Body>
        <Modal.Footer>
            <Modal.Cancel>Close</Modal.Cancel>
            <Modal.Confirm autoFocus onClick={pOnShow} data-testid="library-conflict-show">
                Show newer version
            </Modal.Confirm>
        </Modal.Footer>
    </Modal.Root>
);
