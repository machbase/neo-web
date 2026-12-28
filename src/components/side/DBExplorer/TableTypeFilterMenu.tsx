import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import { Popover } from '@/design-system/components';
import { formatCount, TypeOption } from './explorerFilter';
import { TableTypeIcon } from './TableTypeIcon';

/** One that is not a table type (stage files) comes with its own name and icon. */
export type TypeMenuOption = TypeOption & { label?: string; icon?: ReactNode };

export interface TableTypeFilterMenuProps {
    pIsOpen: boolean;
    pPosition: { x: number; y: number };
    pDbName: string;
    pOptions: TypeMenuOption[];
    pOnToggle: (aType: string) => void;
    pOnSelectAll: () => void;
    pOnClear: () => void;
    /** Reset, where nothing checked hides every row instead of standing for no filter: it goes back to all of them. */
    pOnReset?: () => void;
    pOnClose: () => void;
}

/**
 * Table types present in one database, each with the number of tables it would reveal under
 * the current search. Checking a box does not close the menu — picking three types in a row
 * is the common case — so it closes on Escape or on a click outside.
 */
export const TableTypeFilterMenu = ({ pIsOpen, pPosition, pDbName, pOptions, pOnToggle, pOnSelectAll, pOnClear, pOnReset, pOnClose }: TableTypeFilterMenuProps) => {
    const { t } = useTranslation();
    if (!pIsOpen) return null;

    const sSelectableTypes = pOptions.filter((aOption: TypeOption) => !aOption.disabled);
    const sAllChecked = sSelectableTypes.length > 0 && sSelectableTypes.every((aOption: TypeOption) => aOption.checked);
    const sAnyChecked = pOptions.some((aOption: TypeOption) => aOption.checked);

    return (
        <Popover isOpen={pIsOpen} position={pPosition} onClose={pOnClose} closeOnOutsideClick closeOnEscape closeOnScroll={false}>
            <div data-testid="db-explorer-type-menu" className="db-explorer-type-menu" onClick={(aEvent) => aEvent.stopPropagation()} onContextMenu={(aEvent) => aEvent.preventDefault()}>
                <div className="db-explorer-type-menu-head">
                    <span className="db-explorer-type-menu-title" title={pDbName}>
                        {t('database-ui.table-types.label')}
                    </span>
                    <span className="db-explorer-type-menu-head-actions">
                        <button type="button" className="db-explorer-inline-link" onClick={pOnSelectAll} disabled={sAllChecked || sSelectableTypes.length === 0}>
                            {t('database-ui.all.label')}
                        </button>
                        <button type="button" className="db-explorer-inline-link" onClick={pOnClear} disabled={!sAnyChecked}>
                            {t('database-ui.none.label')}
                        </button>
                    </span>
                </div>
                <div className="db-explorer-type-menu-list">
                    {pOptions.length === 0 && <div className="db-explorer-type-menu-empty">{t('database-ui.no-tables.label')}</div>}
                    {pOptions.map((aOption: TypeMenuOption) => {
                        // A checked type stays clickable even at count 0 — otherwise a filter
                        // that hides everything could not be undone from here.
                        const sLocked = aOption.disabled && !aOption.checked;
                        return (
                            <button
                                type="button"
                                key={`${pDbName}-type-${aOption.type}`}
                                data-testid={`type-${aOption.type}`}
                                className={`db-explorer-type-menu-row ${aOption.checked ? 'is-checked' : ''} ${aOption.disabled ? 'is-dim' : ''}`}
                                disabled={sLocked}
                                aria-pressed={aOption.checked}
                                onClick={() => pOnToggle(aOption.type)}
                            >
                                <span className={`db-explorer-type-check ${aOption.checked ? 'is-checked' : ''}`} aria-hidden="true">
                                    {aOption.checked && (
                                        <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                            <path d="M2.5 6.3 4.8 8.6 9.5 3.6" />
                                        </svg>
                                    )}
                                </span>
                                <span className="db-explorer-type-icon" aria-hidden="true">
                                    {aOption.icon ?? <TableTypeIcon pType={aOption.type} />}
                                </span>
                                <span className="db-explorer-type-name">{aOption.label ?? aOption.type}</span>
                                <span className="db-explorer-type-count">{formatCount(aOption.count)}</span>
                            </button>
                        );
                    })}
                </div>
                <div className="db-explorer-type-menu-foot">
                    <button
                        type="button"
                        className="db-explorer-inline-link"
                        onClick={pOnReset ?? pOnClear}
                        disabled={pOnReset ? sAllChecked || sSelectableTypes.length === 0 : !sAnyChecked}
                    >
                        {t('database-ui.reset.label')}
                    </button>
                    <span className="db-explorer-type-menu-hint">{t('database-ui.esc-close.label')}</span>
                </div>
            </div>
        </Popover>
    );
};
