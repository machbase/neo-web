import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { TAG_COLORS } from '../catalog/seriesOption';
import { formatCount } from '../history/historyModel';
import { columnStats, type StatsBar } from './columnStats';
import type { RowCondition } from './rowFilter';
import styles from './Shared.module.scss';

export interface ColumnStatsTableProps {
    columns: readonly string[];
    types: readonly unknown[];
    /** The types as the table was made with, where they are known: VARCHAR(20) for the answer's string. */
    typeNames?: readonly (string | undefined)[];
    rows: readonly (readonly unknown[])[];
    /** Leaves only a bar's rows in the grid. Without it the bars only show. */
    onPick?: (aCondition: RowCondition) => void;
    /** False inside a card, where the head scrolls away with the rows. */
    stickyHead?: boolean;
}

const value = (aValue: string | number | undefined) => {
    if (aValue === undefined) return <span className={styles.quiet}>–</span>;
    if (typeof aValue === 'string') return aValue;
    return Number.isInteger(aValue) ? formatCount(aValue) : Number(aValue.toPrecision(6)).toLocaleString('en-US', { maximumSignificantDigits: 6 });
};

/** What each column of the received rows holds (#1610). */
export const ColumnStatsTable = ({ columns, types, typeNames, rows, onPick, stickyHead = true }: ColumnStatsTableProps) => {
    const { t } = useTranslation();
    const labelOf = ({ label, range }: StatsBar) => (range ? t('workspace.shared.stats.range.label', { from: range[0], to: range[1] }) : label);
    const sStats = useMemo(
        () =>
            columnStats(
                columns.map((_, i) => types[i]),
                rows,
            ),
        [columns, types, rows],
    );
    return (
        <div className={stickyHead ? `${styles.stats} ${styles.sticky}` : styles.stats} data-testid="column-stats">
            <div className={stickyHead ? undefined : styles.well}>
                <table>
                    <thead>
                        <tr>
                            <th>{t('workspace.catalog.column.label')}</th>
                            <th className={styles.number}>{t('workspace.shared.stats.empty.label')}</th>
                            <th className={styles.number}>{t('workspace.shared.stats.distinct.label')}</th>
                            <th className={styles.number}>{t('workspace.shared.stats.minimum.label')}</th>
                            <th className={styles.number}>{t('workspace.shared.stats.average.label')}</th>
                            <th className={styles.number}>{t('workspace.shared.stats.maximum.label')}</th>
                            <th>{t('workspace.shared.stats.distribution.label')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {sStats.map((aStats, i) => {
                            const sMost = Math.max(...aStats.bars.map((aBar) => aBar.count), 1);
                            return (
                                <tr key={`${columns[i]}-${i}`}>
                                    <td>
                                        <span>{columns[i]}</span>
                                        <small>{typeNames?.[i] ?? String(types[i] ?? '')}</small>
                                    </td>
                                    <td className={styles.number}>
                                        {aStats.empty && onPick ? (
                                            <button
                                                type="button"
                                                className={styles.link}
                                                aria-label={t('workspace.shared.stats.empty-rows.aria-label', {
                                                    count: aStats.empty,
                                                    countText: formatCount(aStats.empty),
                                                    column: columns[i],
                                                })}
                                                onClick={() => onPick?.({ column: i, op: 'nul', value: '' })}
                                            >
                                                {formatCount(aStats.empty)}
                                            </button>
                                        ) : (
                                            formatCount(aStats.empty)
                                        )}
                                    </td>
                                    <td className={styles.number}>{formatCount(aStats.distinct)}</td>
                                    <td className={styles.number}>{value(aStats.min)}</td>
                                    <td className={styles.number}>{value(aStats.average)}</td>
                                    <td className={styles.number}>{value(aStats.max)}</td>
                                    <td>
                                        {aStats.allDiffer ? (
                                            <span className={styles.quiet}>{t('workspace.shared.stats.all-differ.label')}</span>
                                        ) : (
                                            <span className={styles.bars}>
                                                {aStats.bars.map((aBar, j) => {
                                                    const sText = { count: aBar.count, countText: formatCount(aBar.count), label: labelOf(aBar) };
                                                    return (
                                                        <button
                                                            key={j}
                                                            type="button"
                                                            disabled={!aBar.count || !onPick}
                                                            title={t('workspace.shared.stats.bar.tooltip', sText)}
                                                            aria-label={t('workspace.shared.stats.bar.aria-label', sText)}
                                                            onClick={() => onPick?.(aBar.condition)}
                                                        >
                                                            <i style={{ height: aBar.count ? `${Math.max(6, (aBar.count / sMost) * 100)}%` : 0, background: TAG_COLORS[0] }} />
                                                        </button>
                                                    );
                                                })}
                                                {aStats.more ? (
                                                    <small>{t('workspace.shared.stats.more.label', { countText: formatCount(aStats.more) })}</small>
                                                ) : null}
                                            </span>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            <p className={styles.quiet}>
                {t('workspace.shared.stats.received.hint', { count: rows.length, countText: formatCount(rows.length) })}
                {onPick ? ` ${t('workspace.shared.stats.press.hint')}` : ''}
            </p>
        </div>
    );
};
