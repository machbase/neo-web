import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import type { CatalogAxis, CatalogRange } from '@/api/repository/catalog';
import { formatValue } from './catalogModel';
import { SeriesChart } from './SeriesChart';
import type { Read } from './useRead';
import type { SeriesAnswer } from './useSeries';
import styles from './Catalog.module.scss';

export interface ChartPartProps {
    title: string;
    /** How it was put together; the empty ones are left out. */
    words: readonly (string | undefined)[];
    axis: CatalogAxis['kind'];
    series: Read<SeriesAnswer>;
    /** What the chart stands on is still being read. */
    waiting: boolean;
    /** In place of the chart. */
    cover?: ReactNode;
    /** A part of the period is picked already. */
    isPart: boolean;
    onPick: (aRange: CatalogRange) => void;
}

/** The chart under its name, how it was put together and each line's last value. */
export const ChartPart = ({ title, words, axis, series, waiting, cover, isPart, onPick }: ChartPartProps) => {
    const { t } = useTranslation();
    const { data: sAnswer, error, reload, loading } = series;
    const sIsEmpty = sAnswer && !sAnswer.series.some(({ points }) => points.length);
    return (
        <>
            <header className={styles.chartHead}>
                <h3>{title}</h3>
                <p>
                    {words.filter(Boolean).join(', ')}
                    {isPart || !sAnswer || sIsEmpty ? '' : ` · ${t('workspace.catalog.chart.hint')}`}
                </p>
                <ul>
                    {(sAnswer?.series ?? [])
                        .filter(({ dashed }) => !dashed)
                        .map(({ name, color, points }, _, aAll) => (
                            <li key={name} title={name}>
                                {/* a single line that goes by the chart's own name needs no legend */}
                                {name === title && aAll.length === 1 ? null : (
                                    <>
                                        <i style={{ background: color }} />
                                        <span>{name}</span>
                                    </>
                                )}
                                <b>{formatValue(points.at(-1)?.value)}</b>
                            </li>
                        ))}
                </ul>
            </header>
            <div className={loading ? `${styles.plotBox} ${styles.stale}` : styles.plotBox}>
                {error ? (
                    <p className={styles.problem} role="alert">
                        {t('workspace.catalog.chart.error', { reason: error })}{' '}
                        <button type="button" className={styles.link} onClick={reload}>
                            {t('error-page.retry.label')}
                        </button>
                    </p>
                ) : cover ? (
                    cover
                ) : sAnswer && !sIsEmpty ? (
                    <SeriesChart series={sAnswer.series} range={sAnswer.range} axis={axis} onPick={onPick} />
                ) : (
                    <p className={styles.none} role="status">
                        {loading || waiting
                            ? t('workspace.catalog.values-loading.message')
                            : axis === 'time'
                              ? t('workspace.catalog.no-values.message')
                              : t('workspace.catalog.no-values-range.message')}
                    </p>
                )}
            </div>
        </>
    );
};
