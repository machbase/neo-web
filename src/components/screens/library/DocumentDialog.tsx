import type { ReactNode } from 'react';
import { Modal } from '@/design-system/components';
import styles from './DocumentDialog.module.scss';

export interface DocumentDialogProps {
    title: string;
    /** The buttons, the main one last. */
    footer: ReactNode;
    children: ReactNode;
    onClose: () => void;
    /** What was confirmed is on its way: it stays open until that is answered. */
    isBusy?: boolean;
    /** Room for a list to pick from. */
    isWide?: boolean;
    className?: string;
    'data-testid': string;
}

/** The frame My workspace's dialogs share: a title, what it is about, and the buttons under a line (#1610). */
export const DocumentDialog = ({ title, footer, children, onClose, isBusy, isWide, className = '', 'data-testid': testId }: DocumentDialogProps) => (
    <Modal.Root
        isOpen
        onClose={() => isBusy || onClose()}
        closeOnEscape={!isBusy}
        closeOnOutsideClick={!isBusy}
        className={`${styles.dialog} ${isWide ? styles.wide : ''} ${className}`}
        data-testid={testId}
    >
        <Modal.Header className={styles.header}>
            <Modal.Title className={styles.title}>{title}</Modal.Title>
            {isBusy ? null : <Modal.Close className={styles.close} />}
        </Modal.Header>
        <Modal.Body className={styles.body}>{children}</Modal.Body>
        <Modal.Footer className={styles.footer}>{footer}</Modal.Footer>
    </Modal.Root>
);
