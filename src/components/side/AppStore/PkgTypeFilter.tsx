import { useTranslation } from 'react-i18next';
// issue #1587 — the App Store's package-type filter: a trigger inside the search band, at
// its right end like an input's own button (option A, 12/7 — beside the band, an 18px icon
// next to that 28px box read as stuck on), and its menu, shaped like the DB explorer's
// table-type filter (TableTypeFilterMenu):
// one row per type with how many packages it would show under the current search, All /
// None at the top, Reset at the bottom. Checking a row does not close the menu; Escape or
// a click outside does. What counts and what is dimmed is decided in pkgTypes.ts.

import './PkgTypeFilter.scss';
import { useState } from 'react';
import { VscFilter, VscFilterFilled } from 'react-icons/vsc';
import { Tooltip } from 'react-tooltip';
import { Popover } from '@/design-system/components';
import type { PkgTypeKey, PkgTypeOption } from './pkgTypes';
import { pkgTypeNames } from './pkgPlanText';

const MENU_WIDTH = 200;

const CHECK = (
    <svg viewBox="0 0 12 12" width="9" height="9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2.5 6.3 4.8 8.6 9.5 3.6" />
    </svg>
);

export interface PkgTypeFilterProps {
    pOptions: PkgTypeOption[];
    pSelected: PkgTypeKey[];
    onChange: (selected: PkgTypeKey[]) => void;
    onToggle: (type: PkgTypeKey) => void;
}

export const PkgTypeFilter = ({ pOptions, pSelected, onChange, onToggle }: PkgTypeFilterProps) => {
    const { t } = useTranslation();
    const [sMenu, setMenu] = useState<{ x: number; y: number } | null>(null);
    const active = pSelected.length > 0;
    const selectable = pOptions.filter((o) => !o.disabled);
    const allChecked = selectable.length > 0 && selectable.every((o) => o.checked);

    return (
        <>
            <button
                type="button"
                className={`pkg-type-filter-trigger${active ? ' is-active' : ''}`}
                data-testid="packages-type-filter"
                aria-label={active ? t('pkg-type.selected.aria-label', { amount: pSelected.length }) : t('pkg-type.filter.aria-label')}
                aria-haspopup="true"
                aria-expanded={!!sMenu}
                onClick={(e) => {
                    // the band folds/unfolds on the pointer and opens on a click of its own label: not this one
                    e.stopPropagation();
                    const r = e.currentTarget.getBoundingClientRect();
                    // Under the search band, its right edge on the band's right end, and never left of
                    // the panel: a 200px menu right-aligned to a trigger near the panel's left would
                    // cover the navigation bar beside the panel.
                    const barRight = e.currentTarget.parentElement?.getBoundingClientRect().right ?? r.right;
                    const panelLeft = e.currentTarget.closest('[data-testid="packages-side"]')?.getBoundingClientRect().left ?? 0;
                    setMenu({ x: Math.max(panelLeft, Math.max(r.right, barRight) - MENU_WIDTH), y: r.bottom + 4 });
                }}
            >
                {active ? <VscFilterFilled size={12} /> : <VscFilter size={12} />}
                {active && <span className="pkg-type-filter-trigger-count">{pSelected.length}</span>}
            </button>
            {/* the title bar's buttons' tooltip (design-system Button `isToolTip`), same settings */}
            {!sMenu && (
                <Tooltip className="tooltip-div" place="top-end" positionStrategy="absolute" anchorSelect=".pkg-type-filter-trigger" content={t('pkg-type.filter.tooltip')} delayShow={700} />
            )}
            {sMenu && (
                <Popover isOpen position={sMenu} onClose={() => setMenu(null)} closeOnOutsideClick closeOnEscape closeOnScroll={false}>
                    <div className="pkg-type-menu" data-testid="packages-type-menu" onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
                        <div className="pkg-type-menu-head">
                            <span className="pkg-type-menu-title">{t('pkg-type.filter.title')}</span>
                            <span className="pkg-type-menu-head-actions">
                                <button type="button" className="pkg-type-menu-link" onClick={() => onChange(selectable.map((o) => o.type))} disabled={allChecked || selectable.length === 0}>
                                    {t('pkg-type.all.label')}
                                </button>
                                <button type="button" className="pkg-type-menu-link" onClick={() => onChange([])} disabled={!active}>
                                    {t('pkg-type.none.label')}
                                </button>
                            </span>
                        </div>
                        <div className="pkg-type-menu-list">
                            {pOptions.map((o) => (
                                // a checked type stays clickable at 0 — otherwise a filter that hides everything could not be undone here
                                <button
                                    type="button"
                                    key={o.type}
                                    data-testid={`packages-type-${o.type}`}
                                    className={`pkg-type-menu-row${o.checked ? ' is-checked' : ''}${o.disabled ? ' is-dim' : ''}`}
                                    disabled={o.disabled && !o.checked}
                                    aria-pressed={o.checked}
                                    onClick={() => onToggle(o.type)}
                                >
                                    <span className={`pkg-type-menu-check${o.checked ? ' is-checked' : ''}`} aria-hidden="true">
                                        {o.checked && CHECK}
                                    </span>
                                    <span className="pkg-type-menu-name">{t(`pkg-type.${o.type}.label`)}</span>
                                    <span className="pkg-type-menu-count">{o.count}</span>
                                </button>
                            ))}
                        </div>
                        <div className="pkg-type-menu-foot">
                            <button type="button" className="pkg-type-menu-link" onClick={() => onChange([])} disabled={!active}>
                                {t('pkg-type.reset.label')}
                            </button>
                            <span className="pkg-type-menu-hint">{t('pkg-type.escape.hint')}</span>
                        </div>
                    </div>
                </Popover>
            )}
        </>
    );
};

/**
 * The line under the search band while the filter is on — the reason the list is
 * shorter, and the way back. Like the DB explorer's filter summary.
 */
export const PkgTypeFilterSummary = ({ pSelected, pShown, pTotal, onClear }: { pSelected: PkgTypeKey[]; pShown: number; pTotal: number; onClear: () => void }) => {
    const { t } = useTranslation();
    if (pSelected.length === 0) return null;
    return (
        <div className="pkg-type-filter-summary" data-testid="packages-type-summary">
            <VscFilterFilled size={11} className="pkg-type-filter-summary-icon" aria-hidden="true" />
            <span className="pkg-type-filter-summary-text">
                {pkgTypeNames(pSelected, t)} · {t('pkg-type.results.summary', { shown: pShown, total: pTotal })}
            </span>
            <button type="button" className="pkg-type-menu-link" onClick={onClear}>
                {t('pkg-type.clear.label')}
            </button>
        </div>
    );
};
