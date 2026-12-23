import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import { LuCircleCheck, LuCirclePause } from 'react-icons/lu';
import { readGrants, readRetention, readRollups, readStorage } from '@/api/repository/catalog';
import { formatRowCount } from '@/components/side/DBExplorer/utils';
import { Screen } from '@/design-system/components';
import { TaggedText } from '@/i18n/TaggedText';
import { formatAgo, formatBytes, formatCount, formatDate, formatDateTime, formatDuration, formatRange, formatValue } from './catalogModel';
import type { TableData } from './useTableData';
import { useRead, type Read } from './useRead';
import styles from './Catalog.module.scss';

const Metric = ({ label, value, unit, note }: { label: string; value: string; unit?: string; note?: string }) => (
    <div className={styles.metric}>
        <span>{label}</span>
        <strong title={unit ? `${value} ${unit}` : value}>
            {value}
            {unit ? <small>{unit}</small> : null}
        </strong>
        <span>{note}</span>
    </div>
);

/** A part of the page with its own read: it says what went wrong with it alone. */
const Part = <T,>({ title, note, read, children }: { title: string; note?: string; read: Read<T>; children: (aData: T) => ReactNode }) => {
    const { t } = useTranslation();
    return (
        <section className={styles.panel}>
            <h3>
                {title}
                {note ? <small>{note}</small> : null}
            </h3>
            {read.error ? (
                <p className={`${styles.problem} ${styles.under}`} role="alert">
                    {read.error}{' '}
                    <button type="button" className={styles.link} onClick={read.reload}>
                        {t('error-page.retry.label')}
                    </button>
                </p>
            ) : read.data ? (
                children(read.data)
            ) : (
                <p className={styles.under}>{t('workspace.catalog.loading.message')}</p>
            )}
        </section>
    );
};

/** The table as a whole: how much it holds and since when, its rollups, retention and permissions (#1610). */
export const OverviewTab = ({ data: { table, schema, extent, tagCount, version } }: { data: TableData }) => {
    const { t } = useTranslation();
    const sIsView = table.kind === 'VIEW';
    const sIsTag = table.kind === 'TAG';
    const sKey = String(version);
    const sStorage = useRead(sIsView ? null : sKey, () => readStorage(table));
    const sRollups = useRead(sIsTag ? sKey : null, () => readRollups(table));
    const sRetention = useRead(sIsTag ? sKey : null, () => readRetention(table));
    const sGrants = useRead(sKey, () => readGrants(table));

    const sRange = extent?.range;
    const sIsTime = schema?.axis?.kind === 'time';
    const sSeconds = sRange && sIsTime ? (sRange[1] - sRange[0]) / 1000 : 0;
    const sSize = sStorage.data === undefined ? undefined : formatBytes(sStorage.data);
    const sNow = Date.now();
    return (
        <div className={`${styles.scroll} ${styles.first}`}>
            {extent || sSize ? (
                <div className={styles.metrics} data-testid="catalog-metrics">
                    {extent ? (
                        <Metric
                            label={t('workspace.catalog.rows.label')}
                            value={formatRowCount(extent.rows)}
                            unit={t('workspace.catalog.rows-unit.label', { count: extent.rows })}
                            note={formatCount(extent.rows)}
                        />
                    ) : null}
                    {sRange && sIsTime ? (
                        <Metric label={t('workspace.catalog.first-value.label')} value={formatDate(sRange[0])} note={formatDateTime(sRange[0])} />
                    ) : null}
                    {sRange && !sIsTime ? (
                        <Metric label={t('workspace.catalog.range.label')} value={formatRange('distance', sRange)} note={schema!.axis!.column} />
                    ) : null}
                    {sRange && sSeconds >= 1 && sIsTag ? (
                        <Metric
                            label={t('workspace.catalog.rate.label')}
                            value={formatValue(extent!.rows / sSeconds)}
                            unit={t('workspace.catalog.rate-unit.label')}
                            note={
                                tagCount
                                    ? t('workspace.catalog.rate.hint', {
                                          count: tagCount,
                                          countText: formatCount(tagCount),
                                          rate: formatValue(extent!.rows / sSeconds / tagCount),
                                      })
                                    : ''
                            }
                        />
                    ) : null}
                    {sRange && sIsTime && !sIsTag ? (
                        <Metric label={t('workspace.catalog.last-value.label')} value={formatAgo(sRange[1], sNow)} note={formatDateTime(sRange[1])} />
                    ) : null}
                    {sSize ? (
                        <Metric
                            label={t('workspace.catalog.storage.label')}
                            value={sSize[0]}
                            unit={sSize[1]}
                            note={sIsTag ? t('workspace.catalog.storage-tag.hint') : t('workspace.catalog.storage.hint')}
                        />
                    ) : null}
                </div>
            ) : null}
            {sIsTag ? (
                <>
                    <Part title={t('workspace.catalog.rollup.title')} note={t('workspace.catalog.rollup.hint')} read={sRollups}>
                        {(aRollups) =>
                            aRollups.length ? (
                                <div className={styles.flow} data-testid="catalog-rollups">
                                    <Screen.Table
                                        columns={[
                                            { key: 'name', label: t('common.name.label'), render: ({ name }) => <span className={styles.mono}>{name}</span> },
                                            {
                                                key: 'interval',
                                                label: t('workspace.catalog.interval.label'),
                                                align: 'right',
                                                render: ({ interval }) => formatDuration(interval),
                                            },
                                            {
                                                key: 'source',
                                                label: t('workspace.catalog.source.label'),
                                                render: ({ source }) => <span className={`${styles.mono} ${styles.quiet}`}>{source}</span>,
                                            },
                                            {
                                                key: 'column',
                                                label: t('workspace.catalog.column.label'),
                                                render: ({ column }) => <span className={`${styles.mono} ${styles.quiet}`}>{column}</span>,
                                            },
                                            {
                                                key: 'state',
                                                label: t('workspace.catalog.status.label'),
                                                render: ({ enabled }) =>
                                                    enabled ? (
                                                        <span className={styles.good}>
                                                            <LuCircleCheck size={14} aria-hidden /> {t('workspace.catalog.running.label')}
                                                        </span>
                                                    ) : (
                                                        <span className={styles.stopped}>
                                                            <LuCirclePause size={14} aria-hidden /> {t('workspace.catalog.stopped.label')}
                                                        </span>
                                                    ),
                                            },
                                            {
                                                key: 'behind',
                                                label: t('workspace.catalog.waiting.label'),
                                                align: 'right',
                                                render: ({ behind }) => formatCount(behind),
                                            },
                                        ]}
                                        rows={aRollups}
                                        rowKey={({ name }) => name}
                                    />
                                </div>
                            ) : (
                                <p className={styles.under}>{t('workspace.catalog.no-rollup.message')}</p>
                            )
                        }
                    </Part>
                    <Part title={t('workspace.catalog.retention.title')} read={sRetention}>
                        {(aPolicies) =>
                            aPolicies.length ? (
                                <>
                                    {aPolicies.map(({ policy, keeps, checks, state, deletedAt }) => (
                                        <p key={policy} className={styles.under}>
                                            <TaggedText
                                                i18nKey="workspace.catalog.retention.body"
                                                values={{ policy, keeps: formatDuration(keeps * 1000), checks: formatDuration(checks * 1000) }}
                                                components={{ policy: <b /> }}
                                            />
                                            {/* waiting and running take turns while it works: only a stop is worth telling */}
                                            {state === 'STOPPED' ? (
                                                <span className={styles.warning}> {t('workspace.catalog.stopped.label')}</span>
                                            ) : state === 'FAILED' ? (
                                                <span className={styles.warning}> {t('workspace.history.failed.label')}</span>
                                            ) : null}
                                            {deletedAt ? ` ${t('workspace.catalog.retention-deleted.hint', { time: formatDateTime(deletedAt) })}` : ''}
                                        </p>
                                    ))}
                                </>
                            ) : (
                                <p className={styles.under}>{t('workspace.catalog.no-retention.message')}</p>
                            )
                        }
                    </Part>
                </>
            ) : null}
            <Part title={t('workspace.catalog.permissions.title')} read={sGrants}>
                {(aGrants) => (
                    <div className={styles.flow} data-testid="catalog-grants">
                        <Screen.Table
                            columns={[
                                { key: 'user', label: t('workspace.nav.account.label') },
                                { key: 'can', label: t('workspace.catalog.privileges.label') },
                            ]}
                            rows={[{ user: table.user, can: t('workspace.catalog.owner.label') }, ...aGrants]}
                            rowKey={({ user }) => user}
                        />
                    </div>
                )}
            </Part>
        </div>
    );
};
