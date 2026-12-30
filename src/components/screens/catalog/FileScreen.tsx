import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { LuBoxes, LuChartLine, LuFilter } from 'react-icons/lu';
import type { StageColumn } from '@/api/repository/stages';
import { formatRowCount } from '@/components/side/DBExplorer/utils';
import { Button, Dropdown, IconButton, Screen } from '@/design-system/components';
import { formatSize } from '../history/historyModel';
import { MonitorTabs } from '../monitor/MonitorTabs';
import { RowFilterBar } from '../shared/RowFilterBar';
import { useRowFilter, type RowFilter } from '../shared/useRowFilter';
import type { KnownFile } from '../stages/FileGate';
import { FileButtons, FileColumns, FileUnread } from '../stages/FileParts';
import { FileLoad } from '../stages/LoadRecord';
import { stageLabel, typeText } from '../stages/stageModel';
import { useFileActions } from '../stages/useFileActions';
import { isZeroFile } from '../stages/useFileRows';
import stageStyles from '../stages/Stages.module.scss';
import { formatClock, formatCount, formatDate, formatRange, formatStep } from './catalogModel';
import { ChartPart } from './ChartPart';
import { DataGrid } from './DataGrid';
import { LimitMenu } from './LimitMenu';
import { ReadFirst } from './ReadFirst';
import { useFileData, type FileData } from './useFileData';
import styles from './Catalog.module.scss';

type Tab = 'data' | 'cols';

/** A file of a stage in the Data explorer (#1610): the same frame as a table's, without what a file does not have. */
export const FileScreen = ({ file }: { file: KnownFile }) => {
    const { t } = useTranslation();
    const [sTab, setTab] = useState<Tab>('data');
    const [sHasChart, setHasChart] = useState(true);
    const state = useFileData(file, sHasChart && sTab === 'data');
    const filter = useRowFilter();
    const { showInStages } = useFileActions();
    const { head, columns, extent, time, value } = state;
    const sRows = extent.data?.rows;

    const meta = [
        stageLabel(file.stage),
        file.format,
        file.size !== undefined && formatSize(file.size),
    ].filter(Boolean);
    const rowsAs = (aFormat: (aCount: number) => string) =>
        sRows === undefined ? [] : [t('workspace.controls.table-rows.label', { count: sRows, countText: aFormat(sRows) })];

    const body = () => {
        if (!head.data || head.error)
            return head.error || isZeroFile(file) ? (
                <FileUnread file={file} rows={head} />
            ) : (
                <div className={stageStyles.box}>
                    <FileUnread file={file} rows={head} />
                </div>
            );
        if (sTab === 'cols')
            return (
                <FileColumns
                    columns={columns}
                    uses={{
                        ...(time && { [time.name]: t('workspace.catalog.time-column.label') }),
                        ...(value && { [value.name]: t('workspace.catalog.value-column.label') }),
                    }}
                />
            );
        return <FileDataTab file={file} state={state} filter={filter} chart={sHasChart} onChart={setHasChart} />;
    };

    return (
        <Screen.Root className={styles.screen} data-testid="screen-catalog">
            <div className={styles.pane}>
                <Screen.Header
                    title={file.path}
                    meta={
                        <span className={stageStyles.fileLine}>
                            <span className={stageStyles.facts} title={[...meta, ...rowsAs(formatCount)].join('\n')}>
                                {[...meta, ...rowsAs(formatRowCount)].join(' · ')}
                            </span>
                        </span>
                    }
                    actions={
                        <>
                            <FileButtons file={file} disabled={!head.data || !!head.error} sql={state.sql} />
                            <IconButton
                                variant="ghost"
                                size="icon"
                                className={styles.iconButton}
                                icon={<LuBoxes size={16} />}
                                aria-label={t('workspace.catalog.show-stages.label')}
                                title={t('workspace.catalog.show-stages.label')}
                                onClick={() => showInStages(file)}
                                data-testid="catalog-file-stage"
                            />
                        </>
                    }
                />
                <MonitorTabs
                    label={t('workspace.catalog.file-tabs.aria-label')}
                    tabs={[
                        { value: 'data', label: t('workspace.catalog.data-tab.label') },
                        { value: 'cols', label: t('workspace.catalog.columns-tab.label') },
                    ]}
                    value={sTab}
                    onPick={setTab}
                    testId="catalog-tab"
                />
                {body()}
            </div>
        </Screen.Root>
    );
};

const ColumnMenu = ({
    label,
    columns,
    value,
    onPick,
    testId,
}: {
    label: string;
    columns: readonly StageColumn[];
    value: string;
    onPick: (aName: string) => void;
    testId: string;
}) => (
    <div className={styles.pickColumn}>
        <span>{label}</span>
        <Dropdown.Root options={columns.map(({ name }) => ({ value: name, label: name }))} value={value} onChange={onPick}>
            <Dropdown.Trigger data-testid={testId} aria-label={label} />
            <Dropdown.Menu>
                <Dropdown.List />
            </Dropdown.Menu>
        </Dropdown.Root>
    </div>
);

interface FileDataTabProps {
    file: KnownFile;
    state: FileData;
    filter: RowFilter;
    chart: boolean;
    onChart: (aIsShown: boolean) => void;
}

const FileDataTab = ({ file, state, filter, chart, onChart }: FileDataTabProps) => {
    const { t } = useTranslation();
    const { rows, times, time, values, value, extent, range, zoom, setZoom, series, limit } = state;
    const sHasChart = !!time && !!value;
    const sFound = filter.apply(rows.data?.rows ?? []);
    const sTotal = rows.data?.rows.length ?? 0;
    const sStep = series.data?.step;
    const sShown = { count: sTotal, countText: formatCount(sTotal) };
    const sRows = sTotal ? t('workspace.catalog.first-rows.label', sShown) : t('workspace.controls.table-rows.label', sShown);
    const sNames = (rows.data?.columns ?? state.columns).map(({ name }) => name);
    const sChartLabel = chart ? t('workspace.catalog.hide-chart.label') : t('workspace.catalog.show-chart.label');
    return (
        <>
            <div className={styles.bar}>
                {sHasChart ? (
                    <>
                        <ColumnMenu
                            label={t('workspace.catalog.time-column.label')}
                            columns={times}
                            value={time.name}
                            onPick={state.setTime}
                            testId="catalog-file-time"
                        />
                        <ColumnMenu
                            label={t('workspace.catalog.value-column.label')}
                            columns={values}
                            value={value.name}
                            onPick={state.setValue}
                            testId="catalog-file-value"
                        />
                    </>
                ) : null}
                {zoom ? (
                    <span className={styles.part} data-testid="catalog-part">
                        {formatRange('time', zoom)}
                        <button type="button" className={styles.link} onClick={() => setZoom(undefined)} data-testid="catalog-part-reset">
                            {t('workspace.catalog.reset.label')}
                        </button>
                    </span>
                ) : range ? (
                    <span className={styles.soft}>
                        {t('workspace.catalog.whole-file.label')} · {formatRange('time', range)}
                    </span>
                ) : null}
                <div className={styles.tools}>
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
                            title={value.name}
                            words={[
                                sStep === undefined
                                    ? undefined
                                    : sStep
                                      ? t('workspace.catalog.step-band.hint', { step: formatStep('time', sStep) })
                                      : t('workspace.catalog.raw-values.hint'),
                            ]}
                            axis="time"
                            series={extent.error ? { ...series, error: extent.error, reload: extent.reload } : series}
                            waiting={extent.loading}
                            cover={
                                state.isFree ? undefined : (
                                    <ReadFirst
                                        words={
                                            file.size === undefined
                                                ? t('workspace.catalog.read-file.hint')
                                                : t('workspace.catalog.read-file-size.hint', { size: formatSize(file.size) })
                                        }
                                        label={t('workspace.catalog.draw-chart.label')}
                                        isMiddle
                                        onRead={state.allow}
                                    />
                                )
                            }
                            isPart={!!zoom}
                            onPick={setZoom}
                        />
                    </section>
                ) : null}
                <section className={styles.gridCard} aria-label={t('workspace.catalog.grid.aria-label')}>
                    <RowFilterBar filter={filter} columns={sNames} total={sTotal} found={sFound.length} />
                    {rows.error ? (
                        <p className={styles.problem} role="alert">
                            {t('workspace.catalog.rows.error', { reason: rows.error })}{' '}
                            <button type="button" className={styles.link} onClick={rows.reload}>
                                {t('error-page.retry.label')}
                            </button>
                        </p>
                    ) : rows.data && sTotal ? (
                        <DataGrid
                            columns={sNames}
                            types={rows.data.columns.map(({ type }) => type)}
                            rows={sFound}
                            schema={rows.data.columns.map((aColumn) => ({ name: aColumn.name, type: typeText(aColumn) }))}
                            empty={t('workspace.catalog.no-match.message')}
                            isCopyable
                        />
                    ) : (
                        <p className={styles.none} role="status">
                            {rows.loading
                                ? t('workspace.catalog.rows-loading.message')
                                : zoom
                                  ? t('workspace.catalog.no-rows-period.message')
                                  : t('workspace.catalog.no-rows-file.message')}
                        </p>
                    )}
                    <footer className={styles.foot}>
                        <span>
                            {zoom
                                ? t('workspace.catalog.rows-from.label', { rows: sRows, start: `${formatDate(zoom[0])} ${formatClock(zoom[0], true)}` })
                                : sRows}
                        </span>
                        <LimitMenu limit={limit} onLimit={state.setLimit} />
                        <span className={styles.space} />
                        <FileLoad
                            file={file}
                            screen="catalog"
                            label={(aContent) => (
                                <span className={styles.loadRecord}>
                                    {aContent}
                                    <span>·</span>
                                </span>
                            )}
                        />
                        <span title={t('workspace.catalog.file-unchanged.hint')}>{t('workspace.catalog.file-unchanged.hint')}</span>
                    </footer>
                </section>
            </div>
        </>
    );
};
