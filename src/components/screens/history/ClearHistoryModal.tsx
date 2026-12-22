import { useState } from 'react';
import { Button, Modal } from '@/design-system/components';
import styles from './History.module.scss';

export interface ClearHistoryModalProps {
    /** Clears it; resolves to why it failed, or null. */
    onClear: () => Promise<string | null>;
    onClose: () => void;
    onCleared: () => void;
}

/** Asks before the account's query history is deleted. A failure is said here, with the dialog left open. */
export const ClearHistoryModal = ({ onClear, onClose, onCleared }: ClearHistoryModalProps) => {
    const [sPending, setPending] = useState(false);
    const [sReason, setReason] = useState<string | null>(null);

    const clear = async () => {
        setPending(true);
        setReason(null);
        const sFailure = await onClear();
        setPending(false);
        if (sFailure === null) onCleared();
        else setReason(sFailure);
    };

    return (
        <Modal.Root isOpen onClose={onClose} data-testid="history-clear-dialog">
            <Modal.Header>
                <Modal.Title>Clear query history</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <div>Delete all of your query history? This cannot be undone.</div>
                {sReason ? (
                    <p className={styles.clearFailure} role="alert">
                        Could not clear it. {sReason}
                    </p>
                ) : null}
            </Modal.Body>
            <Modal.Footer>
                <Button variant="danger" loading={sPending} onClick={clear} data-testid="history-clear-confirm">
                    Clear
                </Button>
                <Modal.Cancel autoFocus data-testid="history-clear-cancel">
                    Cancel
                </Modal.Cancel>
            </Modal.Footer>
        </Modal.Root>
    );
};
