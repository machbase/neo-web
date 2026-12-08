import { useTranslation } from 'react-i18next';
import { useEffect, useCallback, useRef, useId } from 'react';
import { focusables, isShown } from './focusable';

// Global modal stack to track open modals ordered by nesting depth, then open order.
interface ModalStackEntry {
    id: string;
    depth: number;
    getContent: () => HTMLElement | null;
    getFocusStart: () => HTMLElement | null;
}
const modalStack: ModalStackEntry[] = [];
let previousBodyOverflow = '';

export interface UseModalProps {
    isOpen: boolean;
    onClose: () => void;
    closeOnEscape?: boolean;
    /** Keep Escape and modified shortcuts from reaching the page behind this dialog. */
    blockBackgroundShortcuts?: boolean;
    closeOnOutsideClick?: boolean;
    depth?: number;
}

export interface UseModalReturn {
    isOpen: boolean;
    close: () => void;
    getOverlayProps: () => {
        onClick: (e: React.MouseEvent) => void;
        className: string;
    };
    getContentProps: () => {
        onClick: (e: React.MouseEvent) => void;
        ref: React.RefObject<HTMLDivElement>;
        role: string;
        'aria-modal': boolean;
    };
    /** Props for the spot inside the dialog that takes focus when it opens and no field of it already has. */
    getFocusStartProps: () => {
        ref: React.RefObject<HTMLSpanElement>;
        tabIndex: number;
        'data-modal-focus-start': boolean;
    };
    getCloseButtonProps: () => {
        onClick: () => void;
        'aria-label': string;
        type: 'button';
    };
}

export const useModal = ({
    isOpen,
    onClose,
    closeOnEscape = true,
    blockBackgroundShortcuts = false,
    closeOnOutsideClick = true,
    depth = 0,
}: UseModalProps): UseModalReturn => {
    const { t } = useTranslation();
    const contentRef = useRef<HTMLDivElement>(null);
    const mouseDownInsideRef = useRef(false);
    const focusStartRef = useRef<HTMLSpanElement>(null);
    const modalId = useId();

    // What had focus when the dialog opened, read while it first renders: by the time effects run
    // an autoFocus field inside it has already taken focus.
    const openerRef = useRef<HTMLElement | null>(null);
    const openerScopeRef = useRef<HTMLElement | null>(null);
    const openerWasTriggerRef = useRef(false);
    if (!isOpen) {
        openerRef.current = null;
        openerScopeRef.current = null;
        openerWasTriggerRef.current = false;
    } else if (!openerRef.current) {
        const sActive = (document.activeElement as HTMLElement | null) ?? document.body;
        openerRef.current = sActive;
        openerScopeRef.current = sActive.closest<HTMLElement>('.panel-wrap');
        openerWasTriggerRef.current = Boolean(sActive.closest('[data-testid="menu-trigger"]'));
    }

    // Track modal in stack ordered by nesting depth so simultaneous parent+child opens keep child on top.
    useEffect(() => {
        if (!isOpen) return;

        if (!modalStack.length) {
            previousBodyOverflow = document.body.style.overflow;
            document.body.style.overflow = 'hidden';
        }
        let insertAt = modalStack.length;
        while (insertAt > 0 && modalStack[insertAt - 1].depth > depth) insertAt -= 1;
        modalStack.splice(insertAt, 0, {
            id: modalId,
            depth,
            getContent: () => contentRef.current,
            getFocusStart: () => focusStartRef.current,
        });

        return () => {
            const index = modalStack.findIndex(entry => entry.id === modalId);
            if (index > -1) {
                modalStack.splice(index, 1);
                if (!modalStack.length) document.body.style.overflow = previousBodyOverflow;
            }
        };
    }, [isOpen, modalId, depth]);

    useEffect(() => {
        if (!isOpen || (!closeOnEscape && !blockBackgroundShortcuts)) return;

        const handleKeyDown = (event: KeyboardEvent) => {
            if (modalStack[modalStack.length - 1]?.id !== modalId) return;
            const escape = event.key === 'Escape';
            const command = event.ctrlKey || event.metaKey;
            if (blockBackgroundShortcuts && (escape || command || event.altKey)) {
                event.stopPropagation();
                // Keep native actions such as Copy, but don't open the browser's Save dialog.
                if (escape || (command && event.key.toLowerCase() === 's')) event.preventDefault();
            }
            if (escape && closeOnEscape) onClose();
        };

        // Save and tab navigation listen in different phases on document, even if focus
        // has fallen back to the body. Other dialogs let their own controls handle Escape first.
        if (blockBackgroundShortcuts) {
            window.addEventListener('keydown', handleKeyDown, true);
            return () => window.removeEventListener('keydown', handleKeyDown, true);
        }
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [isOpen, closeOnEscape, blockBackgroundShortcuts, onClose, modalId]);

    // Focus belongs to the dialog while it is open. Without this, keys typed right after it opened
    // (from a shortcut such as Cmd+S) went to the editor behind it, Tab never reached it, and closing
    // it dropped focus on the page.
    useEffect(() => {
        if (!isOpen) return;
        const sOpener = openerRef.current;
        const sScope = openerScopeRef.current;
        const sWasTrigger = openerWasTriggerRef.current;

        const isTopmost = () => modalStack[modalStack.length - 1]?.id === modalId;
        // Into the dialog unless one of its fields already took focus (autoFocus) or a deeper child modal is on top.
        if (isTopmost() && contentRef.current && !contentRef.current.contains(document.activeElement)) {
            focusStartRef.current?.focus({ preventScroll: true });
        }

        // Focus left on the page behind the dialog (the overlay was clicked, or nothing took it yet).
        // Lists and menus a dialog control opens are portaled next to the page, not inside it, so they are left alone.
        const isBehind = (aEl: Element | null) => !aEl || aEl === document.body || !!document.getElementById('root')?.contains(aEl);

        // Capture: Tab from behind the dialog comes back to it before the page (an editor there) takes the key.
        const handleTabFromBehind = (event: KeyboardEvent) => {
            if (event.key !== 'Tab' || !isTopmost() || !contentRef.current || !isBehind(document.activeElement)) return;
            const sItems = focusables(contentRef.current);
            event.preventDefault();
            (event.shiftKey ? sItems[sItems.length - 1] : sItems[0])?.focus();
        };
        // Bubble: Tab past either end of the dialog wraps around, unless a control inside used the key itself.
        const handleTabAtEdge = (event: KeyboardEvent) => {
            if (event.key !== 'Tab' || event.defaultPrevented || !isTopmost() || !contentRef.current) return;
            const sActive = document.activeElement as HTMLElement | null;
            if (!sActive || !contentRef.current.contains(sActive)) return;
            const sItems = focusables(contentRef.current);
            if (!sItems.length) {
                event.preventDefault();
                return;
            }
            if (event.shiftKey && (sActive === sItems[0] || !sItems.includes(sActive))) {
                event.preventDefault();
                sItems[sItems.length - 1].focus();
            } else if (!event.shiftKey && sActive === sItems[sItems.length - 1]) {
                event.preventDefault();
                sItems[0].focus();
            }
        };
        document.addEventListener('keydown', handleTabFromBehind, true);
        document.addEventListener('keydown', handleTabAtEdge);
        return () => {
            document.removeEventListener('keydown', handleTabFromBehind, true);
            document.removeEventListener('keydown', handleTabAtEdge);
            // Back to where it was before the dialog — only when focus would otherwise be lost, so a
            // dialog that hands focus somewhere on close (or opens the next dialog) keeps that.
            // If an enclosing parent modal is still open, keep focus inside that topmost modal so
            // keyboard actions (Enter/Space) can never leak to controls behind the overlay.
            requestAnimationFrame(() => {
                const sTop = modalStack[modalStack.length - 1];
                const sNow = document.activeElement;
                if (sTop) {
                    const sTopContent = sTop.getContent();
                    if (sTopContent && sNow && sTopContent.contains(sNow)) return;
                    if (sTopContent && sOpener && sTopContent.contains(sOpener) && isShown(sOpener)) {
                        sOpener.focus({ preventScroll: true });
                    } else {
                        sTop.getFocusStart()?.focus({ preventScroll: true });
                    }
                    return;
                }
                if (sNow && sNow !== document.body) return;
                if (sOpener && sOpener !== document.body && isShown(sOpener)) {
                    sOpener.focus({ preventScroll: true });
                } else if (sWasTrigger && sScope?.isConnected) {
                    const sTrigger = sScope.querySelector<HTMLElement>('[data-testid="menu-trigger"] button, [data-testid="menu-trigger"]');
                    if (sTrigger && isShown(sTrigger)) sTrigger.focus({ preventScroll: true });
                }
            });
        };
    }, [isOpen, modalId]);

    // Track mouse down inside modal content
    useEffect(() => {
        if (!isOpen || !closeOnOutsideClick) return;

        const handleMouseDown = (event: MouseEvent) => {
            if (contentRef.current) {
                mouseDownInsideRef.current = contentRef.current.contains(event.target as Node);
            }
        };

        document.addEventListener('mousedown', handleMouseDown);
        // A drag on a range input (the distance slider) starts as a *pointer* press; on touch and
        // pen there is no mouse event at all. Without this, releasing such a drag past the dialog
        // delivers the click to the overlay and throws the dialog away mid-gesture.
        document.addEventListener('pointerdown', handleMouseDown as EventListener);
        return () => {
            document.removeEventListener('mousedown', handleMouseDown);
            document.removeEventListener('pointerdown', handleMouseDown as EventListener);
        };
    }, [isOpen, closeOnOutsideClick]);

    const close = useCallback(() => {
        onClose();
    }, [onClose]);

    const handleOverlayClick = useCallback(
        (e: React.MouseEvent) => {
            if (!closeOnOutsideClick) return;

            // The second click of a double-click that opened the dialog lands on the overlay that
            // has just appeared under the pointer. It is not a click outside (issue #1587).
            if (e.detail > 1) return;

            // Only close if mouse was pressed outside and released outside
            if (contentRef.current && !contentRef.current.contains(e.target as Node) && !mouseDownInsideRef.current) {
                close();
            }
            mouseDownInsideRef.current = false;
        },
        [closeOnOutsideClick, close]
    );

    const handleContentClick = useCallback((e: React.MouseEvent) => {
        e.stopPropagation();
    }, []);

    const getOverlayProps = useCallback(
        () => ({
            onClick: handleOverlayClick,
            className: 'modal__overlay',
        }),
        [handleOverlayClick]
    );

    const getContentProps = useCallback(
        () => ({
            onClick: handleContentClick,
            ref: contentRef,
            role: 'dialog',
            'aria-modal': true as boolean,
        }),
        [handleContentClick]
    );

    const getFocusStartProps = useCallback(
        () => ({
            ref: focusStartRef,
            tabIndex: -1,
            'data-modal-focus-start': true as boolean,
        }),
        []
    );

    const getCloseButtonProps = useCallback(
        () => ({
            onClick: close,
            'aria-label': t('common.modal-close.label'),
            type: 'button' as const,
        }),
        [close, t]
    );

    return {
        isOpen,
        close,
        getOverlayProps,
        getContentProps,
        getFocusStartProps,
        getCloseButtonProps,
    };
};
