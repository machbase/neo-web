import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPlus, LuRefreshCw } from 'react-icons/lu';
import type { CatalogRange } from '@/api/repository/catalog';
import { columnNames, type StudioSource } from '@/api/repository/studio';
import { CodeView } from '@/components/monaco/CodeView';
import { Button, Dropdown, Screen } from '@/design-system/components';
import { DataGrid } from '../catalog/DataGrid';
import { formatClock, formatCount, formatDate, formatDateTime, formatDuration, formatRange, type Period } from '../catalog/catalogModel';
import { PeriodBar } from '../catalog/PeriodBar';
import { ReadFirst } from '../catalog/ReadFirst';
import { MenuRows } from './MenuRows';
import { StudioCharts, type StudioEmptyOverlay } from './StudioCharts';
import { StudioDetail } from './StudioDetail';
import {
    alikeText,
    differenceTextAt,
    MAX_SOURCES,
    sourceLabel,
    stepChoices,
    stepName,
    stepWords,
    studioStep,
    type Missing,
    type StudioDiff,
    type StudioPairDiff,
    type StudioSetup,
} from './studioModel';
import { mapViewDiff, resolveViewDiffUnits, type StudioData, type StudioView } from './useStudioData';
import catalog from '../catalog/Catalog.module.scss';
import styles from './Studio.module.scss';

const LISTED = 1000;
const MINUTE = 60_000;
const MISSING: readonly { value: Missing; label: string }[] = [
    { value: 'all', label: 'workspace.studio.missing-all.label' },
    { value: 'drop', label: 'workspace.studio.missing-drop.label' },
    { value: 'keep', label: 'workspace.studio.missing-keep.label' },
];
const LAYOUTS = [
    { value: 'auto', label: 'workspace.catalog.auto.label' },
    { value: 'single', label: 'workspace.studio.layout-single.label' },
    { value: 'split', label: 'workspace.studio.layout-split.label' },
] as const;

const Charts = memo(StudioCharts);

/** The intervals as rows, the newest first. */
interface RowsProps {
    view: StudioView;
    allSources: readonly StudioSource[];
    selectedAt?: number;
    empty?: StudioEmptyOverlay;
    onSelect: (aAt: number) => void;
}
const Rows = memo(({ view, allSources, selectedAt, empty, onSelect }: RowsProps) => {
    const { t } = useTranslation();
    const { sources, rows, difference, diff, ms, step } = view;
    const { columns, types, cells, titles, shown, diffSummary } = useMemo(() => {
        const sLabels = sources.map(({ source }) => sourceLabel(source, allSources));
        const sActiveDiff = (difference || empty) && !view.diffBlocked && diff ? diff : undefined;
        const sMetric = sActiveDiff ? t(sActiveDiff.metric === 'max' ? 'workspace.catalog.maximum.label' : 'workspace.catalog.average.label') : '';
        const sDiffPairs: { header: string; pair: StudioPairDiff }[] = sActiveDiff
            ? sActiveDiff.targets.map((left) => ({
                  header: `${sLabels[left]} − ${sLabels[sActiveDiff.base]}`,
                  pair: { left, right: sActiveDiff.base, metric: sActiveDiff.metric },
              }))
            : [];
        const diffSummary = sActiveDiff
            ? t('workspace.studio.diff-baseline-preview.label', { name: sLabels[sActiveDiff.base], metric: sMetric })
            : undefined;
        const sDiffHeaders = sDiffPairs.map(({ header }) => header);
        const sNames = new Set(['TIME', ...sLabels, ...sDiffHeaders]).size === 1 + sLabels.length + sDiffHeaders.length ? sLabels : columnNames(sLabels);
        const shown = rows.slice(-LISTED).reverse();
        const sAverages = sources.map((_, i) => alikeText(shown.map(({ values }) => values[i] && { value: values[i]!.average, raw: values[i]!.rawAverage })));
        const sDeltas = sDiffPairs.map(({ pair }) =>
            alikeText(
                shown.map((aRow) => {
                    const raw = differenceTextAt(aRow, pair);
                    return raw === undefined ? undefined : { value: Number(raw), raw };
                }),
            ),
        );
        const sColumns = [...sAverages, ...sDeltas];
        return {
            shown,
            diffSummary,
            columns: ['TIME', ...sNames, ...sDiffHeaders],
            types: ['datetime', ...sNames.map(() => 'double'), ...sDiffHeaders.map(() => 'double')],
            cells: shown.map(({ at }, i) => [
                formatDateTime(at) + (step % 1000 ? `.${String(new Date(at).getMilliseconds()).padStart(3, '0')}` : ''),
                ...sColumns.map((aColumn) => aColumn[i]?.text ?? null),
            ]),
            titles: shown.map((_, i) => [undefined, ...sColumns.map((aColumn) => aColumn[i]?.exact)]),
        };
    }, [sources, allSources, rows, difference, diff, step, t]);
    return (
        <div className={`${catalog.gridCard} ${styles.rows}`} data-testid="studio-rows">
            <div className={styles.rowsBody}>
                <DataGrid
                    columns={columns}
                    types={types}
                    rows={cells}
                    titles={titles}
                    schema={columns.map((name, i) => ({ name, type: types[i].toUpperCase() }))}
                    selectedIndex={shown.findIndex(({ at }) => at === selectedAt)}
                    onRowClick={(aIndex) => onSelect(shown[aIndex].at)}
                />
                {empty ? (
                    <div className={styles.tableEmptyOverlay} data-testid="studio-empty-overlay">
                        <div className={styles.emptyCard} role="status">
                            <strong>{empty.title}</strong>
                            {empty.body ? <p>{empty.body}</p> : null}
                            {empty.action ? <div className={styles.emptyActions}>{empty.action}</div> : null}
                        </div>
                    </div>
                ) : null}
            </div>
            <footer className={catalog.foot}>
                <span>
                    {rows.length > LISTED
                        ? t('workspace.studio.latest-rows.label', { shown: formatCount(LISTED), all: formatCount(rows.length) })
                        : t('workspace.controls.table-rows.label', { count: rows.length, countText: formatCount(rows.length) })}
                </span>
                <span>{stepWords(step)}</span>
                {diffSummary ? <span data-testid="studio-rows-diff">{diffSummary}</span> : null}
                <span className={catalog.space} />
                <span>{ms ? formatDuration(ms) : ''}</span>
            </footer>
        </div>
    );
});
Rows.displayName = 'Rows';

export interface StudioResultProps {
    setup: StudioSetup;
    zoom?: CatalogRange;
    data: StudioData;
    tab: 'chart' | 'table' | 'sql';
    tabs: ReactNode;
    onChange: (aPart: Partial<StudioSetup>) => void;
    onZoom: (aZoom?: CatalogRange) => void;
    onAdd: () => void;
    onOpenSql?: (aSql: string) => void;
}

/** What the sources hold at the same times (#1610), as charts, rows and the statement behind them. */
export const StudioResult = ({ setup, zoom, data, tab, tabs, onChange, onZoom, onAdd, onOpenSql }: StudioResultProps) => {
    const { t } = useTranslation();
    const { shared, view, filled, isReading, cost } = data;
    const sView = view.data;
    const [sSelectedAt, setSelectedAt] = useState<number>();
    const sRow = sSelectedAt === undefined ? undefined : sView?.rows.find(({ at }) => at === sSelectedAt);
    const [sFrom, sTo] = sView?.range ?? [];
    useEffect(() => setSelectedAt(undefined), [sFrom, sTo, sView?.step]);
    useEffect(() => {
        if (!sRow) setSelectedAt(undefined);
    }, [sRow]);
    const selectNearest = useCallback(
        (aAt: number) => {
            if (!sView?.rows.length) return;
            const sNearest = sView.rows.reduce((aBest, aRow) => (Math.abs(aRow.at - aAt) < Math.abs(aBest.at - aAt) ? aRow : aBest));
            setSelectedAt(sNearest.at);
        },
        [sView],
    );
    const changeDiff = useCallback((diff: StudioDiff | undefined) => onChange({ diff }), [onChange]);
    const sCancelled = data.cancelled && !view.loading;
    const sMissing =
        setup.sources.length > 1 ? (
            <div className={catalog.pickColumn}>
                <span>{t('workspace.library.part.missing.label')}</span>
                <Dropdown.Root
                    options={MISSING.map(({ value, label }) => ({ value, label: t(label) }))}
                    value={setup.missing}
                    onChange={(aValue) => onChange({ missing: aValue as Missing })}
                >
                    <Dropdown.Trigger data-testid="studio-missing" />
                    <Dropdown.Menu className={styles.pickMenu}>
                        <MenuRows />
                    </Dropdown.Menu>
                </Dropdown.Root>
            </div>
        ) : null;

    if (!filled.length && !isReading && !view.loading && !sCancelled)
        return (
            <Screen.State
                variant="empty"
                title={t('workspace.studio.nothing.title')}
                actions={
                    <Button icon={<LuRefreshCw size={15} />} onClick={() => data.refresh()} data-testid="studio-refresh">
                        {t('new-board.try-again.label')}
                    </Button>
                }
            >
                {data.described.some(({ error }) => error !== undefined) ? t('workspace.studio.nothing-read.body') : t('workspace.studio.nothing-in.body')}
            </Screen.State>
        );

    const { range } = shared;
    const sPart: CatalogRange | undefined = zoom ?? (Array.isArray(setup.period) ? (setup.period as CatalogRange) : undefined);
    const sUnionSpan: CatalogRange | undefined = filled.length
        ? [Math.min(...filled.map(({ info }) => info.range![0])), Math.max(...filled.map(({ info }) => info.range![1]))]
        : undefined;
    const sAxisRange: CatalogRange | undefined = range ?? sPart ?? shared.whole ?? sUnionSpan;
    const sLast = filled[shared.endsBy];
    const sEnd = range?.[1] ?? 0;
    const sEndText = `${new Date(sEnd).toDateString() === new Date().toDateString() ? '' : `${formatDate(sEnd)} `}${formatClock(sEnd, true).replace(/:00$/, '')}`;
    const sNote =
        !range || sPart || isReading
            ? ''
            : shared.isCut
              ? filled.length > 1 && setup.missing !== 'all'
                  ? t('workspace.studio.cut-common.hint', { duration: formatDuration(range[1] - range[0]) })
                  : t('workspace.studio.cut-all.hint', { duration: formatDuration(range[1] - range[0]) })
              : sEnd < Date.now() - MINUTE && sLast
                ? t('workspace.studio.ends-by.hint', { time: sEndText, name: sourceLabel(sLast.source, setup.sources) })
                : '';
    const sChoices = sAxisRange ? stepChoices(sAxisRange) : [];
    const sIntervals = [
        { value: '0', label: sView ? t('workspace.studio.interval-auto.label', { average: stepWords(sView.auto) }) : t('tag-range.auto.label') },
        ...sChoices.map((aStep) => ({ value: String(aStep), label: stepWords(aStep) })),
    ];
    const sInterval = sChoices.includes(setup.interval) ? String(setup.interval) : '0';

    const showDataAction = (
        <Button
            size="sm"
            onClick={() => {
                onZoom(undefined);
                if (Array.isArray(setup.period)) onChange({ period: '1h' });
            }}
            data-testid="studio-show-common"
        >
            {t(setup.missing === 'all' ? 'workspace.studio.show-data.label' : 'workspace.studio.show-common.label')}
        </Button>
    );

    const makeEmptyView = (aRange: CatalogRange): StudioView => {
        const sStep = sChoices.includes(setup.interval) ? setup.interval : studioStep(aRange, 0);
        const sMapped = mapViewDiff(setup.diff, filled);
        const { diff: sDiff, diffBlocked, diffSkipped } = resolveViewDiffUnits(sMapped, filled);
        return {
            sources: filled,
            range: aRange,
            auto: sStep,
            step: sStep,
            choices: sChoices,
            rows: [],
            ms: 0,
            diff: sDiff,
            diffBlocked,
            diffSkipped: diffSkipped.length ? diffSkipped : undefined,
            sql: '',
        };
    };

    const renderFrame = (aView: StudioView, aEmpty?: StudioEmptyOverlay, aIsStale = false) => (
        <div className={`${styles.result} ${aIsStale ? catalog.stale : ''}`} aria-busy={aIsStale}>
            {tab === 'chart' ? (
                <Charts
                    view={aView}
                    allSources={setup.sources}
                    layout={setup.layout}
                    requestedDiff={setup.diff}
                    isAlone={setup.sources.length === 1}
                    empty={aEmpty}
                    onPick={onZoom}
                    onChangeDiff={changeDiff}
                    onSelectAt={selectNearest}
                />
            ) : (
                <Rows view={aView} allSources={setup.sources} selectedAt={sSelectedAt} empty={aEmpty} onSelect={setSelectedAt} />
            )}
            {sRow && !aEmpty ? (
                <StudioDetail row={sRow} view={aView} allSources={setup.sources} onClose={() => setSelectedAt(undefined)} onOpenSql={onOpenSql} />
            ) : null}
        </div>
    );

    const body = () => {
        if (!isReading && !shared.whole && !view.loading && !sCancelled) {
            const sEmpty: StudioEmptyOverlay = {
                title: t('workspace.studio.apart.title'),
                body: t(setup.sources.length < MAX_SOURCES ? 'workspace.studio.apart-change.body' : 'workspace.studio.apart-remove.body'),
                action: (
                    <>
                        <Button size="sm" onClick={() => onChange({ missing: 'all' })} data-testid="studio-switch-all">
                            {t('workspace.studio.missing-all.label')}
                        </Button>
                        {setup.sources.length < MAX_SOURCES ? (
                            <Button size="sm" variant="secondary" icon={<LuPlus size={15} />} onClick={onAdd}>
                                {t('workspace.studio.add-source.label')}
                            </Button>
                        ) : null}
                    </>
                ),
            };
            if (tab === 'sql')
                return (
                    <Screen.State variant="empty" title={sEmpty.title} actions={sEmpty.action}>
                        {sEmpty.body}
                    </Screen.State>
                );
            return renderFrame(makeEmptyView(sAxisRange!), sEmpty);
        }
        if (!isReading && !shared.range && !view.loading && !sCancelled) {
            const sEmpty: StudioEmptyOverlay = {
                title: t(setup.missing !== 'drop' ? 'workspace.studio.no-values-period.title' : 'workspace.studio.apart-period.title'),
                body: t(
                    setup.missing === 'keep' || filled.length === 1
                        ? 'workspace.studio.values-from.body'
                        : setup.missing === 'all'
                          ? 'workspace.studio.span.body'
                          : 'workspace.studio.all-values-from.body',
                    {
                        name: sourceLabel(filled[0].source, setup.sources),
                        from: formatDateTime(shared.whole![0]),
                        to: formatDateTime(shared.whole![1]),
                    },
                ),
                action: showDataAction,
            };
            if (tab === 'sql')
                return (
                    <Screen.State variant="empty" title={sEmpty.title} actions={sEmpty.action}>
                        {sEmpty.body}
                    </Screen.State>
                );
            return renderFrame(makeEmptyView(sAxisRange!), sEmpty);
        }
        if (!sView && (sCancelled || view.loading)) return null;
        if (cost !== undefined && !isReading) return <ReadFirst rows={cost} label={t('workspace.studio.read-compare.label')} isMiddle onRead={data.allow} />;
        if (view.error && !view.loading && !isReading && !sCancelled)
            return (
                <Screen.State
                    variant="error"
                    title={t('workspace.studio.compare.error')}
                    actions={
                        <Button icon={<LuRefreshCw size={15} />} onClick={() => data.refresh()}>
                            {t('new-board.try-again.label')}
                        </Button>
                    }
                >
                    {view.error}
                </Screen.State>
            );
        if (!sView)
            return (
                <p className={catalog.none} role="status">
                    {t('workspace.studio.reading-sources.message')}
                </p>
            );
        const sIsStale = isReading || view.loading;
        if (tab === 'sql') {
            const sFineMetric = sView.diff ? sView.diff.metric : 'avg';
            return (
                <div className={`${styles.sql} ${sIsStale ? catalog.stale : ''}`} data-testid="studio-sql">
                    <div className={styles.code}>
                        <CodeView language="sql" text={sView.sql} />
                    </div>
                    {sView.fineSql ? (
                        <>
                            <h3>{t('workspace.studio.fine-sql.title', { average: stepWords(sView.difference!.step, sFineMetric) })}</h3>
                            <div className={styles.code}>
                                <CodeView language="sql" text={sView.fineSql} />
                            </div>
                        </>
                    ) : null}
                </div>
            );
        }
        if (!sView.rows.length) {
            const sEmpty: StudioEmptyOverlay = {
                title: t(setup.missing === 'all' ? 'workspace.studio.no-values-period.title' : 'workspace.studio.no-shared.title'),
                body: setup.missing !== 'all' ? t('workspace.studio.no-shared.body', { interval: stepName(sView.step).replace(/^1 /, '') }) : undefined,
                action:
                    setup.interval || sPart ? (
                        <>
                            {setup.interval ? (
                                <Button size="sm" onClick={() => onChange({ interval: 0 })}>
                                    {t('workspace.studio.auto-interval.label')}
                                </Button>
                            ) : null}
                            {sPart ? showDataAction : null}
                        </>
                    ) : undefined,
            };
            return renderFrame(sView, sEmpty, sIsStale);
        }
        return renderFrame(sView, undefined, sIsStale);
    };

    return (
        <>
            {tabs}
            {tab === 'sql' ? null : (
                <div className={catalog.bar}>
                    <PeriodBar
                        axis="time"
                        period={setup.period}
                        range={sAxisRange}
                        zoom={zoom}
                        setPeriod={(aPeriod: Period) => {
                            onChange({ period: aPeriod === 'all' ? '1h' : aPeriod });
                            // a tag may have come further since
                            if (!Array.isArray(aPeriod)) data.refresh(true);
                        }}
                        setZoom={(aZoom) => typeof aZoom !== 'function' && onZoom(aZoom)}
                    />
                    {sNote ? (
                        <span className={styles.note} title={range && formatRange('time', range)} data-testid="studio-period-note">
                            {sNote}
                        </span>
                    ) : null}
                    <span className={catalog.space} />
                    {tab === 'chart' && filled.length > 1 ? (
                        <div className={`${catalog.segments} ${styles.segments}`} role="group" aria-label={t('workspace.studio.layout.aria-label')}>
                            {LAYOUTS.map(({ value, label }) => (
                                <button
                                    key={value}
                                    type="button"
                                    aria-pressed={(setup.layout ?? 'auto') === value}
                                    onClick={() => onChange({ layout: value })}
                                    data-testid={`studio-layout-${value}`}
                                >
                                    {t(label)}
                                </button>
                            ))}
                        </div>
                    ) : null}
                    <div className={catalog.pickColumn}>
                        <span>{t('analysis-modal.interval.label')}</span>
                        <Dropdown.Root options={sIntervals} value={sInterval} onChange={(aValue) => onChange({ interval: Number(aValue) })}>
                            <Dropdown.Trigger data-testid="studio-interval" />
                            <Dropdown.Menu className={styles.pickMenu}>
                                <MenuRows />
                            </Dropdown.Menu>
                        </Dropdown.Root>
                    </div>
                    {sMissing}
                </div>
            )}
            {view.loading ? (
                <div className={styles.runPlace}>
                    <div className={styles.runStatus} role="status">
                        {t('workspace.studio.reading-sources.message')}
                        <Button size="sm" variant="secondary" className={catalog.button} onClick={data.cancel} data-testid="studio-cancel">
                            {t('common.cancel.label')}
                        </Button>
                    </div>
                </div>
            ) : sCancelled ? (
                <div className={styles.runPlace}>
                    <div className={styles.runStatus} role="status" data-testid="studio-cancelled">
                        {t('workspace.studio.cancelled.message')}
                        <Button size="sm" variant="secondary" className={catalog.button} onClick={() => data.refresh()} data-testid="studio-retry-cancelled">
                            {t('workspace.studio.run-again.label')}
                        </Button>
                    </div>
                </div>
            ) : null}
            {body()}
        </>
    );
};
