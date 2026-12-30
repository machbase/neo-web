import { useCallback, useState, type ReactNode } from 'react';
import { getHostModal } from './modalBinding';
import { runExtensionAction } from './extensionAction';

export interface ExtensionDialogProps {
    open: boolean;
    onClose: () => void;
    title?: ReactNode;
    subtitle?: ReactNode;
    size?: 'sm' | 'md' | 'lg' | 'xl' | 'fit';
    closeOnOverlayClick?: boolean;
    closeOnEsc?: boolean;
    showCloseButton?: boolean;
    footer?: ReactNode;
    confirmLabel?: string;
    onConfirm?: () => void;
    confirmDisabled?: boolean;
    confirmLoading?: boolean;
    cancelLabel?: string;
    children?: ReactNode;
}

function OpenDialog({ onClose, title, subtitle, size, closeOnOverlayClick, closeOnEsc, showCloseButton = true, footer,
    confirmLabel, onConfirm, confirmDisabled, confirmLoading, cancelLabel, children }: ExtensionDialogProps) {
    const Modal = getHostModal();
    const [dismissed, setDismissed] = useState(false);
    const close = useCallback(() => runExtensionAction(onClose, 'Could not close the dialog.', () => setDismissed(true)), [onClose]);

    return <Modal.Root isOpen={!dismissed} onClose={close} size={size} closeOnEscape={closeOnEsc} closeOnOutsideClick={closeOnOverlayClick} data-testid="extension-dialog">
        {(title != null || subtitle != null || showCloseButton) && <Modal.Header>
            <div style={{ minWidth: 0, flex: 1 }}>{title != null && <Modal.Title>{title}</Modal.Title>}{subtitle != null && <Modal.TitleSub>{subtitle}</Modal.TitleSub>}</div>
            {showCloseButton && <Modal.Close />}
        </Modal.Header>}
        <Modal.Body>{children}</Modal.Body>
        {footer === undefined ? <Modal.Footer>
            <Modal.Cancel>{cancelLabel}</Modal.Cancel>
            {onConfirm && <Modal.Confirm onClick={() => runExtensionAction(onConfirm, 'Could not confirm the dialog.')} disabled={confirmDisabled} loading={confirmLoading}>
                {confirmLabel}
            </Modal.Confirm>}
        </Modal.Footer> : footer != null && <Modal.Footer>{footer}</Modal.Footer>}
    </Modal.Root>;
}

export function Dialog(props: ExtensionDialogProps) {
    return props.open ? <OpenDialog {...props} /> : null;
}
