import { useTranslation } from 'react-i18next';
import { LuChartLine, LuFilter } from 'react-icons/lu';
import { Button, IconButton } from '@/design-system/components';
import { RowFilterBar } from '../shared/RowFilterBar';
import type { RowFilter } from '../shared/useRowFilter';
import { AggregateMenu } from './AggregateMenu';
import { DAY_BEFORE, formatCount, formatRange, formatStep, localZone } from './catalogModel';
import { ChartPart } from './ChartPart';
import { DataGrid } from './DataGrid';
import { LimitMenu } from './LimitMenu';
import { PeriodBar } from './PeriodBar';
import { RangeStats } from './RangeStats';
import { ReadFirst } from './ReadFirst';
import { TagPicker } from './TagPicker';
import type { useRows } from './useRows';
import { useSeries } from './useSeries';
import type { TableState } from './useTableData';
import styles from './Catalog.module.scss';

export interface DataTabProps {
    state: TableState;
    filter: RowFilter;
    rows: ReturnType<typeof useRows>;
    limit: number;
    onLimit: (aLimit: number) => void;
    chart: boolean;
    onChart: (aIsShown: boolean) => void;
}

/** A table's rows and, for a tag table, the picked tags' chart over them (#1610). */
export const DataTab = ({ state, filter, rows, limit, onLimit, chart, onChart }: DataTabProps) => {
    const { t } = useTranslation();
    const { data, settings, values, period, range, zoom, shown, setTags, setSettings } = state;
    const { schema } = data;
    const sAxis = schema?.axis;
    const sHasChart = !!schema?.tag && values.length > 0 && data.extent?.rows !== 0;
    const sSeries = useSeries(data, shown, settings, sHasChart && chart, !!zoom || Array.isArray(period));
    const { data: sAnswer } = sSeries;
    const sFound = filter.apply((rows.data?.rows ?? []) as unknown[][]);
    const sTotal = rows.data?.rows.length ?? 0;
    const sShown = { count: sTotal, countText: formatCount(sTotal) };
    const sRows = !sTotal
        ? t('workspace.controls.table-rows.label', sShown)
        : !sAxis
          ? t('workspace.catalog.first-rows.label', sShown)
          : sAxis.kind === 'time'
            ? t('workspace.catalog.latest-rows.label', sShown)
            : t('workspace.catalog.last-rows.label', sShown);
    const sChartLabel = chart ? t('workspace.catalog.hide-chart.label') : t('workspace.catalog.show-chart.label');

    const aggregateWords = () => {
        if (!sAnswer || sAnswer.step < 0) return undefined;
        if (!sAnswer.step) return t('workspace.catalog.raw-values.hint');
        const step = formatStep(sAxis!.kind, sAnswer.step);
        const words = {
            band: t('workspace.catalog.step-band.hint', { step }),
            avg: t('workspace.catalog.step-average.hint', { step }),
            min: t('workspace.catalog.step-minimum.hint', { step }),
            max: t('workspace.catalog.step-maximum.hint', { step }),
        }[settings.aggregate];
        return sAnswer.fromRollup ? t('workspace.catalog.from-rollup.hint', { words }) : words;
    };
    const compareWords = () => {
        if (!settings.compare || !sAnswer) return undefined;
        const sIsDay = settings.compare === DAY_BEFORE;
        if (sAnswer.series.some(({ dashed, points }) => dashed && points.length))
            return sIsDay ? t('workspace.catalog.dashed-day.hint') : t('workspace.catalog.dashed-week.hint');
        return sIsDay ? t('workspace.catalog.empty-day.hint') : t('workspace.catalog.empty-week.hint');
    };

    return (
        <>
            <div className={styles.bar}>
                {schema?.tag ? <TagPicker data={data} value={settings.value} onChange={setTags} /> : null}
                {sAxis ? <PeriodBar axis={sAxis.kind} {...state} /> : null}
                <div className={styles.tools}>
                    {sHasChart && chart ? (
                        <AggregateMenu settings={settings} values={values} range={shown} isTime={sAxis?.kind === 'time'} onChange={setSettings} />
                    ) : null}
                    <IconButton
                        variant="ghost"
                        size="icon"
                        className={filter.open ? `${styles.smallIcon} ${styles.on}` : styles.smallIcon}
                        icon={<LuFilter size={16} />}
                        aria-label={t('workspace.catalog.filter.label')}
                        title={t('workspace.catalog.filter.label')}
                        aria-pressed={filter.open}
                        onClick={filter.toggle}
                        data-testid="catalog-filter"
                    />
                    {sHasChart ? (
                        <Button
                            variant="secondary"
                            size="sm"
                            className={`${styles.button} ${styles.collapses}`}
                            icon={<LuChartLine size={15} />}
                            aria-label={sChartLabel}
                            title={sChartLabel}
                            onClick={() => onChart(!chart)}
                            data-testid="catalog-chart-toggle"
                        >
                            <span>{sChartLabel}</span>
                        </Button>
                    ) : null}
                </div>
            </div>
            <div className={styles.scroll}>
                {sHasChart && chart ? (
                    <section className={styles.chartCard} aria-label={t('workspace.catalog.chart.aria-label')}>
                        <ChartPart
                            title={settings.value}
                            words={[data.unit, aggregateWords(), compareWords()]}
                            axis={sAxis!.kind}
                            series={sSeries}
                            waiting={state.loading}
                            cover={
                                sAnswer?.step === -1 ? (
                                    <ReadFirst rows={sSeries.cost.rows} axis={sAxis?.kind} label={t('workspace.catalog.draw-chart.label')} isMiddle onRead={sSeries.cost.allow} />
                                ) : undefined
                            }
                            isPart={!!zoom}
                            onPick={state.setZoom}
                        />
                        {zoom ? <RangeStats data={data} value={settings.value} range={zoom} /> : null}
                    </section>
                ) : null}
                <section className={styles.gridCard} aria-label={t('workspace.catalog.grid.aria-label')}>
                    <RowFilterBar filter={filter} columns={rows.data?.columns ?? []} total={sTotal} found={sFound.length} />
                    {rows.error ? (
                        <p className={styles.problem} role="alert">
                            {t('workspace.catalog.rows.error', { reason: rows.error })}{' '}
                            <button type="button" className={styles.link} onClick={rows.reload}>
                                {t('error-page.retry.label')}
                            </button>
                        </p>
                    ) : rows.data && sTotal ? (
                        <DataGrid
                            columns={rows.data.columns}
                            types={rows.data.types}
                            rows={sFound}
                            schema={schema?.columns ?? []}
                            empty={t('workspace.catalog.no-match.message')}
                            isCopyable
                        />
                    ) : (
                        <p className={styles.none} role="status">
                            {rows.loading || state.loading
                                ? t('workspace.catalog.rows-loading.message')
                                : range && data.extent?.rows
                                  ? sAxis?.kind === 'distance'
                                      ? t('workspace.catalog.no-rows-range.message')
                                      : t('workspace.catalog.no-rows-period.message')
                                  : t('workspace.catalog.no-rows-table.message')}
                        </p>
                    )}
                    <footer className={styles.foot}>
                        <span>{zoom && sAxis ? t('workspace.catalog.rows-of.label', { rows: sRows, range: formatRange(sAxis.kind, zoom) }) : sRows}</span>
                        <LimitMenu limit={limit} onLimit={onLimit} />
                        <span className={styles.space} />
                        {rows.data ? (
                            <span>
                                {Math.max(1, Math.round(rows.data.ms))} ms{schema?.columns.some(({ type }) => type === 'DATETIME') ? ` · ${localZone()}` : ''}
                            </span>
                        ) : null}
                    </footer>
                </section>
            </div>
        </>
    );
};
