import { useTranslation } from 'react-i18next';
import React, { createContext, useContext, ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MdClose } from 'react-icons/md';
import { useCombobox, type UseComboboxProps, type UseComboboxReturn, type ComboboxOption } from '../../hooks/useCombobox';
import useOutsideClick from '@/hooks/useOutsideClick';
import { Button } from '../Button';
import { FaCheck } from 'react-icons/fa';
import styles from './index.module.scss';

// Context for sharing combobox state
interface ComboboxContextValue extends UseComboboxReturn {}

const ComboboxContext = createContext<ComboboxContextValue | null>(null);

/** Breathing room the dropdown keeps from either viewport edge when it is wider than its trigger. */
const DROPDOWN_VIEWPORT_MARGIN = 8;
const DEFAULT_DROPDOWN_MAX_WIDTH = 420;

const useComboboxContext = () => {
    const context = useContext(ComboboxContext);
    if (!context) {
        throw new Error('Combobox compound components must be used within Combobox.Root');
    }
    return context;
};

// Root Component
export type ComboboxSize = 'sm' | 'md' | 'lg';

interface ComboboxRootProps extends UseComboboxProps {
    children: ReactNode;
    className?: string;
    label?: string | ReactNode;
    labelPosition?: 'top' | 'left';
    fullWidth?: boolean;
    size?: ComboboxSize;
    style?: React.CSSProperties;
}

const ComboboxRoot = ({ children, className, label, labelPosition = 'top', fullWidth = false, size, style, ...props }: ComboboxRootProps) => {
    const { t } = useTranslation();
    const combobox = useCombobox({ ...props, placeholder: props.placeholder ?? t('selection-controls.select-option.label') });

    // Close dropdown when clicking outside
    const handleOutsideClick = React.useCallback(() => {
        if (combobox.isOpen) {
            combobox.setIsOpen(false);
        }
    }, [combobox.isOpen, combobox.setIsOpen]);

    useOutsideClick(combobox.containerRef, handleOutsideClick);

    const comboboxId = `combobox-${Math.random().toString(36).substring(2, 9)}`;

    // Check if children contains Trigger component
    const hasTrigger = React.Children.toArray(children).some((child) => {
        return React.isValidElement(child) && (child.type as any) === ComboboxTrigger;
    });

    const containerClasses = [
        styles['combobox-container'],
        styles[`combobox-container--label-${labelPosition}`],
        fullWidth && styles['combobox-container--full-width'],
        !hasTrigger && styles['combobox-container--no-trigger'],
        size && styles[`combobox-container--${size}`],
        className,
    ]
        .filter(Boolean)
        .join(' ');

    const labelElement = label && (
        <label htmlFor={comboboxId} className={styles['combobox-label']}>
            {label}
        </label>
    );

    return (
        <ComboboxContext.Provider value={combobox}>
            <div className={containerClasses} style={style}>
                {labelPosition === 'top' && labelElement}
                <div className={styles['combobox-field-wrapper']}>
                    {labelPosition === 'left' && labelElement}
                    <div {...combobox.getComboboxProps()} id={comboboxId} className={styles.combobox}>
                        {children}
                    </div>
                </div>
            </div>
        </ComboboxContext.Provider>
    );
};

// Input Component
interface ComboboxInputProps {
    id?: string;
    'data-testid'?: string;
    className?: string;
    icon?: React.ReactNode;
    style?: React.CSSProperties;
}

const ComboboxInput = ({ id, className, icon, style, 'data-testid': testId }: ComboboxInputProps) => {
    const combobox = useComboboxContext();

    return (
        <div className={styles['combobox__input-wrapper']}>
            {icon && <span className={styles['combobox__input-icon']}>{icon}</span>}
            <input id={id} {...combobox.getInputProps()} data-testid={testId} className={`${styles['combobox__input']} ${className ?? ''}`} style={style} />
        </div>
    );
};

// Trigger Component
interface ComboboxTriggerProps {
    className?: string;
    children?: ReactNode;
    icon?: React.ReactNode;
}

const ComboboxTrigger = ({ className, children, icon }: ComboboxTriggerProps) => {
    const combobox = useComboboxContext();
    const { t } = useTranslation();
    const triggerProps = combobox.getTriggerProps();

    return (
        <Button
            type="button"
            variant="none"
            size="sm"
            icon={children ?? icon}
            onClick={triggerProps.onClick}
            disabled={triggerProps.disabled}
            className={`${styles['combobox__trigger']} ${combobox.isOpen ? styles['combobox__trigger--open'] : ''} ${className ?? ''}`}
            aria-label={t(combobox.isOpen ? 'selection-controls.close-dropdown.label' : 'selection-controls.open-dropdown.label')}
            aria-haspopup="listbox"
            aria-expanded={combobox.isOpen}
        />
    );
};

// Clear Button Component
interface ComboboxClearProps {
    className?: string;
}

const ComboboxClear = ({ className }: ComboboxClearProps) => {
    const { t } = useTranslation();
    const combobox = useComboboxContext();

    if (!combobox.selectedValue) {
        return null;
    }

    return (
        <button onClick={combobox.handleClear} className={`${styles['combobox__clear']} ${className ?? ''}`} type="button" aria-label={t('selection-controls.clear.label')}>
            <MdClose size={12} />
        </button>
    );
};

// Dropdown Component
interface ComboboxDropdownProps {
    children: ReactNode;
    className?: string;
    /**
     * `trigger` pins the dropdown to the field's width, as it has always been. `auto` lets it grow
     * to its content — the field width is the floor, `maxWidth` and the viewport are the ceiling —
     * and shifts it left when it would otherwise run off the right edge.
     */
    width?: 'trigger' | 'auto';
    /** Ceiling for `width="auto"`. */
    maxWidth?: number;
}

const ComboboxDropdown = ({ children, className, width = 'trigger', maxWidth = DEFAULT_DROPDOWN_MAX_WIDTH }: ComboboxDropdownProps) => {
    const combobox = useComboboxContext();
    const [position, setPosition] = useState({ top: 0, left: 0, width: 0 });
    const [leftAdjust, setLeftAdjust] = useState<number | null>(null);
    const dropdownRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (combobox.isOpen && combobox.containerRef.current) {
            const rect = combobox.containerRef.current.getBoundingClientRect();

            // Calculate available space below and above
            const spaceBelow = window.innerHeight - rect.bottom;
            const spaceAbove = rect.top;

            // Get dropdown height (use actual height if available, otherwise estimate)
            const dropdownHeight = dropdownRef.current?.offsetHeight || 300;

            // Render above if insufficient space below and more space available above
            const shouldRenderAbove = spaceBelow < dropdownHeight && spaceAbove > spaceBelow;

            setPosition({
                top: shouldRenderAbove
                    ? rect.top + window.scrollY - dropdownHeight - 4
                    : rect.bottom + window.scrollY + 4,
                left: rect.left + window.scrollX,
                width: rect.width,
            });
        }
    }, [combobox.isOpen, combobox.containerRef]);

    // An auto-width dropdown is only measurable once mounted, so the horizontal correction lands
    // here rather than in the effect above. useLayoutEffect runs before paint, so it is never seen
    // at the uncorrected left. The computation always starts from position.left, never from the
    // corrected value, so repeated runs converge instead of drifting. `left` is a document
    // coordinate — the dropdown is absolutely positioned — hence the scrollX terms.
    useLayoutEffect(() => {
        if (!combobox.isOpen || width !== 'auto') {
            setLeftAdjust(null);
            return;
        }
        const element = dropdownRef.current;
        if (!element) return;

        const viewportWidth = document.documentElement.clientWidth;
        const rightLimit = window.scrollX + viewportWidth - DROPDOWN_VIEWPORT_MARGIN - element.offsetWidth;
        const nextLeft = Math.max(window.scrollX + DROPDOWN_VIEWPORT_MARGIN, Math.min(position.left, rightLimit));
        setLeftAdjust(nextLeft === position.left ? null : nextLeft);
    }, [combobox.isOpen, width, position.left, combobox.filteredOptions]);

    // Handle outside click for Portal-rendered dropdown
    useEffect(() => {
        if (!combobox.isOpen) return;

        const handleClickOutside = (event: MouseEvent) => {
            const target = event.target as Node;
            const isClickInsideContainer = combobox.containerRef.current?.contains(target);
            const isClickInsideDropdown = dropdownRef.current?.contains(target);

            if (!isClickInsideContainer && !isClickInsideDropdown) {
                combobox.setIsOpen(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [combobox.isOpen]);

    if (!combobox.isOpen) {
        return null;
    }

    return createPortal(
        <div
            ref={dropdownRef}
            className={`${styles['combobox__dropdown']} ${className ?? ''}`}
            style={{
                position: 'absolute',
                top: `${position.top}px`,
                left: `${leftAdjust ?? position.left}px`,
                ...(width === 'auto'
                    ? {
                          minWidth: `${position.width}px`,
                          width: 'max-content',
                          maxWidth: `min(${maxWidth}px, calc(100vw - ${DROPDOWN_VIEWPORT_MARGIN * 2}px))`,
                      }
                    : { width: `${position.width}px` }),
            }}
        >
            {children}
        </div>,
        document.body
    );
};

// List Component
interface ComboboxListProps {
    children?: (option: ComboboxOption, index: number) => ReactNode;
    className?: string;
    emptyMessage?: string;
}

const ComboboxList = ({ children, className, emptyMessage }: ComboboxListProps) => {
    const { t } = useTranslation();
    const combobox = useComboboxContext();

    return (
        <ul {...combobox.getListProps()} className={`${styles['combobox__list']} scrollbar-dark ${className ?? ''}`}>
            {combobox.filteredOptions.length === 0 ? (
                <li className={styles['combobox__empty']}>{emptyMessage ?? t('selection-controls.no-results.label')}</li>
            ) : (
                <>
                    {children
                        ? combobox.filteredOptions.map((option, index) => children(option, index))
                        : combobox.filteredOptions.map((option, index) => <ComboboxOption key={option.value} option={option} index={index} />)}
                </>
            )}
        </ul>
    );
};

// Option Component
interface ComboboxOptionProps {
    option: ComboboxOption;
    index: number;
    className?: string;
    children?: ReactNode;
}

const ComboboxOption = ({ option, index, className, children }: ComboboxOptionProps) => {
    const combobox = useComboboxContext();
    const props = combobox.getOptionProps(option, index);
    const isSelected = props['aria-selected'];
    const isFocused = props['data-focused'];
    const isDisabled = props['aria-disabled'];

    return (
        <li
            {...props}
            data-testid={option.testId}
            title={option.tooltip ?? undefined}
            className={`${styles['combobox__option']} ${className ?? ''} ${isSelected ? styles['combobox__option--selected'] : ''} ${
                isFocused ? styles['combobox__option--focused'] : ''
            } ${isDisabled ? styles['combobox__option--disabled'] : ''}`}
        >
            {children ?? (
                <>
                    {option.description ? (
                        <span className={styles['combobox__option-text']}>
                            <span className={styles['combobox__option-label']}>{option.label}</span>
                            <span className={styles['combobox__option-description']}>{option.description}</span>
                        </span>
                    ) : (
                        <span className={styles['combobox__option-label']}>{option.label}</span>
                    )}
                    {isSelected && <FaCheck size={10} className={styles['combobox__option-check']} />}
                </>
            )}
        </li>
    );
};

// Export compound components
export const Combobox = {
    Root: ComboboxRoot,
    Input: ComboboxInput,
    Trigger: ComboboxTrigger,
    Clear: ComboboxClear,
    Dropdown: ComboboxDropdown,
    List: ComboboxList,
    Option: ComboboxOption,
};

// Export types
export type { ComboboxOption, UseComboboxProps };
