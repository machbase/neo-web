import { useTranslation } from 'react-i18next';
// -----------------------------------------------------------------------------
// THE CATALOG SEARCH BAND
// -----------------------------------------------------------------------------
// A one-line band that is a LABEL until it is wanted and an input after that. It
// replaced a permanently open text box, which cost the same vertical space
// whether or not anyone was searching — in a panel this narrow, that box was the
// difference between seeing two package cards and seeing three.
//
// A NON-EMPTY QUERY PINS IT OPEN. Collapsing back to "Search" while a filter is
// still applied would hide the reason the list is short, and the user would be
// looking at a catalog that is quietly lying about how many packages exist.

import './CatalogSearchBand.scss';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LuSearch, LuX } from 'react-icons/lu';

export interface CatalogSearchBandProps {
    pValue: string;
    onChange: (value: string) => void;
    /** Enter in the field — the panel uses it to force an immediate re-search. */
    onEnter?: () => void;
    /**
     * issue #1587 — a control at the band's right end, inside its border (the package-type
     * filter). The SAME node in both states: the band folds and unfolds under the pointer,
     * and a control that remounted with it would lose what it holds — its open menu closed
     * the moment the pointer left the band for it.
     */
    pTrailing?: ReactNode;
    /** `shown/all`, said while there is a query. */
    pCount?: string;
}

export const CatalogSearchBand = ({ pValue, onChange, onEnter, pTrailing, pCount }: CatalogSearchBandProps) => {
    const { t } = useTranslation();
    const [sOpened, setOpened] = useState<boolean>(false);
    const [sFocused, setFocused] = useState<boolean>(false);
    const inputRef = useRef<HTMLInputElement | null>(null);
    // Set by the click/keyboard path only, and consumed by the effect below.
    const wantFocusRef = useRef<boolean>(false);

    const isExpanded = sOpened || pValue !== '';

    // HOVER EXPANDS, IT DOES NOT FOCUS — and that is a deliberate departure from
    // "hover/click expands + autofocuses".
    //
    // This panel sits beside the editor. Focusing on hover means a mouse crossing
    // the sidebar on its way somewhere else silently captures the next keystroke,
    // and the character the user meant for their SQL lands in the package filter.
    // Pointing at the band is not a request to type in it; clicking it is.
    useEffect(() => {
        if (isExpanded && wantFocusRef.current) {
            wantFocusRef.current = false;
            inputRef.current?.focus();
        }
    }, [isExpanded]);

    const expandAndFocus = () => {
        wantFocusRef.current = true;
        setOpened(true);
        // Already expanded (hovered, or pinned by a query): the effect will not
        // re-run, so focus here instead.
        inputRef.current?.focus();
    };

    const collapseIfIdle = () => {
        // The guard is the whole contract: only an EMPTY, unfocused band folds up.
        if (!sFocused && pValue === '') setOpened(false);
    };

    // One element in both states, and the trailing control is always its last child — only
    // the label/field in front of it changes (see `pTrailing`).
    return (
        <div
            className={`catalog-search-band${isExpanded ? ' catalog-search-band--open' : ''}${pTrailing ? ' catalog-search-band--trailing' : ''}`}
            onMouseEnter={isExpanded ? undefined : () => setOpened(true)}
            onMouseLeave={isExpanded ? collapseIfIdle : undefined}
        >
            {isExpanded ? (
                <>
                    <LuSearch size={16} className="catalog-search-band-icon" aria-hidden="true" />
                    <input
                data-testid="packages-search" ref={inputRef}
                type="text"
                className="catalog-search-band-input"
                placeholder={t('appstore.search-packages.label')}
                aria-label={t('appstore.search-packages.label')}
                value={pValue}
                onChange={(e) => onChange(e.target.value)}
                onFocus={() => setFocused(true)}
                onBlur={() => {
                    setFocused(false);
                    if (pValue === '') setOpened(false);
                }}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') onEnter?.();
                    if (e.key === 'Escape') {
                        // Escape clears AND folds up in one press. Clearing alone
                        // would leave an empty open field that only collapses once
                        // the pointer happens to leave it.
                        onChange('');
                        setOpened(false);
                        e.currentTarget.blur();
                    }
                }}
            />
                </>
            ) : (
                <button type="button" className="catalog-search-band-trigger" onClick={expandAndFocus} data-testid="packages-search-toggle" aria-label={t('appstore.search-packages.label')}>
                    <LuSearch size={16} aria-hidden="true" />
                    <span className="catalog-search-band-hint">{t('appstore.search-packages.label')}</span>
                </button>
            )}
            {pValue !== '' && (
                <span className="catalog-search-band-tail">
                    {pCount && <span className="catalog-search-band-count">{pCount}</span>}
                    <button
                        type="button"
                        className="catalog-search-band-clear"
                        data-testid="packages-search-clear"
                        aria-label={t('workspace.controls.clear-search-text.label')}
                        onClick={() => {
                            onChange('');
                            // the field stays, for the next search
                            expandAndFocus();
                        }}
                    >
                        <LuX size={16} />
                    </button>
                </span>
            )}
            {pTrailing}
        </div>
    );
};
