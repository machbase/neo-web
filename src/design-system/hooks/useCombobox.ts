import { useTranslation } from 'react-i18next';
import { useState, useRef, useCallback, useMemo, KeyboardEvent, ChangeEvent } from 'react';

export interface ComboboxOption {
    value: string;
    label: string;
    /**
     * Secondary line under the label — where a label alone is ambiguous.
     *
     * A table list is the case this exists for: `database.owner.table` in one line is wider than
     * any field it fits in, so the option carries the bare name as its label and the qualifying
     * parts here. Search matches it too, so typing a database name still narrows the list.
     */
    description?: string;
    /** Tooltip content. Defaults to `label`, which is not enough once a description carries half the identity. */
    tooltip?: string;
    disabled?: boolean;
    testId?: string;
}

export interface UseComboboxProps {
    options: ComboboxOption[];
    value?: string;
    defaultValue?: string;
    onChange?: (value: string) => void;
    onSearch?: (query: string) => void;
    placeholder?: string;
    disabled?: boolean;
    searchable?: boolean;
    clearable?: boolean;
}

export interface UseComboboxReturn {
    // State
    isOpen: boolean;
    selectedValue: string;
    searchQuery: string;
    focusedIndex: number;
    filteredOptions: ComboboxOption[];

    // Refs
    inputRef: React.RefObject<HTMLInputElement>;
    listRef: React.RefObject<HTMLUListElement>;
    containerRef: React.RefObject<HTMLDivElement>;

    // Handlers
    handleInputChange: (e: ChangeEvent<HTMLInputElement>) => void;
    handleKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
    handleOptionClick: (value: string) => void;
    handleToggle: () => void;
    handleClear: () => void;
    setIsOpen: (open: boolean) => void;

    // Props getters
    getComboboxProps: () => {
        ref: React.RefObject<HTMLDivElement>;
        className?: string;
    };
    getInputProps: () => {
        ref: React.RefObject<HTMLInputElement>;
        role: string;
        'aria-expanded': boolean;
        'aria-controls': string;
        'aria-activedescendant': string;
        'aria-autocomplete': 'list' | 'none';
        value: string;
        placeholder?: string;
        disabled?: boolean;
        onChange: (e: ChangeEvent<HTMLInputElement>) => void;
        onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
        onFocus: () => void;
    };
    getTriggerProps: () => {
        onClick: () => void;
        'aria-label': string;
        disabled?: boolean;
    };
    getListProps: () => {
        ref: React.RefObject<HTMLUListElement>;
        role: string;
        id: string;
        'aria-labelledby'?: string;
    };
    getOptionProps: (option: ComboboxOption, index: number) => {
        id: string;
        role: string;
        'aria-selected': boolean;
        'aria-disabled': boolean;
        onClick: (e: React.MouseEvent) => void;
        onMouseEnter: () => void;
        'data-focused': boolean;
    };

    // Computed
    selectedOption: ComboboxOption | undefined;
    displayValue: string;
}

export const useCombobox = ({
    options,
    value,
    defaultValue = '',
    onChange,
    onSearch,
    placeholder: suppliedPlaceholder,
    disabled = false,
    searchable = true,
}: UseComboboxProps): UseComboboxReturn => {
    const { t } = useTranslation();
    const placeholder = suppliedPlaceholder ?? t('selection-controls.select-option.label');
    // State
    const [isOpen, setIsOpen] = useState(false);
    const [selectedValue, setSelectedValue] = useState(value ?? defaultValue);
    const [searchQuery, setSearchQuery] = useState('');
    const [focusedValue, setFocusedValue] = useState<string>();

    // Refs
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLUListElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);

    // Sync external value changes
    if (value !== undefined && value !== selectedValue) {
        setSelectedValue(value);
    }

    // Filter options based on search query
    const filteredOptions = useMemo(() => {
        if (!searchable || !searchQuery) {
            return options;
        }

        const query = searchQuery.toLowerCase();
        // The description is searched as well as the label. Splitting `MACHBASEDB.SYS.ATABLE`
        // into the two would otherwise have made the database and owner untypeable.
        return options.filter((option) => `${option.label} ${option.description ?? ''}`.toLowerCase().includes(query));
    }, [options, searchQuery, searchable]);

    // A translated label can move or leave the search results while the list is open.
    const focusedIndex = focusedValue === undefined ? -1 : filteredOptions.findIndex((option) => option.value === focusedValue);

    // Get selected option
    const selectedOption = useMemo(() => {
        return options.find((option) => option.value === selectedValue);
    }, [options, selectedValue]);

    // Display value in input
    const displayValue = useMemo(() => {
        if (isOpen && searchable) {
            return searchQuery;
        }
        return selectedOption?.label ?? '';
    }, [isOpen, searchable, searchQuery, selectedOption]);

    // Handle input change (search)
    const handleInputChange = useCallback(
        (e: ChangeEvent<HTMLInputElement>) => {
            const query = e.target.value;
            setSearchQuery(query);
            setFocusedValue(undefined);

            if (!isOpen) {
                setIsOpen(true);
            }

            onSearch?.(query);
        },
        [isOpen, onSearch]
    );

    // Handle option selection
    const handleOptionClick = useCallback(
        (optionValue: string) => {
            setSelectedValue(optionValue);
            setSearchQuery('');
            setIsOpen(false);
            setFocusedValue(undefined);
            justClosed.current = true;

            onChange?.(optionValue);

            // Return focus to input
            setTimeout(() => {
                inputRef.current?.focus();
            }, 0);
        },
        [onChange]
    );

    // Handle clear
    const handleClear = useCallback(() => {
        setSelectedValue('');
        setSearchQuery('');
        setFocusedValue(undefined);
        onChange?.('');
        inputRef.current?.focus();
    }, [onChange]);

    // Handle toggle
    const handleToggle = useCallback(() => {
        if (disabled) return;

        setIsOpen((prev) => {
            const newState = !prev;
            if (newState) {
                // Opening
                setSearchQuery('');
                setFocusedValue(undefined);
                inputRef.current?.focus();
            }
            return newState;
        });
    }, [disabled]);

    // Handle keyboard navigation
    const handleKeyDown = useCallback(
        (e: KeyboardEvent<HTMLInputElement>) => {
            if (disabled) return;

            switch (e.key) {
                case 'ArrowDown':
                case 'ArrowUp': {
                    e.preventDefault();
                    isKeyboardNavigation.current = true;
                    // Start at the edge when opening or switching from mouse to keyboard.
                    const current = isOpen && keyboardNavigationStarted.current ? focusedIndex : -1;
                    let next = current + (e.key === 'ArrowDown' ? 1 : -1);
                    if (next < 0) next = filteredOptions.length - 1;
                    else if (next >= filteredOptions.length) next = 0;
                    keyboardNavigationStarted.current = true;
                    setIsOpen(true);
                    setFocusedValue(filteredOptions[next]?.value);
                    break;
                }

                case 'Enter':
                    e.preventDefault();
                    if (isOpen && focusedIndex >= 0 && focusedIndex < filteredOptions.length) {
                        const option = filteredOptions[focusedIndex];
                        if (!option.disabled) {
                            handleOptionClick(option.value);
                        }
                    } else {
                        setIsOpen(true);
                    }
                    break;

                case 'Escape':
                    e.preventDefault();
                    // An open list takes Escape for itself: it goes no further, so a dialog around it stays open.
                    // A closed combobox lets it through to close the dialog.
                    if (isOpen) e.stopPropagation();
                    setIsOpen(false);
                    setSearchQuery('');
                    setFocusedValue(undefined);
                    break;

                case 'Tab':
                    setIsOpen(false);
                    setSearchQuery('');
                    setFocusedValue(undefined);
                    break;

                case 'Home':
                    if (isOpen) {
                        e.preventDefault();
                        isKeyboardNavigation.current = true;
                        setFocusedValue(filteredOptions[0]?.value);
                    }
                    break;

                case 'End':
                    if (isOpen) {
                        e.preventDefault();
                        isKeyboardNavigation.current = true;
                        setFocusedValue(filteredOptions[filteredOptions.length - 1]?.value);
                    }
                    break;

                default:
                    break;
            }
        },
        [disabled, isOpen, focusedIndex, filteredOptions, handleOptionClick]
    );

    // Scroll focused option into view
    const scrollToOption = useCallback((index: number) => {
        if (listRef.current) {
            const option = listRef.current.children[index] as HTMLElement;
            option?.scrollIntoView({ block: 'nearest' });
        }
    }, []);

    // Track if navigation is via keyboard
    const isKeyboardNavigation = useRef(false);

    // Track if keyboard navigation has started (to ignore mouse hover)
    const keyboardNavigationStarted = useRef(false);

    // Track if we just closed the dropdown (to prevent reopening on focus)
    const justClosed = useRef(false);

    // Auto-scroll when focused index changes (only for keyboard navigation)
    if (focusedIndex >= 0 && isKeyboardNavigation.current) {
        scrollToOption(focusedIndex);
        isKeyboardNavigation.current = false;
    }

    // Props getters
    const getComboboxProps = useCallback(() => {
        return {
            ref: containerRef,
        };
    }, []);

    const getInputProps = useCallback(() => {
        return {
            ref: inputRef,
            role: 'combobox' as const,
            'aria-expanded': isOpen,
            'aria-controls': 'combobox-listbox',
            'aria-activedescendant': focusedIndex >= 0 ? `combobox-option-${focusedIndex}` : '',
            'aria-autocomplete': (searchable ? 'list' : 'none') as 'list' | 'none',
            value: displayValue,
            placeholder,
            disabled,
            onChange: handleInputChange,
            onKeyDown: handleKeyDown,
            onFocus: () => {
                if (searchable && !justClosed.current) {
                    setIsOpen(true);
                }
                justClosed.current = false;
            },
        };
    }, [isOpen, focusedIndex, searchable, displayValue, placeholder, disabled, handleInputChange, handleKeyDown]);

    const getTriggerProps = useCallback(() => {
        return {
            onClick: handleToggle,
            'aria-label': t(isOpen ? 'selection-controls.close-dropdown.label' : 'selection-controls.open-dropdown.label'),
            disabled,
        };
    }, [handleToggle, isOpen, disabled, t]);

    const getListProps = useCallback(() => {
        return {
            ref: listRef,
            role: 'listbox' as const,
            id: 'combobox-listbox',
        };
    }, []);

    const getOptionProps = useCallback(
        (option: ComboboxOption, index: number) => {
            return {
                id: `combobox-option-${index}`,
                role: 'option' as const,
                'aria-selected': option.value === selectedValue,
                'aria-disabled': option.disabled ?? false,
                onClick: (e: React.MouseEvent) => {
                    e.stopPropagation();
                    if (!option.disabled) {
                        handleOptionClick(option.value);
                    }
                },
                onMouseEnter: () => {
                    keyboardNavigationStarted.current = false;
                    setFocusedValue(option.value);
                },
                'data-focused': index === focusedIndex,
            };
        },
        [selectedValue, focusedIndex, handleOptionClick]
    );

    return {
        // State
        isOpen,
        selectedValue,
        searchQuery,
        focusedIndex,
        filteredOptions,

        // Refs
        inputRef,
        listRef,
        containerRef,

        // Handlers
        handleInputChange,
        handleKeyDown,
        handleOptionClick,
        handleToggle,
        handleClear,
        setIsOpen,

        // Props getters
        getComboboxProps,
        getInputProps,
        getTriggerProps,
        getListProps,
        getOptionProps,

        // Computed
        selectedOption,
        displayValue,
    };
};
