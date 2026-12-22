import { useTranslation } from 'react-i18next';
import { LuChevronRight, LuSearch, LuTag } from 'react-icons/lu';
import { TableVirtuoso, type TableComponents } from 'react-virtuoso';
import { Button, Input, Screen } from '@/design-system/components';
import { formatAgo, formatClock, formatCount, formatDate, formatPlace } from './catalogModel';
import { LatestValue } from './LatestValue';
import type { CatalogTag } from '@/api/repository/catalog';
import type { TableData } from './useTableData';
import { useTagSearch } from './useTagSearch';
import styles from './Catalog.module.scss';

export interface TagsTabProps {
    data: TableData;
    value: string;
    loading: boolean;
    /** Shows this tag alone in the data tab. */
    onPick: (aTag: string) => void;
}

const ROWS: TableComponents<CatalogTag, TagsTabProps['onPick']> = {
    TableRow: ({ item, context, ...aProps }) => <tr {...aProps} onClick={() => context(item.name)} />,
};

/** Every tag of the table and what the server keeps about it (#1610). */
export const TagsTab = ({ data, value, loading, onPick }: TagsTabProps) => {
    const { t } = useTranslation();
    const { table, schema, allTags, tagCount } = data;
    const { text, setText, found, searching, error } = useTagSearch(data);
    const sAxis = schema?.axis?.kind;
    const sIsTime = sAxis !== 'distance';
    const sNow = Date.now();
    const sTotal = formatCount(tagCount);
    const sCount = text.trim()
        ? searching
            ? t('workspace.catalog.searching.message')
            : t('workspace.catalog.tags-found.label', { found: formatCount(found.length), total: sTotal })
        : tagCount > allTags.length
          ? t('workspace.catalog.tags-first.label', { shown: formatCount(allTags.length), total: sTotal })
          : t('workspace.catalog.tags-count.label', { count: tagCount, countText: sTotal });
    return (
        <>
            <div className={styles.bar}>
                <div className={styles.search}>
                    <Input
                        fullWidth
                        type="search"
                        leftIcon={<LuSearch size={15} />}
                        aria-label={t('workspace.catalog.search-tags.label')}
                        placeholder={t('workspace.catalog.search-tags.label')}
                        value={text}
                        onChange={(aEvent) => setText(aEvent.target.value)}
                        data-testid="catalog-tags-search"
                    />
                </div>
                <span className={styles.quiet} role="status" data-testid="catalog-tags-count">
                    {sCount}
                </span>
            </div>
            {found.length ? (
                <TableVirtuoso
                    className={styles.flat}
                    data={found as CatalogTag[]}
                    fixedItemHeight={36}
                    computeItemKey={(_, { name }) => name}
                    data-testid="catalog-tags-table"
                    context={onPick}
                    components={ROWS}
                    fixedHeaderContent={() => (
                        <tr>
                            <th>{t('workspace.catalog.tag.label')}</th>
                            <th className={styles.number}>{t('workspace.catalog.rows.label')}</th>
                            <th className={styles.number}>{sIsTime ? t('workspace.catalog.first.label') : t('workspace.catalog.from.label')}</th>
                            <th className={styles.number}>{sIsTime ? t('workspace.catalog.last.label') : t('workspace.catalog.to.label')}</th>
                            <th className={styles.number}>{sIsTime ? t('workspace.catalog.latest-value.label') : t('workspace.catalog.last-value.label')}</th>
                            <th aria-hidden />
                        </tr>
                    )}
                    itemContent={(_, { name, rows, range, unit }) => (
                        <>
                            <td>
                                <button type="button" className={styles.name} title={name} aria-label={t('workspace.catalog.show-tag.aria-label', { name })}>
                                    <LuTag size={15} aria-hidden />
                                    <span>{name}</span>
                                </button>
                            </td>
                            <td className={styles.number}>{rows === undefined ? '–' : formatCount(rows)}</td>
                            <td className={`${styles.number} ${styles.quiet}`} title={range && formatPlace(sAxis!, range[0])}>
                                {!range ? '–' : sIsTime ? `${formatDate(range[0])} ${formatClock(range[0])}` : formatPlace('distance', range[0])}
                            </td>
                            <td className={`${styles.number} ${styles.quiet}`} title={range && formatPlace(sAxis!, range[1])}>
                                {!range ? '–' : sIsTime ? formatAgo(range[1], sNow) : formatPlace('distance', range[1])}
                            </td>
                            <td className={`${styles.number} ${styles.mono}`}>
                                {value ? <LatestValue table={table} schema={schema!} tag={name} value={value} unit={unit} /> : '–'}
                            </td>
                            <td className={styles.chevron}>
                                <LuChevronRight size={15} aria-hidden />
                            </td>
                        </>
                    )}
                />
            ) : text.trim() && !searching ? (
                <Screen.State
                    variant="empty"
                    title={t('workspace.catalog.no-tags-match.message')}
                    actions={<Button onClick={() => setText('')}>{t('workspace.catalog.clear-search.label')}</Button>}
                >
                    {error ?? t('workspace.catalog.try-search.hint')}
                </Screen.State>
            ) : loading || searching ? null : (
                <Screen.State variant="empty" title={t('workspace.catalog.no-tags.title')}>
                    {t('workspace.catalog.no-tags.body')}
                </Screen.State>
            )}
        </>
    );
};
