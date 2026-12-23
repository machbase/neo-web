import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import type { QueryHistoryReason } from '@/api/repository/queryHistory';
import { historyReason } from './historyModel';
import { Button, Modal } from '@/design-system/components';
import dialog from '../shared/Dialog.module.scss';
import styles from './History.module.scss';

export interface ClearHistoryModalProps {
    /** Clears it; resolves to why it failed, or null. */
    onClear: () => Promise<QueryHistoryReason | null>;
    onClose: () => void;
    onCleared: () => void;
}

/** Asks before the account's query history is deleted. A failure is said here, with the dialog left open. */
export const ClearHistoryModal = ({ onClear, onClose, onCleared }: ClearHistoryModalProps) => {
    const { t } = useTranslation();
    const [sPending, setPending] = useState(false);
    const [sReason, setReason] = useState<QueryHistoryReason | null>(null);

    const clear = async () => {
        setPending(true);
        setReason(null);
        const sFailure = await onClear();
        setPending(false);
        if (sFailure === null) onCleared();
        else setReason(sFailure);
    };

    return (
        <Modal.Root isOpen onClose={onClose} className={dialog.typeface} data-testid="history-clear-dialog">
            <Modal.Header>
                <Modal.Title>{t('workspace.history.clear.title')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <div>{t('workspace.history.clear.body')}</div>
                {sReason ? (
                    <p className={styles.clearFailure} role="alert">
                        {t('workspace.history.clear.error', { reason: historyReason(sReason, t) })}
                    </p>
                ) : null}
            </Modal.Body>
            <Modal.Footer>
                <Button variant="danger" loading={sPending} onClick={clear} data-testid="history-clear-confirm">
                    {t('workspace.history.clear.label')}
                </Button>
                <Modal.Cancel className={dialog.plain} autoFocus data-testid="history-clear-cancel">
                    {t('common.cancel.label')}
                </Modal.Cancel>
            </Modal.Footer>
        </Modal.Root>
    );
};
