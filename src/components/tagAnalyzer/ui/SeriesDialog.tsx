import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BiSolidChart } from '@/assets/icons/Icon';
import { Modal } from '@/design-system/components/Modal';
import { Stack, Text } from './Presentation';
import styles from './SeriesDialog.module.scss';

export function SeriesDialog({
    title, onClose, onApply, message, applyDisabled, applyTestId, children, className, bodyClassName,
    'data-testid': testId,
}: {
    title: string;
    onClose: () => void;
    onApply: () => void;
    message?: string;
    applyDisabled?: boolean;
    applyTestId?: string;
    children: ReactNode;
    className?: string;
    bodyClassName?: string;
    'data-testid'?: string;
}) {
    const { t } = useTranslation();
    return (
        <Modal.Root isOpen onClose={onClose} className={[styles.modal, className].filter(Boolean).join(' ')} data-testid={testId}>
            <Modal.Header>
                <Modal.Title className={styles.title}>
                    <span className={styles.icon} aria-hidden="true"><BiSolidChart /></span>
                    {title}
                </Modal.Title>
                <Modal.Close data-testid="close" />
            </Modal.Header>
            <Modal.Body className={bodyClassName}><Stack>{children}</Stack></Modal.Body>
            <Modal.Footer>
                {message && <Text variant="caption" tone="danger" className={styles.message} role="status">{message}</Text>}
                <Modal.Cancel data-testid="cancel">{t('common.cancel.label')}</Modal.Cancel>
                <Modal.Confirm onClick={onApply} disabled={applyDisabled} data-testid={applyTestId ?? 'apply'}>
                    {t('common.apply.label')}
                </Modal.Confirm>
            </Modal.Footer>
        </Modal.Root>
    );
}
