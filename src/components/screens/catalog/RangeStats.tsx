import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { LuSave } from 'react-icons/lu';
import { Button, Screen } from '@/design-system/components';
import { readStats, type CatalogRange, type CatalogStats } from '@/api/repository/catalog';
import { isCurUserEqualAdmin } from '@/utils';
import { formatChange } from './analysisWorksheet';
import { formatCount, formatRange, formatRangeLength, formatValue } from './catalogModel';
import { SaveAnalysisModal } from './SaveAnalysisModal';
import { TAG_COLORS } from './seriesOption';
import { TagName } from './TagName';
import { seriesQuery, useCost } from './useSeries';
import type { TableData } from './useTableData';
import { useRead } from './useRead';
import { ReadFirst } from './ReadFirst';
import styles from './Catalog.module.scss';

export interface TagStats extends CatalogStats {
    tag: string;
    /** The average against the range of the same length just before; absent when that one is empty. */
    change?: number;
}

/** What the part picked on the chart holds (#1610), and the button that keeps it as a worksheet. */
export const RangeStats = ({ data, value, range }: { data: TableData; value: string; range: CatalogRange }) => {
    const { t } = useTranslation();
    const { table, schema, tags, version, unit } = data;
    const [sIsSaving, setIsSaving] = useState(false);
    const sAxis = schema!.axis!.kind;
    const sWidth = range[1] - range[0];
    const sKey = JSON.stringify([tags, value, range, version]);
    const cost = useCost(data, [range[0] - sWidth, range[1]], sKey);
    const {
        data: stats,
        loading,
        error,
        reload,
    } = useRead<TagStats[]>(cost.free ? sKey : null, () =>
        Promise.all(
            tags.map(async (tag) => {
                const [sNow, sBefore] = await Promise.all([
                    readStats(seriesQuery(table, schema!, tag, value, range)),
                    readStats(seriesQuery(table, schema!, tag, value, [range[0] - sWidth, range[0]])),
                ]);
                return { ...sNow, tag, change: sNow.average === undefined || sBefore.average === undefined ? undefined : sNow.average - sBefore.average };
            }),
        ),
    );
    const sLength = sAxis === 'time' ? formatRangeLength(range) : t('workspace.format.wide.label', { value: formatValue(sWidth) });
    const sWords = `${formatRange(sAxis, range)}, ${sLength}${unit ? ` · ${unit}` : ''}`;
    return (
        <section className={styles.rangeStats} data-testid="catalog-range-stats">
            <header>
                <h3>{t('workspace.catalog.selected-range.title')}</h3>
                <span className={styles.quiet} title={sWords}>
                    {sWords}
                </span>
                {isCurUserEqualAdmin() ? (
                    <Button
                        variant="secondary"
                        size="sm"
                        className={`${styles.button} ${styles.low}`}
                        icon={<LuSave size={15} />}
                        disabled={!stats || loading}
                        onClick={() => setIsSaving(true)}
                        data-testid="catalog-save-analysis"
                    >
                        {t('workspace.catalog.save-analysis.label')}
                    </Button>
                ) : null}
            </header>
            {!cost.free ? (
                <ReadFirst rows={cost.rows} axis={sAxis} label={t('workspace.catalog.calculate.label')} onRead={cost.allow} />
            ) : error ? (
                <p className={styles.problem} role="alert">
                    {error}{' '}
                    <button type="button" className={styles.link} onClick={reload}>
                        {t('error-page.retry.label')}
                    </button>
                </p>
            ) : (
                <div className={loading ? `${styles.flow} ${styles.stale}` : styles.flow}>
                    <Screen.Table
                        columns={[
                            {
                                key: 'tag',
                                label: t('workspace.catalog.tag.label'),
                                render: ({ tag }) => <TagName name={tag} color={TAG_COLORS[tags.indexOf(tag)]} />,
                            },
                            {
                                key: 'count',
                                label: t('workspace.catalog.samples.label'),
                                align: 'right',
                                render: ({ count }) => (stats ? formatCount(count) : ''),
                            },
                            {
                                key: 'average',
                                label: t('workspace.catalog.average.label'),
                                align: 'right',
                                render: ({ average }) => (stats ? formatValue(average) : ''),
                            },
                            { key: 'min', label: t('workspace.catalog.minimum.label'), align: 'right', render: ({ min }) => (stats ? formatValue(min) : '') },
                            { key: 'max', label: t('workspace.catalog.maximum.label'), align: 'right', render: ({ max }) => (stats ? formatValue(max) : '') },
                            {
                                key: 'deviation',
                                label: t('workspace.catalog.deviation.label'),
                                align: 'right',
                                render: ({ deviation }) => (stats ? formatValue(deviation) : ''),
                            },
                            {
                                key: 'change',
                                label: t('workspace.catalog.change.label'),
                                align: 'right',
                                render: ({ change }) => (stats ? formatChange(change) : ''),
                            },
                        ]}
                        rows={stats ?? tags.map((tag): TagStats => ({ tag, count: 0 }))}
                        rowKey={({ tag }) => tag}
                    />
                </div>
            )}
            {sIsSaving && stats ? <SaveAnalysisModal data={data} value={value} range={range} stats={stats} onClose={() => setIsSaving(false)} /> : null}
        </section>
    );
};
