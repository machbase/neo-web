import type { TFunction } from 'i18next';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { LuChevronDown, LuChevronRight, LuCircleCheck, LuCircleX, LuSearch, LuTriangleAlert } from 'react-icons/lu';
import { TableVirtuoso, type TableComponents } from 'react-virtuoso';
import type { TagTable } from '@/api/repository/collectHealth';
import { Button, Dropdown, Input, Screen } from '@/design-system/components';
import { getUserName } from '@/utils';
import { Notice, RetryButton } from '../monitor/MetricsPage';
import { dayClock, reasonText, span, whole } from '../monitor/monitorFormat';
import { isAhead, LATE_AFTER, STOPPED_AFTER, type StateFilter, type TagHealth, type TagState } from './tagHealth';
import { TagHourPanel } from './TagHourPanel';
import { UNITS, type TagHealthState } from './useTagHealth';
import styles from '../monitor/Monitor.module.scss';

const FILTERS: readonly StateFilter[] = ['all', 'ok', 'late', 'stopped'];
const filterLabel = (aFilter: StateFilter, t: TFunction) => (aFilter === 'all' ? t('workspace.history.all.label') : t(`workspace.collect.${aFilter}.label`));
const STATES: Readonly<Record<TagState, typeof LuCircleX>> = {
    ok: LuCircleCheck,
    late: LuTriangleAlert,
    stopped: LuCircleX,
};

const lastText = (aTag: TagHealth, t: TFunction) =>
    isAhead(aTag)
        ? t('workspace.collect.ahead.message')
        : aTag.age < 1000
          ? t('workspace.collect.just-now.message')
          : t('workspace.collect.ago.message', { duration: span(aTag.age) });

/** An opened tag takes a second row, for its last hour. */
type Item = { tag: TagHealth; isHour?: boolean };
interface Context {
    openTag: string | null;
    onToggle: (aTag: string) => void;
}
const itemKey = (_: number, { tag, isHour }: Item) => `${isHour ? 'hour' : 'tag'}/${tag.tag}`;

const COMPONENTS: TableComponents<Item, Context> = {
    Table: ({ style, children }) => (
        <table className={`${styles.table} ${styles.fixed}`} style={style} data-testid="collect-tags">
            {children}
        </table>
    ),
    TableRow: ({ item, context, ...props }) =>
        item.isHour ? (
            <tr {...props} />
        ) : (
            <tr
                {...props}
                className={`${styles.tagRow} ${context?.openTag === item.tag.tag ? styles.tagRowOpen : ''}`}
                onClick={() => context?.onToggle(item.tag.tag)}
                data-testid="collect-tag"
            />
        ),
};

const HeaderRow = () => {
    const { t } = useTranslation();
    return (
        <tr>
            <th className={styles.stateColumn}>{t('workspace.loads.status.label')}</th>
            <th>{t('series-editor.tag.label')}</th>
            <th className={`${styles.number} ${styles.lastColumn}`}>
                {t('workspace.collect.last-reading.label')}
            </th>
            <th className={`${styles.number} ${styles.totalColumn}`}>
                {t('workspace.collect.total-rows.label')}
            </th>
            <th className={styles.toggleColumn} aria-label={t('workspace.activity.details.label')} />
        </tr>
    );
};

const tableName = ({ user, table }: TagTable) => (user === getUserName()?.toUpperCase() ? table : `${user}.${table}`);

/** Every tag of a table: whether its readings come as often as they should. */
export const TagHealthView = ({ health }: { health: TagHealthState }) => {
    const { t } = useTranslation();
    const { tables, table, stats, counts, tags, openTag, toggleTag, revision } = health;
    const sNow = stats.data ? stats.data.now + Date.now() - (stats.readAt ?? 0) : Date.now();
    const sItems = useMemo(() => tags.flatMap((tag): Item[] => (tag.tag === openTag ? [{ tag }, { tag, isHour: true }] : [{ tag }])), [tags, openTag]);
    const sContext = useMemo(() => ({ openTag, onToggle: toggleTag }), [openTag, toggleTag]);

    const cells = useCallback(
        (_: number, { tag, isHour }: Item) => {
            if (isHour)
                return (
                    <td colSpan={5} className={styles.hourCell}>
                        <TagHourPanel table={table!} tag={tag} now={sNow} revision={revision} />
                    </td>
                );
            const Icon = STATES[tag.state];
            const sIsOpen = tag.tag === openTag;
            return (
                <>
                    <td>
                        <span className={`${styles.status} ${styles[tag.state]}`}>
                            <Icon aria-hidden="true" />
                            {filterLabel(tag.state, t)}
                        </span>
                    </td>
                    <td className={styles.tagName} title={tag.tag}>
                        {tag.tag}
                    </td>
                    {tag.state === 'ok' ? (
                        <td className={styles.number} title={dayClock(tag.last, sNow, true)}>
                            {lastText(tag, t)}
                        </td>
                    ) : (
                        <td className={styles.number} title={`${dayClock(tag.last, sNow, true)} ${lastText(tag, t)}`}>
                            <span className={styles.quiet}>{dayClock(tag.last, sNow, true)}</span> <span className={`${styles.age} ${styles[tag.state]}`}>{lastText(tag, t)}</span>
                        </td>
                    )}
                    <td className={styles.number}>{whole(tag.rows)}</td>
                    <td className={styles.number}>
                        <button
                            type="button"
                            className={styles.toggle}
                            aria-expanded={sIsOpen}
                            aria-label={t('workspace.collect.last-hour.aria-label', { tag: tag.tag })}
                            onClick={(aEvent) => {
                                aEvent.stopPropagation();
                                toggleTag(tag.tag);
                            }}
                            data-testid="collect-tag-toggle"
                        >
                            {sIsOpen ? <LuChevronDown size={14} /> : <LuChevronRight size={14} />}
                        </button>
                    </td>
                </>
            );
        },
        [table, sNow, revision, openTag, toggleTag, t],
    );

    if (!tables.data)
        return tables.reason === undefined ? (
            <p className={styles.reading} role="status">
                {t('workspace.collect.tables-loading.message')}
            </p>
        ) : (
            <Screen.State variant="error" title={t('workspace.collect.tables-load.error')} actions={<RetryButton screen="collect" onRetry={health.refresh} />}>
                {reasonText(tables.reason)}
            </Screen.State>
        );
    if (!table)
        return (
            <Screen.State variant="empty" title={t('workspace.collect.no-tables.title')}>
                {t('workspace.collect.no-tables.body')}
            </Screen.State>
        );

    return (
        <>
            <div className={styles.filters}>
                <Dropdown.Root
                    className={styles.tables}
                    options={tables.data.map((aTable) => ({ value: String(aTable.id), label: tableName(aTable) }))}
                    value={String(table.id)}
                    onChange={(aValue) => health.pickTable(Number(aValue))}
                >
                    <Dropdown.Trigger data-testid="collect-table" />
                    <Dropdown.Menu>
                        <Dropdown.List />
                    </Dropdown.Menu>
                </Dropdown.Root>
                <label htmlFor="collect-interval">{t('workspace.collect.interval.label')}</label>
                <div className={styles.interval}>
                    <Input
                        id="collect-interval"
                        fullWidth
                        type="number"
                        min={0}
                        step="any"
                        variant={health.isIntervalValid ? 'default' : 'error'}
                        aria-invalid={!health.isIntervalValid}
                        title={health.isIntervalValid ? undefined : t('workspace.collect.interval.error')}
                        value={health.interval}
                        onChange={(aEvent) => health.setInterval(aEvent.target.value)}
                        onBlur={() => health.isIntervalValid || health.resetInterval()}
                        data-testid="collect-interval"
                    />
                </div>
                <Dropdown.Root className={styles.unit} options={UNITS.map((aUnit) => ({ value: aUnit.value, label: t(aUnit.label) }))} value={health.unit} onChange={health.setUnit}>
                    <Dropdown.Trigger data-testid="collect-interval-unit" />
                    <Dropdown.Menu>
                        <Dropdown.List />
                    </Dropdown.Menu>
                </Dropdown.Root>
                <div className={styles.segments} role="group" aria-label={t('workspace.loads.status.label')}>
                    {FILTERS.map((value) => (
                        <button
                            key={value}
                            type="button"
                            aria-pressed={health.state === value}
                            onClick={() => health.setState(value)}
                            data-testid={`collect-status-${value}`}
                        >
                            {filterLabel(value, t)}
                            <small>{whole(counts[value])}</small>
                        </button>
                    ))}
                </div>
                <div className={styles.search}>
                    <Input
                        fullWidth
                        type="search"
                        leftIcon={<LuSearch size={15} />}
                        aria-label={t('series-editor.search-tags.label')}
                        placeholder={t('series-editor.search-tags.label')}
                        value={health.search}
                        onChange={(aEvent) => health.setSearch(aEvent.target.value)}
                        data-testid="collect-search"
                    />
                </div>
            </div>
            {stats.data && stats.reason !== undefined ? <Notice screen="collect">{t('workspace.collect.tags-refresh.error', { reason: reasonText(stats.reason) })}</Notice> : null}
            {!stats.data ? (
                stats.reason === undefined ? (
                    <p className={styles.reading} role="status">
                        {t('workspace.collect.tags-loading.message')}
                    </p>
                ) : (
                    <Screen.State variant="error" title={t('workspace.collect.tags-load.error')} actions={<RetryButton screen="collect" onRetry={health.refresh} />}>
                        {reasonText(stats.reason)}
                    </Screen.State>
                )
            ) : !stats.data.tags.length ? (
                <Screen.State variant="empty" title={t('workspace.collect.no-tags.title')}>
                    {t('workspace.collect.no-tags.body', { table: tableName(table) })}
                </Screen.State>
            ) : !tags.length ? (
                <Screen.State
                    variant="empty"
                    title={t('workspace.collect.no-match.title')}
                    actions={
                        <Button
                            variant="secondary"
                            size="sm"
                            className={`${styles.button} ${styles.buttonQuiet}`}
                            onClick={health.clearFilters}
                            data-testid="collect-clear-filters"
                        >
                            {t('workspace.history.reset.label')}
                        </Button>
                    }
                >
                    {t('workspace.collect.no-match.body')}
                </Screen.State>
            ) : (
                <div className={styles.sheet}>
                    <TableVirtuoso
                        key={table.id}
                        className={styles.rows}
                        data={sItems}
                        context={sContext}
                        computeItemKey={itemKey}
                        components={COMPONENTS}
                        fixedHeaderContent={HeaderRow}
                        itemContent={cells}
                    />
                    <div className={styles.foot}>
                        <span>{t('workspace.collect.rule.hint', { late: LATE_AFTER, stopped: STOPPED_AFTER })}</span>
                        <span>{t('workspace.collect.every.hint')}</span>
                    </div>
                </div>
            )}
        </>
    );
};
