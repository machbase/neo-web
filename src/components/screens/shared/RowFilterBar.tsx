import { useTranslation } from 'react-i18next';
import { LuPlus, LuX } from 'react-icons/lu';
import { Button, Dropdown, Input } from '@/design-system/components';
import { formatCount } from '../history/historyModel';
import { FILTER_OPS, conditionLabel, type FilterOp } from './rowFilter';
import type { RowFilter } from './useRowFilter';
import styles from './Shared.module.scss';

export interface RowFilterBarProps {
    filter: RowFilter;
    columns: readonly string[];
    /** Rows received, and how many of them match. */
    total: number;
    found: number;
}

/** Filters the received rows (#1610); it says so, since the server is not asked again. */
export const RowFilterBar = ({ filter, columns, total, found }: RowFilterBarProps) => {
    const { t } = useTranslation();
    const { draft, kept, conditions } = filter;
    if (!filter.open) return null;
    return (
        <div className={styles.filter} data-testid="row-filter">
            {draft ? (
                <>
                    <Dropdown.Root
                        className={styles.column}
                        options={columns.map((label, i) => ({ value: String(i), label }))}
                        value={String(draft.column)}
                        onChange={(aValue) => filter.write({ column: Number(aValue) })}
                    >
                        <Dropdown.Trigger data-testid="row-filter-column" />
                        <Dropdown.Menu>
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                    <Dropdown.Root
                        className={styles.op}
                        options={FILTER_OPS.map(({ value, label }) => ({ value, label: t(label) }))}
                        value={draft.op}
                        onChange={(aValue) => filter.write({ op: aValue as FilterOp })}
                    >
                        <Dropdown.Trigger data-testid="row-filter-op" />
                        <Dropdown.Menu>
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                    {draft.op === 'nul' ? null : (
                        <div className={styles.value}>
                            <Input
                                fullWidth
                                autoFocus
                                aria-label={t('series-editor.value.label')}
                                placeholder={t('series-editor.value.label')}
                                value={draft.value}
                                onChange={(aEvent) => filter.write({ value: aEvent.target.value })}
                                onKeyDown={(aEvent) => aEvent.key === 'Enter' && filter.keep()}
                                data-testid="row-filter-value"
                            />
                        </div>
                    )}
                    <Button
                        size="icon"
                        variant="ghost"
                        className={styles.add}
                        icon={<LuPlus size={16} />}
                        isToolTip
                        toolTipContent={t('workspace.shared.filter.add.tooltip')}
                        aria-label={t('workspace.shared.filter.add.tooltip')}
                        disabled={!filter.canKeep}
                        onClick={filter.keep}
                        data-testid="row-filter-add"
                    />
                </>
            ) : null}
            {kept.map((aCondition, i) => {
                const sLabel = conditionLabel(columns, aCondition, t);
                return (
                    <span key={`${sLabel}-${i}`} className={styles.chip}>
                        <span title={sLabel}>{sLabel}</span>
                        <button type="button" aria-label={t('workspace.shared.open-in.remove.aria-label', { name: sLabel })} onClick={() => filter.drop(i)}>
                            <LuX size={12} />
                        </button>
                    </span>
                );
            })}
            <span className={styles.quiet} role="status" data-testid="row-filter-count">
                {conditions.length
                    ? t('workspace.shared.filter.found.summary', { found: formatCount(found), total: formatCount(total) })
                    : t('workspace.shared.filter.scope.hint', { total: formatCount(total) })}
            </span>
            {conditions.length ? (
                <button type="button" className={styles.link} onClick={filter.clear} data-testid="row-filter-clear">
                    {t('series-editor.clear.label')}
                </button>
            ) : null}
        </div>
    );
};
