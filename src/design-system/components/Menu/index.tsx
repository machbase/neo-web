import React, { createContext, useContext, ReactNode, useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { FOCUSABLE } from '../../hooks/focusable';
import styles from './index.module.scss';

// Context for sharing menu state
interface MenuContextValue {
    isOpen: boolean;
    setIsOpen: (open: boolean) => void;
    triggerRef: React.RefObject<HTMLDivElement>;
    containerRef: React.RefObject<HTMLDivElement>;
    menuId: string;
}

const MenuContext = createContext<MenuContextValue | null>(null);

const elementOf = (target: EventTarget | null): Element | null =>
    target instanceof Element ? target : target instanceof Node ? target.parentElement : null;

const isInsideMenuLayer = (target: EventTarget | null, menuId: string): boolean => {
    const el = elementOf(target);
    if (!el) return false;
    return el.closest('[data-menu-id]')?.getAttribute('data-menu-id') === menuId;
};

const useMenuContext = () => {
    const context = useContext(MenuContext);
    if (!context) {
        throw new Error('Menu compound components must be used within Menu.Root');
    }
    return context;
};

// A menu item disappears when it opens a dialog. Its trigger remains available for keyboard focus.
const useFocusTrigger = () => {
    const { triggerRef } = useMenuContext();
    return () => triggerRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
};

// Root Component
interface MenuRootProps {
    children: ReactNode;
    className?: string;
}

const MenuRoot = ({ children, className }: MenuRootProps) => {
    const [isOpen, setIsOpen] = useState(false);
    const triggerRef = useRef<HTMLDivElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const menuId = React.useId();

    // Close menu when clicking outside the trigger and portaled content
    useEffect(() => {
        if (!isOpen) return;
        const handleClickOutside = (event: MouseEvent) => {
            const target = event.target;
            if ((target instanceof Node && containerRef.current?.contains(target)) || isInsideMenuLayer(target, menuId)) return;
            setIsOpen(false);
        };
        document.addEventListener('click', handleClickOutside);
        return () => document.removeEventListener('click', handleClickOutside);
    }, [isOpen, menuId]);

    // Close menu when pressing ESC
    useEffect(() => {
        const handleEscKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && isOpen) {
                setIsOpen(false);
            }
        };

        document.addEventListener('keydown', handleEscKey);
        return () => document.removeEventListener('keydown', handleEscKey);
    }, [isOpen]);

    return (
        <MenuContext.Provider value={{ isOpen, setIsOpen, triggerRef, containerRef, menuId }}>
            <div ref={containerRef} className={`${styles.menu} ${className ?? ''}`}>
                {children}
            </div>
        </MenuContext.Provider>
    );
};

// Trigger Component
interface MenuTriggerProps {
    /** A function gets whether the menu is open (the button's aria-expanded). */
    children: ReactNode | ((isOpen: boolean) => ReactNode);
    className?: string;
}

const MenuTrigger = ({ children, className }: MenuTriggerProps) => {
    const { isOpen, setIsOpen, triggerRef } = useMenuContext();

    const handleClick = () => {
        setIsOpen(!isOpen);
    };

    const handleKeyDown = (event: React.KeyboardEvent) => {
        // A dialog may have returned focus here while its activation key is still held.
        if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
    };

    return (
        <div ref={triggerRef} onKeyDown={handleKeyDown} onClick={handleClick} className={`${styles['menu__trigger']} ${className ?? ''}`} tabIndex={-1}>
            {typeof children === 'function' ? children(isOpen) : children}
        </div>
    );
};

// Content Component (Portal-rendered menu)
interface MenuContentProps {
    'data-testid'?: string;
    children: ReactNode;
    className?: string;
    /** left: 8px in from the trigger's left edge; start: flush with it; right: flush with its right edge; beside: 8px out past its right edge. */
    align?: 'left' | 'start' | 'right' | 'beside';
    /** A list of choices: focus goes to the current item (aria-current) or the first, the arrows, Home and End move it, and Escape gives it back to the trigger. */
    keyboard?: boolean;
}

const MenuContent = ({ children, className, align = 'left', keyboard = false, 'data-testid': testId }: MenuContentProps) => {
    const { isOpen, setIsOpen, triggerRef, containerRef, menuId } = useMenuContext();
    const menuRef = useRef<HTMLDivElement>(null);
    const [position, setPosition] = useState({ top: 0, left: 0 });

    // Calculate position and prevent overflow
    const updatePosition = React.useCallback(() => {
        if (!triggerRef.current || !menuRef.current) return;

        const triggerRect = triggerRef.current.getBoundingClientRect();
        const menuRect = menuRef.current.getBoundingClientRect();
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;

        let top = triggerRect.bottom + window.scrollY + 4;
        let left =
            align === 'left'
                ? triggerRect.left + window.scrollX + 8
                : align === 'start'
                  ? triggerRect.left + window.scrollX
                  : align === 'beside'
                    ? triggerRect.right + window.scrollX + 8
                    : triggerRect.right + window.scrollX - menuRect.width;

        // Adjust if menu overflows right
        if (left + menuRect.width > viewportWidth) {
            left = viewportWidth - menuRect.width - 8;
        }

        // Adjust if menu overflows left
        if (left < 0) {
            left = 8;
        }

        // Adjust if menu overflows bottom
        if (top + menuRect.height > viewportHeight + window.scrollY) {
            top = triggerRect.top + window.scrollY - menuRect.height - 4;
        }

        setPosition({ top, left });
    }, [align, triggerRef]);

    useEffect(() => {
        if (isOpen) updatePosition();
    }, [isOpen, updatePosition]);

    // Recalculate position when menu content resizes
    useEffect(() => {
        if (!isOpen || !menuRef.current) return;
        const observer = new ResizeObserver(() => updatePosition());
        observer.observe(menuRef.current);
        return () => observer.disconnect();
    }, [isOpen, updatePosition]);

    // Handle outside click for Portal
    useEffect(() => {
        if (!isOpen) return;
        const handleClickOutside = (event: MouseEvent) => {
            const target = event.target;
            const isClickInsideTrigger = target instanceof Node && Boolean(containerRef.current?.contains(target));
            const isClickInsideMenu = (target instanceof Node && Boolean(menuRef.current?.contains(target))) || isInsideMenuLayer(target, menuId);
            if (!isClickInsideTrigger && !isClickInsideMenu) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [isOpen, setIsOpen, containerRef, menuId]);

    useEffect(() => {
        if (!isOpen || !keyboard) return;
        const start = menuRef.current?.querySelector<HTMLElement>('[aria-current="true"]') ?? menuRef.current?.querySelector<HTMLElement>('button:not(:disabled)');
        start?.focus({ preventScroll: true });
        start?.scrollIntoView?.({ block: 'nearest' });
    }, [isOpen, keyboard]);

    const handleKeyDown = (event: React.KeyboardEvent) => {
        if (event.key === 'Escape' || event.key === 'Tab') {
            event.preventDefault();
            setIsOpen(false);
            triggerRef.current?.querySelector<HTMLElement>('button')?.focus();
            return;
        }
        const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []);
        const at = items.indexOf(document.activeElement as HTMLElement);
        const last = items.length - 1;
        const next = { ArrowDown: at === last ? 0 : at + 1, ArrowUp: at <= 0 ? last : at - 1, Home: 0, End: last }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        items[next]?.focus();
    };

    if (!isOpen) return null;

    return createPortal(
        <div ref={menuRef} onKeyDown={keyboard ? handleKeyDown : undefined} data-testid={testId} data-menu-id={menuId} className={`${styles['menu__content']} ${className ?? ''}`} style={{ position: 'absolute', top: `${position.top}px`, left: `${position.left}px` }}>
            {children}
        </div>,
        document.body
    );
};

// Item Component
interface MenuItemProps {
    tabIndex?: number;
    'data-testid'?: string;
    children: ReactNode;
    onClick?: () => void;
    icon?: ReactNode;
    rightIcon?: ReactNode;
    disabled?: boolean;
    className?: string;
    'aria-pressed'?: boolean;
    restoreTriggerFocusOnKeyboardSelect?: boolean;
    /** The one of the list that is open now. */
    'aria-current'?: boolean;
    title?: string;
}

const MenuItem = ({ children, tabIndex, onClick, icon, disabled = false, className, rightIcon, restoreTriggerFocusOnKeyboardSelect = false, 'data-testid': testId, 'aria-pressed': ariaPressed, 'aria-current': ariaCurrent, title }: MenuItemProps) => {
    const { setIsOpen, triggerRef } = useMenuContext();
    const focusTrigger = useFocusTrigger();

    const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (disabled) return;
        // The item disappears on selection. A dialog opened by onClick should remember the trigger.
        const trigger = triggerRef.current;
        (trigger?.querySelector<HTMLElement>(FOCUSABLE) ?? trigger)?.focus({ preventScroll: true });
        onClick?.();
        if (restoreTriggerFocusOnKeyboardSelect && event.detail === 0) focusTrigger();
        setIsOpen(false);
    };

    const itemClasses = [styles['menu__item'], disabled && styles['menu__item--disabled'], className].filter(Boolean).join(' ');

    return (
        <button type="button" tabIndex={tabIndex} data-testid={testId} className={itemClasses} onClick={handleClick} disabled={disabled} aria-pressed={ariaPressed} aria-current={ariaCurrent} title={title}>
            {icon && <span className={styles['menu__item-icon']}>{icon}</span>}
            <span className={styles['menu__item-label']}>{children}</span>
            {rightIcon && <span className={styles['menu__item-icon']}>{rightIcon}</span>}
        </button>
    );
};

// Divider Component
const MenuDivider = () => {
    return <div className={styles['menu__divider']} />;
};

// Export compound component
const Menu = {
    Root: MenuRoot,
    Trigger: MenuTrigger,
    Content: MenuContent,
    Item: MenuItem,
    Divider: MenuDivider,
    useFocusTrigger,
};

export { Menu };
