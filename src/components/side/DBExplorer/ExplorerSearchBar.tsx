import { useTranslation } from 'react-i18next';
import { LuFilter, LuSearch, LuX } from 'react-icons/lu';
import { formatCount } from './explorerFilter';

export interface ExplorerSearchBarProps {
    pQuery: string;
    pOnQueryChange: (aQuery: string) => void;
    /** Tables matching the search, and the tree's full size — the `12/58` beside the input. */
    pMatched: number;
    pTotal: number;
    /** Summary line, rendered only while at least one database carries a type filter. */
    pFilteredDbCount: number;
    pFilteredShown: number;
    pFilteredTotal: number;
    pOnClearFilters: () => void;
}

/**
 * The panel's search field, plus a summary row that appears only once a filter is on. Both sit over
 * the tree so it keeps its own scroll.
 */
export const ExplorerSearchBar = ({
    pQuery,
    pOnQueryChange,
    pMatched,
    pTotal,
    pFilteredDbCount,
    pFilteredShown,
    pFilteredTotal,
    pOnClearFilters,
}: ExplorerSearchBarProps) => {
    const { t } = useTranslation();
    const sHasQuery = pQuery.trim().length > 0;
    const sHasFilter = pFilteredDbCount > 0;

    const handleKeyDown = (aEvent: React.KeyboardEvent<HTMLInputElement>) => {
        // Escape clears rather than blurs: the tree is the thing to get back, and the input
        // keeps focus so the next query can be typed straight away.
        if (aEvent.key === 'Escape') {
            aEvent.stopPropagation();
            if (sHasQuery) pOnQueryChange('');
        }
    };

    return (
        <div className="db-explorer-search-wrap">
            <div className={`db-explorer-search ${sHasQuery ? 'is-active' : ''}`}>
                <span className="db-explorer-search-icon">
                    <LuSearch size={16} />
                </span>
                <input
                    className="db-explorer-search-input"
                    type="text"
                    value={pQuery}
                    spellCheck={false}
                    autoComplete="off"
                    data-testid="db-explorer-search" placeholder={t('db-explorer.search.placeholder')}
                    aria-label={t('db-explorer.search.label')}
                    onChange={(aEvent) => pOnQueryChange(aEvent.target.value)}
                    onKeyDown={handleKeyDown}
                />
                {sHasQuery && (
                    <>
                        <span className="db-explorer-search-count">
                            {formatCount(pMatched)}/{formatCount(pTotal)}
                        </span>
                        <button type="button" className="db-explorer-search-clear" data-testid="db-explorer-search-clear" aria-label={t('db-explorer.clear-search.label')} onClick={() => pOnQueryChange('')}>
                            <LuX size={16} />
                        </button>
                    </>
                )}
            </div>
            {sHasFilter && (
                <div className="db-explorer-filter-summary">
                    <span className="db-explorer-filter-summary-icon">
                        <LuFilter size={12} />
                    </span>
                    <span className="db-explorer-filter-summary-text">
                        {t('db-explorer.filters.label', { count: pFilteredDbCount, shown: formatCount(pFilteredShown), total: formatCount(pFilteredTotal) })}
                    </span>
                    <button type="button" data-testid="db-explorer-clear-filters" className="db-explorer-inline-link" onClick={pOnClearFilters}>
                        {t('db-explorer.clear-filters.label')}
                    </button>
                </div>
            )}
        </div>
    );
};
