import { useTranslation } from 'react-i18next';
import { Screen } from '@/design-system/components';
import type { CatalogAxis, CatalogRange } from '@/api/repository/catalog';
import { ColumnStatsTable } from '../shared/ColumnStatsTable';
import type { RowCondition } from '../shared/rowFilter';
import { formatCount, formatDuration, formatPlace, formatStep, formatValue, GAP_FACTOR, joinRanges, valueRange } from './catalogModel';
import type { useRows } from './useRows';
import { PeriodBar } from './PeriodBar';
import { ReadFirst } from './ReadFirst';
import { TAG_COLORS } from './seriesOption';
import { TagName } from './TagName';
import { TagPicker } from './TagPicker';
import { BARS, useTagSummaries, type TagSummary } from './useTagSummaries';
import type { TableState } from './useTableData';
import styles from './Catalog.module.scss';

const MOST_GAPS = 100;

/** The picked tags' numbers over the period: statistics, how the values are spread, and where values are missing (#1610). */
export const TagStatsTab = ({ state, onShow }: { state: TableState; onShow: (aRange: CatalogRange) => void }) => {
    const { t } = useTranslation();
    const { data, settings, shown } = state;
    const { schema, tags, unit } = data;
    const sAxis = schema?.axis?.kind ?? 'time';
    const { data: sSummaries, loading, error, reload, cost } = useTagSummaries(data, settings.value, shown);
    const length = (aLength: number | undefined) => (aLength === undefined ? '–' : sAxis === 'time' ? formatDuration(aLength) : formatValue(aLength));
    const sGaps = (sSummaries ?? []).flatMap(({ tag, spacing: { gaps } }) => gaps.map((aGap) => ({ tag, ...aGap }))).sort((a, b) => b.from - a.from);
    const sCoarse = sSummaries?.find(({ spacing: { coarse } }) => coarse)?.spacing.coarse;
    // a tag with less than two values has no usual interval, and nothing is told of its gaps
    const sHasNone = !sGaps.length && !!sSummaries?.every(({ spacing: { typical } }) => typical !== undefined);
    const sNote = [
        sHasNone ? t('workspace.catalog.no-gaps.message') : '',
        sCoarse ? t('workspace.catalog.coarse.hint', { step: formatStep(sAxis, sCoarse) }) : '',
    ]
        .filter(Boolean)
        .join(' ');
    /** The gap and as much on each side of it, as far as the table has rows. */
    const around = (aFrom: number, aTo: number): CatalogRange => {
        const [sOldest, sNewest] = joinRanges([data.extent?.range, [aFrom, aTo]])!;
        return [Math.max(aFrom - (aTo - aFrom), sOldest), Math.min(aTo + (aTo - aFrom), sNewest)];
    };
    const colorOf = (aTag: string) => TAG_COLORS[tags.indexOf(aTag)];

    return (
        <>
            <div className={styles.bar}>
                <TagPicker data={data} value={settings.value} onChange={state.setTags} />
                {schema?.axis ? <PeriodBar axis={sAxis} {...state} /> : null}
            </div>
            <div className={loading && sSummaries ? `${styles.scroll} ${styles.stale}` : styles.scroll}>
                {!cost.free ? (
                    <ReadFirst rows={cost.rows} axis={sAxis} label={t('workspace.catalog.calculate.label')} onRead={cost.allow} />
                ) : error ? (
                    <p className={styles.problem} role="alert">
                        {t('workspace.catalog.statistics.error', { reason: error })}{' '}
                        <button type="button" className={styles.link} onClick={reload}>
                            {t('error-page.retry.label')}
                        </button>
                    </p>
                ) : !sSummaries ? (
                    <p className={styles.none} role="status">
                        {loading || state.loading
                            ? t('workspace.catalog.calculating.message')
                            : data.extent?.rows === 0
                              ? t('workspace.catalog.no-rows-table.message')
                              : state.values.length
                                ? t('workspace.catalog.pick-tag.message')
                                : t('workspace.catalog.no-numbers.message')}
                    </p>
                ) : (
                    <>
                        <section className={styles.panel}>
                            <h3>
                                {t('workspace.catalog.statistics.title')}
                                <small>{[settings.value, unit].filter(Boolean).join(', ')}</small>
                            </h3>
                            <div className={styles.flow} data-testid="catalog-tag-stats">
                                <Screen.Table<TagSummary>
                                    columns={[
                                        {
                                            key: 'tag',
                                            label: t('workspace.catalog.tag.label'),
                                            render: ({ tag }) => <TagName name={tag} color={colorOf(tag)} />,
                                        },
                                        {
                                            key: 'count',
                                            label: t('workspace.catalog.samples.label'),
                                            align: 'right',
                                            render: ({ stats }) => formatCount(stats.count),
                                        },
                                        {
                                            key: 'average',
                                            label: t('workspace.catalog.average.label'),
                                            align: 'right',
                                            render: ({ stats }) => formatValue(stats.average),
                                        },
                                        {
                                            key: 'min',
                                            label: t('workspace.catalog.minimum.label'),
                                            align: 'right',
                                            render: ({ stats }) => formatValue(stats.min),
                                        },
                                        {
                                            key: 'max',
                                            label: t('workspace.catalog.maximum.label'),
                                            align: 'right',
                                            render: ({ stats }) => formatValue(stats.max),
                                        },
                                        {
                                            key: 'deviation',
                                            label: t('workspace.catalog.deviation.label'),
                                            align: 'right',
                                            render: ({ stats }) => formatValue(stats.deviation),
                                        },
                                        {
                                            key: 'typical',
                                            label: t('workspace.catalog.usual-interval.label'),
                                            align: 'right',
                                            render: ({ spacing }) => length(spacing.typical),
                                        },
                                        {
                                            key: 'longest',
                                            label: t('workspace.catalog.longest-interval.label'),
                                            align: 'right',
                                            render: ({ spacing }) => length(spacing.longest),
                                        },
                                        {
                                            key: 'gaps',
                                            label: t('workspace.catalog.gaps.label'),
                                            align: 'right',
                                            render: ({ spacing: { gaps, typical } }) =>
                                                gaps.length ? (
                                                    <span className={styles.warning}>{formatCount(gaps.length)}</span>
                                                ) : typical === undefined ? (
                                                    '–'
                                                ) : (
                                                    '0'
                                                ),
                                        },
                                    ]}
                                    rows={sSummaries}
                                    rowKey={({ tag }) => tag}
                                />
                            </div>
                        </section>
                        {sSummaries.some(({ bars }) => bars.length) ? (
                            <>
                                <h3 className={styles.heading}>{t('workspace.catalog.distribution.title')}</h3>
                                <div className={styles.histograms} style={{ '--n': sSummaries.length } as React.CSSProperties}>
                                    {sSummaries.map((aSummary) => (
                                        <Histogram key={aSummary.tag} summary={aSummary} axis={sAxis} color={colorOf(aSummary.tag)} />
                                    ))}
                                </div>
                            </>
                        ) : null}
                        {sGaps.length ? (
                            <section className={styles.panel}>
                                <h3>
                                    {t('workspace.catalog.gaps.label')}
                                    <small>{t('workspace.catalog.gaps.hint', { times: GAP_FACTOR })}</small>
                                </h3>
                                <div className={styles.flow} data-testid="catalog-gaps">
                                    <Screen.Table
                                        columns={[
                                            {
                                                key: 'tag',
                                                label: t('workspace.catalog.tag.label'),
                                                render: ({ tag }) => <TagName name={tag} color={colorOf(tag)} />,
                                            },
                                            {
                                                key: 'from',
                                                label: t('workspace.catalog.start.label'),
                                                align: 'right',
                                                render: ({ from }) => formatPlace(sAxis, from),
                                            },
                                            { key: 'to', label: t('workspace.catalog.end.label'), align: 'right', render: ({ to }) => formatPlace(sAxis, to) },
                                            {
                                                key: 'length',
                                                label: t('workspace.catalog.length.label'),
                                                align: 'right',
                                                render: ({ from, to }) => length(to - from),
                                            },
                                            {
                                                key: 'show',
                                                label: '',
                                                align: 'right',
                                                render: ({ from, to }) => (
                                                    <button
                                                        type="button"
                                                        className={styles.link}
                                                        onClick={() => onShow(around(from, to))}
                                                    >
                                                        {t('workspace.catalog.show-on-chart.label')}
                                                    </button>
                                                ),
                                            },
                                        ]}
                                        rows={sGaps.slice(0, MOST_GAPS)}
                                        rowKey={({ tag, from }) => `${tag} ${from}`}
                                    />
                                </div>
                                {sGaps.length > MOST_GAPS ? (
                                    <p className={styles.under}>
                                        {t('workspace.catalog.gaps-cut.hint', { shown: MOST_GAPS, total: formatCount(sGaps.length) })}
                                    </p>
                                ) : null}
                            </section>
                        ) : null}
                        {sNote ? <p className={styles.under}>{sNote}</p> : null}
                    </>
                )}
            </div>
        </>
    );
};

const Histogram = ({ summary: { tag, stats, bars }, axis, color }: { summary: TagSummary; axis: CatalogAxis['kind']; color: string }) => {
    const { t } = useTranslation();
    const sMost = Math.max(...bars, 1);
    const { min = 0, max = 0, count } = stats;
    const valueAt = (aBar: number) => min + ((max - min) * aBar) / BARS;
    return (
        <section className={`${styles.panel} ${styles.histogram}`} data-testid="catalog-histogram">
            <h3>
                <TagName name={tag} color={color} />
            </h3>
            {bars.length ? (
                <>
                    <div className={styles.bars}>
                        {bars.map((aCount, i) => (
                            <i
                                key={i}
                                title={`${valueRange(valueAt(i), valueAt(i + 1))} · ${((aCount / count) * 100).toFixed(1)}%`}
                                style={{ '--height': `${(aCount / sMost) * 100}%`, '--color': color } as React.CSSProperties}
                            />
                        ))}
                    </div>
                    <div className={styles.scale}>
                        <span>{formatValue(valueAt(0))}</span>
                        <span>{formatValue(valueAt(BARS / 2))}</span>
                        <span>{formatValue(valueAt(BARS))}</span>
                    </div>
                </>
            ) : (
                <p className={styles.none}>
                    {count
                        ? t('workspace.catalog.one-value.message', { value: formatValue(min) })
                        : axis === 'time'
                          ? t('workspace.catalog.no-values.message')
                          : t('workspace.catalog.no-values-range.message')}
                </p>
            )}
        </section>
    );
};

export interface ColumnStatsTabProps {
    state: TableState;
    rows: ReturnType<typeof useRows>;
    onPick: (aCondition: RowCondition) => void;
}

/** For a table without tags: what each column of the received rows holds. */
export const ColumnStatsTab = ({ state, rows: { data, loading, error, reload }, onPick }: ColumnStatsTabProps) => {
    const { t } = useTranslation();
    const sTypeNames = data?.columns.map((aName) => state.data.schema?.columns.find(({ name }) => name === aName)?.type);
    return (
        <div className={`${styles.scroll} ${styles.first}`}>
            {error ? (
                <p className={styles.problem} role="alert">
                    {t('workspace.catalog.rows.error', { reason: error })}{' '}
                    <button type="button" className={styles.link} onClick={reload}>
                        {t('error-page.retry.label')}
                    </button>
                </p>
            ) : data?.rows.length ? (
                <section className={styles.panel}>
                    <ColumnStatsTable
                        columns={data.columns}
                        types={data.types}
                        typeNames={sTypeNames}
                        rows={data.rows}
                        onPick={onPick}
                        stickyHead={false}
                    />
                </section>
            ) : (
                <p className={styles.none} role="status">
                    {loading || state.loading ? t('workspace.catalog.rows-loading.message') : t('workspace.catalog.no-rows-table.message')}
                </p>
            )}
        </div>
    );
};
