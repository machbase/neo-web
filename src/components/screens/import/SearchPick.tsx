import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { FaCheck } from 'react-icons/fa';
import { LuSearch } from 'react-icons/lu';
import { MdOutlineKeyboardArrowDown } from 'react-icons/md';
import styles from './SearchPick.module.scss';

export interface SearchPickOption {
    value: string;
    label: string;
    selectedLabel?: string;
    description?: string;
    disabled?: boolean;
    testId?: string;
}

export interface SearchPickProps {
    options: readonly SearchPickOption[];
    value: string;
    onChange: (aValue: string) => void;
    placeholder?: string;
    searchPlaceholder?: string;
    emptyMessage?: string;
    disabled?: boolean;
    className?: string;
    menuWidth?: 'trigger' | 'auto';
    maxMenuWidth?: number;
    'aria-label'?: string;
    'data-testid': string;
}

const MARGIN = 8;
const GAP = 4;

// Measure the menu after applying its width limits. Filtering out a long label can move it back to the trigger.
const positionMenu = (aTrigger: HTMLButtonElement, aMenu: HTMLDivElement, aWidth: SearchPickProps['menuWidth'], aMaxWidth: number) => {
    const sRect = aTrigger.getBoundingClientRect();
    const sBelow = window.innerHeight - sRect.bottom;
    const sAbove = sBelow < 180 && sRect.top > sBelow;
    const sStyle = aMenu.style;
    sStyle.top = sAbove ? 'auto' : `${sRect.bottom + GAP}px`;
    sStyle.bottom = sAbove ? `${window.innerHeight - sRect.top + GAP}px` : 'auto';
    sStyle.maxHeight = `${Math.min(300, Math.max(0, (sAbove ? sRect.top : sBelow) - GAP - MARGIN))}px`;

    const sAuto = aWidth === 'auto';
    const sViewport = document.documentElement.clientWidth || window.innerWidth;
    const sLimit = Math.max(0, Math.min(aMaxWidth, sViewport - 2 * MARGIN));
    sStyle.width = sAuto ? 'max-content' : `${sRect.width}px`;
    sStyle.minWidth = sAuto ? `${Math.min(sRect.width, sLimit)}px` : '';
    sStyle.maxWidth = sAuto ? `${sLimit}px` : '';
    const sLeft = sAuto ? Math.max(MARGIN, Math.min(sRect.left, sViewport - MARGIN - aMenu.getBoundingClientRect().width)) : sRect.left;
    sStyle.left = `${sLeft}px`;
};

/** The trigger always reads the chosen value. Only the open menu has a search query. */
export const SearchPick = ({
    options,
    value,
    onChange,
    placeholder,
    searchPlaceholder,
    emptyMessage,
    disabled,
    className,
    menuWidth = 'trigger',
    maxMenuWidth = 420,
    'aria-label': ariaLabel,
    'data-testid': testId,
}: SearchPickProps) => {
    const { t } = useTranslation();
    const listId = useId();
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLUListElement>(null);
    const [menu, setMenu] = useState<{ query: string; focused?: string } | null>(null);
    const isOpen = !!menu && !disabled;
    const selected = options.find((aOption) => aOption.value === value);
    const triggerLabel = selected?.selectedLabel ?? selected?.label ?? placeholder ?? t('selection-controls.select-option.label');
    const searchLabel = searchPlaceholder ?? t('selection-controls.search.label');
    const query = menu?.query.toLowerCase();
    const visible = useMemo(
        () =>
            query
                ? options.filter((aOption) => `${aOption.label} ${aOption.selectedLabel ?? ''} ${aOption.description ?? ''}`.toLowerCase().includes(query))
                : options,
        [options, query],
    );
    // A new query starts at the first enabled row. Keyboard navigation tracks the value across list reordering.
    const focused = visible.findIndex((aOption) => !aOption.disabled && (menu?.focused === undefined || aOption.value === menu.focused));
    const optionId = (aIndex: number) => `${listId}-option-${aIndex}`;
    const close = useCallback(() => {
        setMenu(null);
        triggerRef.current?.focus({ preventScroll: true });
    }, []);

    useLayoutEffect(() => {
        if (disabled) setMenu(null);
        const trigger = triggerRef.current;
        const popup = menuRef.current;
        if (!trigger || !popup) return;

        const reposition = () => positionMenu(trigger, popup, menuWidth, maxMenuWidth);
        const outside = (aEvent: MouseEvent) => {
            const target = aEvent.target as Node;
            if (!trigger.contains(target) && !popup.contains(target)) setMenu(null);
        };
        const onEscape = (aEvent: KeyboardEvent) => {
            if (aEvent.key !== 'Escape' || aEvent.isComposing || aEvent.keyCode === 229) return;
            aEvent.preventDefault();
            aEvent.stopPropagation();
            close();
        };
        reposition();
        const observer = new ResizeObserver(reposition);
        observer.observe(trigger);
        observer.observe(popup);
        window.addEventListener('resize', reposition);
        window.addEventListener('scroll', reposition, true);
        document.addEventListener('mousedown', outside);
        document.addEventListener('keydown', onEscape, true);
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', reposition);
            window.removeEventListener('scroll', reposition, true);
            document.removeEventListener('mousedown', outside);
            document.removeEventListener('keydown', onEscape, true);
        };
    }, [isOpen, disabled, menuWidth, maxMenuWidth, close]);

    useLayoutEffect(() => {
        const list = listRef.current;
        if (!list) return;
        if (menu?.focused === undefined) list.scrollTop = 0;
        const row = focused >= 0 ? list.children[focused] : !menu?.query && list.querySelector('[aria-selected="true"]');
        if (row) row.scrollIntoView?.({ block: 'nearest' });
    }, [menu, focused, value]);

    const open = () => setMenu({ query: '', focused: value });
    const choose = (aOption?: SearchPickOption) => {
        if (!aOption || aOption.disabled) return;
        onChange(aOption.value);
        close();
    };

    const handleKey = (aEvent: ReactKeyboardEvent) => {
        if (disabled || aEvent.nativeEvent.isComposing || aEvent.keyCode === 229 || aEvent.nativeEvent.keyCode === 229) return;
        const key = aEvent.key;
        if (!menu) {
            if (key === 'Enter' || key === ' ' || key === 'ArrowDown') {
                aEvent.preventDefault();
                open();
            }
            return;
        }
        if (key === 'Tab') {
            // Let Tab continue from the trigger, not the end of the portaled menu.
            close();
            return;
        }
        if (key === 'Enter') {
            aEvent.preventDefault();
            choose(visible[focused] ?? visible.find((aOption) => !aOption.disabled));
            return;
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
        aEvent.preventDefault();
        const enabled = visible.filter((aOption) => !aOption.disabled);
        const index = enabled.indexOf(visible[focused]);
        const last = enabled.length - 1;
        const next = { ArrowDown: index === last ? 0 : index + 1, ArrowUp: index <= 0 ? last : index - 1, Home: 0, End: last }[key];
        if (next !== undefined) setMenu({ ...menu, focused: enabled[next]?.value });
    };

    return (
        <div className={className}>
            <button
                ref={triggerRef}
                type="button"
                className={styles.trigger}
                data-testid={testId}
                aria-haspopup="listbox"
                aria-expanded={isOpen}
                aria-controls={isOpen ? listId : undefined}
                aria-label={ariaLabel}
                title={triggerLabel}
                disabled={disabled}
                onClick={isOpen ? close : open}
                onKeyDown={handleKey}
            >
                <span className={selected ? undefined : styles.placeholder}>{triggerLabel}</span>
                <MdOutlineKeyboardArrowDown size={16} aria-hidden />
            </button>
            {isOpen && createPortal(
                <div
                    className={styles.menu}
                    ref={menuRef}
                    onMouseDown={(aEvent) => {
                        if (aEvent.target !== searchRef.current) aEvent.preventDefault();
                    }}
                >
                    <label className={styles.search}>
                        <LuSearch size={14} aria-hidden />
                        <input
                            ref={searchRef}
                            autoFocus
                            autoComplete="off"
                            role="combobox"
                            aria-expanded
                            aria-autocomplete="list"
                            aria-controls={listId}
                            aria-activedescendant={focused >= 0 ? optionId(focused) : undefined}
                            aria-label={searchLabel}
                            placeholder={searchLabel}
                            data-testid={`${testId}-search`}
                            value={menu.query}
                            onChange={(aEvent) => setMenu({ query: aEvent.target.value })}
                            onKeyDown={handleKey}
                        />
                    </label>
                    <ul ref={listRef} id={listId} role="listbox" aria-label={ariaLabel ?? searchLabel} className={`${styles.list} scrollbar-dark`}>
                        {visible.length === 0 && <li className={styles.empty} role="status">{emptyMessage ?? t('selection-controls.no-results.label')}</li>}
                        {visible.map((aOption, aIndex) => (
                            <li
                                key={aOption.value}
                                id={optionId(aIndex)}
                                role="option"
                                aria-selected={aOption.value === value}
                                aria-disabled={!!aOption.disabled}
                                data-testid={aOption.testId}
                                data-focused={aIndex === focused}
                                className={styles.option}
                                onClick={() => choose(aOption)}
                            >
                                <span>
                                    <span>{aOption.label}</span>
                                    {aOption.description && <small>{aOption.description}</small>}
                                </span>
                                {aOption.value === value && <FaCheck size={10} aria-hidden />}
                            </li>
                        ))}
                    </ul>
                </div>,
                document.body,
            )}
        </div>
    );
};
