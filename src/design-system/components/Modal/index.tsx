import { useTranslation } from 'react-i18next';
import React, { createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useModal, type UseModalProps } from '../../hooks/useModal';
import { Button } from '../Button';
import { ErrorBoundary } from '../ErrorBoundary';
import styles from './index.module.scss';

// Context
interface ModalContextValue extends ReturnType<typeof useModal> {
    depth: number;
    titleId: string;
    registerTitle: () => () => void;
}

const ModalContext = createContext<ModalContextValue | null>(null);

const useModalContext = () => {
    const context = useContext(ModalContext);
    if (!context) {
        throw new Error('Modal compound components must be used within Modal.Root');
    }
    return context;
};

// Root Component
interface ModalRootProps extends UseModalProps {
    children: React.ReactNode;
    className?: string;
    style?: React.CSSProperties;
    size?: 'sm' | 'md' | 'lg' | 'xl' | 'fit';
    'data-testid'?: string;
    'aria-label'?: string;
    /** Key handling for the dialog as a whole — e.g. Enter to apply, wherever focus sits inside it. */
    onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
}

const ModalRoot = ({ children, className, style, size = 'fit', 'data-testid': dataTestId, 'aria-label': ariaLabel, onKeyDown, ...modalProps }: ModalRootProps) => {
    const { t } = useTranslation();
    const parentModal = useContext(ModalContext);
    const depth = parentModal ? parentModal.depth + 1 : 0;
    const titleId = useId();
    const [titleCount, setTitleCount] = useState(0);
    const registerTitle = useCallback(() => {
        setTitleCount(count => count + 1);
        return () => setTitleCount(count => count - 1);
    }, []);
    const modal = useModal({ ...modalProps, depth });
    const contextValue = useMemo<ModalContextValue>(() => ({ ...modal, depth, titleId, registerTitle }), [modal, depth, titleId, registerTitle]);

    if (!modal.isOpen) return null;

    const sizeClass = styles[`modal--${size}`];

    return createPortal(
        <ModalContext.Provider value={contextValue}>
            <div {...modal.getOverlayProps()} className={styles['modal__overlay']} style={depth > 0 ? { zIndex: 100 + depth } : undefined} data-testid="modal-overlay">
                <div {...modal.getContentProps()} aria-label={ariaLabel} aria-labelledby={!ariaLabel && titleCount > 0 ? titleId : undefined} data-testid={dataTestId} onKeyDown={onKeyDown} className={`${styles.modal} ${sizeClass} ${className ?? ''}`} style={style}>
                    <span {...modal.getFocusStartProps()} className={styles['modal__focus-start']} />
                    {/* A dialog that fails to render keeps its failure inside the dialog — closing it
                        leaves the screen behind as it was (#1547). */}
                    <ErrorBoundary name={`dialog:${dataTestId ?? 'modal'}`} variant="unit" actions={[{ label: t('common.close.label'), testId: 'close-dialog', onClick: modal.close }]}>
                        {children}
                    </ErrorBoundary>
                </div>
            </div>
        </ModalContext.Provider>,
        document.body
    );
};

// Header Component
interface ModalHeaderProps {
    children: React.ReactNode;
    className?: string;
    style?: React.CSSProperties;
}

const ModalHeader = ({ children, className, style }: ModalHeaderProps) => {
    return (
        <div className={`${styles['modal__header']} ${className ?? ''}`} style={style}>
            {children}
        </div>
    );
};

// Title Component
interface ModalTitleProps {
    children: React.ReactNode;
    className?: string;
    style?: React.CSSProperties;
}

const ModalTitle = ({ children, className, style }: ModalTitleProps) => {
    const { titleId, registerTitle } = useModalContext();
    useLayoutEffect(() => registerTitle(), [registerTitle]);
    return (
        <div id={titleId} className={`${styles['modal__title']} ${className ?? ''}`} style={style}>
            {children}
        </div>
    );
};

// Title Component
interface ModalTitleSubProps {
    children: React.ReactNode;
    className?: string;
    style?: React.CSSProperties;
}

const ModalTitleSub = ({ children, className, style }: ModalTitleSubProps) => {
    return (
        <div className={`${styles['modal__title__sub']} ${className ?? ''}`} style={style}>
            {children}
        </div>
    );
};

// Body Component
interface ModalBodyProps {
    children: React.ReactNode;
    className?: string;
    style?: React.CSSProperties;
}

const ModalBody = ({ children, className, style }: ModalBodyProps) => {
    return (
        <div className={`${styles['modal__body']} scrollbar-dark ${className ?? ''}`} style={style}>
            {children}
        </div>
    );
};

// Body Content Component
interface ModalBodyContentProps {
    children: React.ReactNode;
    className?: string;
    style?: React.CSSProperties;
}

const ModalBodyContent = ({ children, className, style }: ModalBodyContentProps) => {
    return (
        <div className={`${styles['modal__body__content']} ${className ?? ''}`} style={style}>
            {children}
        </div>
    );
};

// Footer Component
interface ModalFooterProps {
    children?: React.ReactNode;
    className?: string;
    style?: React.CSSProperties;
}

const ModalFooter = ({ children, className, style }: ModalFooterProps) => {
    return (
        <div className={`${styles['modal__footer']} ${className ?? ''}`} style={style} data-testid="modal-footer">
            {children}
        </div>
    );
};

// Close Button Component
interface ModalCloseProps {
    children?: React.ReactNode;
    className?: string;
    style?: React.CSSProperties;
    'data-testid'?: string;
}

const ModalClose = ({ children, className, style, 'data-testid': dataTestId }: ModalCloseProps) => {
    const { t } = useTranslation();
    const modal = useModalContext();

    return (
        <button {...modal.getCloseButtonProps()} data-modal-close aria-label={t('common.modal-close.label')} data-testid={dataTestId} className={`${styles['modal__close']} ${className ?? ''}`} style={style}>
            {children ?? (
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M12 4L4 12M4 4L12 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
            )}
        </button>
    );
};

// Confirm Button Component
interface ModalConfirmProps {
    children?: React.ReactNode;
    className?: string;
    style?: React.CSSProperties;
    onClick?: () => void;
    disabled?: boolean;
    loading?: boolean;
    autoFocus?: boolean;
    'data-testid'?: string;
}

const ModalConfirm = ({ children, className, style, onClick, disabled, loading, autoFocus, 'data-testid': dataTestId }: ModalConfirmProps) => {
    const { t } = useTranslation();
    return (
        <Button data-testid={dataTestId} variant="primary" className={className} style={style} onClick={onClick} disabled={disabled} loading={loading} autoFocus={autoFocus}>
            {children ?? t('common.confirm.title')}
        </Button>
    );
};

// Cancel Button Component
interface ModalCancelProps {
    children?: React.ReactNode;
    className?: string;
    style?: React.CSSProperties;
    onClick?: () => void;
    autoFocus?: boolean;
    'data-testid'?: string;
}

const ModalCancel = ({ children, className, style, onClick, autoFocus, 'data-testid': dataTestId }: ModalCancelProps) => {
    const { t } = useTranslation();
    const modal = useModalContext();

    const handleClick = () => {
        if (onClick) {
            onClick();
        } else {
            modal.close();
        }
    };

    return (
        <Button data-testid={dataTestId} variant="secondary" className={className} style={style} onClick={handleClick} autoFocus={autoFocus}>
            {children ?? t('common.cancel.label')}
        </Button>
    );
};

// Compound exports
const Modal = {
    Root: ModalRoot,
    Header: ModalHeader,
    Title: ModalTitle,
    TitleSub: ModalTitleSub,
    Body: ModalBody,
    Content: ModalBodyContent,
    Footer: ModalFooter,
    Close: ModalClose,
    Confirm: ModalConfirm,
    Cancel: ModalCancel,
};

export { Modal };
export type { ModalRootProps, ModalHeaderProps, ModalTitleProps, ModalBodyProps, ModalFooterProps, ModalCloseProps, ModalConfirmProps, ModalCancelProps };
