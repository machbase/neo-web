import { useId, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { CatalogRange } from '@/api/repository/catalog';
import type { DiffMetric, FineDifference, StudioSource } from '@/api/repository/studio';
import { Dropdown } from '@/design-system/components';
import { formatClock, formatDateTime } from '../catalog/catalogModel';
import { SeriesChart, type SeriesChartProps } from '../catalog/SeriesChart';
import { GRID, type ChartSeries } from '../catalog/seriesOption';
import { compareDecimalMagnitude } from './decimal';
import { MenuRows } from './MenuRows';
import {
    chartGroups,
    differenceAt,
    differencePoints,
    differenceTextAt,
    digitsFor,
    exactText,
    formatSigned,
    formatToldValue,
    largestOf,
    sharedDiffUnit,
    SOURCE_COLORS,
    sourceLabel,
    sourcePoints,
    stepName,
    stepWords,
    type StudioDiff,
    type StudioLayout,
} from './studioModel';
import type { StudioDiffSeries, StudioView } from './useStudioData';
import catalog from '../catalog/Catalog.module.scss';
import styles from './Studio.module.scss';

export interface StudioEmptyOverlay {
    title: string;
    body?: string;
    action?: ReactNode;
}

export interface StudioChartsProps {
    view: StudioView;
    allSources?: readonly StudioSource[];
    layout?: StudioLayout;
    /** Setup indices, for when incompatible units leave view.diff unset. */
    requestedDiff?: StudioDiff;
    onChangeDiff?: (aDiff: StudioDiff | undefined) => void;
    onSelectAt?: (aAt: number) => void;
    /** In place of a single chart's own title and words. */
    title?: { name: string; words: string };
    /** Told with the values, where nothing over them tells it. */
    period?: string;
    /** The one source there is: another would give a difference. */
    isAlone?: boolean;
    /** Rendered centered over the empty plot while keeping axes, headers, and controls intact. */
    empty?: StudioEmptyOverlay;
    /** Absent where there is nothing to look closer at it with. */
    onPick?: (aRange: CatalogRange) => void;
    adjustOption?: SeriesChartProps['adjustOption'];
}

const nothing = () => undefined;

/** An interval by its start, as finely as the intervals are; the clock where a day is told by the axis already. */
const momentText = (aAt: number, aStep: number, [aFrom, aTo]: CatalogRange) => {
    const sParts = aStep % 1000 ? `.${String(Math.floor(aAt) % 1000).padStart(3, '0')}` : '';
    return aTo - aFrom > 86_400_000 ? formatDateTime(aAt).slice(5, 16) : formatClock(aAt, aStep % 60_000 !== 0) + sParts;
};

/** The mark of the place where sources are furthest apart. The line tracks the exact point while the label stays within the plot width. */
const Largest = ({ at, step, words, range }: { at: number; step: number; words: string; range: CatalogRange }) => {
    const { t } = useTranslation();
    const sShare = Math.max(0, Math.min(1, (at - range[0]) / (range[1] - range[0] || 1)));
    const sSide = sShare > 0.5 ? 'left' : 'right';
    const sLineLeft = `calc(${GRID.left}px + (100% - ${GRID.left + GRID.right}px) * ${sShare})`;
    const sLabelStyle =
        sSide === 'left'
            ? { paddingRight: `max(8px, calc(${GRID.right}px + (100% - ${GRID.left + GRID.right}px) * ${1 - sShare} + 5px))` }
            : { paddingLeft: `max(8px, calc(${GRID.left}px + (100% - ${GRID.left + GRID.right}px) * ${sShare} + 5px))` };
    return (
        <>
            <span className={styles.largestLine} style={{ left: sLineLeft }} aria-hidden />
            <span className={styles.largest} data-side={sSide} style={sLabelStyle} data-testid="studio-largest">
                <em>{t('workspace.studio.largest.label', { time: momentText(at, step, range), value: words })}</em>
            </span>
        </>
    );
};

type DisplayDiff = { base: number; metric: DiffMetric };

const displayDiff = ({ sources, diff }: StudioView, requested?: StudioDiff): DisplayDiff => {
    if (diff) return { base: diff.base, metric: diff.metric };
    if (requested) {
        const base = sources.findIndex(({ at }) => at === requested.base);
        return { base, metric: requested.metric };
    }
    return { base: 0, metric: 'avg' };
};

const DiffControls = ({
    names,
    base,
    metric,
    sources,
    change,
}: {
    names: string[];
    base: number;
    metric: DiffMetric;
    sources: StudioView['sources'];
    change: (aDiff: StudioDiff) => void;
}) => {
    const { t } = useTranslation();
    const toSetup = (aViewIdx: number) => sources[aViewIdx].at;
    return (
        <div className={styles.diffControls}>
            <span className={styles.diffBaseLabel}>{t('workspace.studio.diff-base.label')}</span>
            <Dropdown.Root
                className={styles.diffBase}
                options={names.map((aName, i) => ({ value: String(i), label: aName }))}
                value={base >= 0 ? String(base) : ''}
                placeholder="—"
                onChange={(aValue) => change({ base: toSetup(Number(aValue)), metric })}
            >
                <Dropdown.Trigger
                    title={base >= 0 ? names[base] : undefined}
                    aria-label={t('workspace.studio.diff-base.aria-label')}
                    data-testid="studio-diff-base"
                />
                <Dropdown.Menu className={styles.diffBaseMenu}>
                    <MenuRows />
                </Dropdown.Menu>
            </Dropdown.Root>
            <Dropdown.Root
                className={styles.diffMetric}
                options={[
                    { value: 'avg', label: t('workspace.catalog.average.label') },
                    { value: 'max', label: t('workspace.catalog.maximum.label') },
                ]}
                value={metric}
                disabled={base < 0}
                onChange={(aValue) => {
                    const sNextMetric: DiffMetric = aValue === 'max' ? 'max' : 'avg';
                    if (base >= 0) change({ base: toSetup(base), metric: sNextMetric });
                }}
            >
                <Dropdown.Trigger aria-label={t('workspace.studio.diff-metric.aria-label')} data-testid="studio-diff-metric" />
                <Dropdown.Menu className={styles.diffMetricMenu}>
                    <Dropdown.List />
                </Dropdown.Menu>
            </Dropdown.Root>
        </div>
    );
};

/** The values and each source's difference against the chosen baseline. Drag over a period or pick one interval. */
export const StudioCharts = ({
    view,
    title,
    period,
    isAlone,
    empty,
    onPick = nothing,
    onSelectAt,
    onChangeDiff,
    requestedDiff,
    layout = 'auto',
    allSources = view.sources.map(({ source }) => source),
    adjustOption,
}: StudioChartsProps) => {
    const { t } = useTranslation();
    const sGroup = useId();
    const { sources, rows, range, step } = view;
    const sMoments = useMemo(() => rows.map(({ at }) => Math.max(at, range[0])), [rows, range]);
    const sGroups = chartGroups(
        sources.map(({ info }) => info.unit),
        layout,
    );
    // each source's own, where its line ends: another may go on after it
    const sLasts = sources.map((_, aAt) => {
        for (let i = rows.length - 1; i >= 0; i--) if (rows[i].values[aAt]) return rows[i].values[aAt];
        return undefined;
    });
    const sWords = stepWords(step);
    const sNames = sources.map(({ source }) => sourceLabel(source, allSources));
    // the only source is named over the charts already
    const sIsTold = !title && allSources.length > 1;
    const seriesOf = (aAt: number): ChartSeries => ({
        name: sNames[aAt],
        color: SOURCE_COLORS[sources[aAt].at],
        points: sourcePoints(rows, aAt, step, range[0]),
    });

    const sDiff = displayDiff(view, requestedDiff);
    const sMetric = sDiff.metric;
    const sMetricLabel = t(sMetric === 'max' ? 'workspace.catalog.maximum.label' : 'workspace.catalog.average.label');
    const difference = !view.diffBlocked && !title && sources.length > 1 ? view.difference : undefined;

    const sDiffSeries: readonly StudioDiffSeries[] = (() => {
        if (!difference || !view.diff) return [];
        if (difference.series?.length) return difference.series;
        const sBase = view.diff.base;
        return view.diff.targets.map((left, i) => ({ left, right: sBase, fine: i === 0 ? difference.fine : [] }));
    })();

    const sSeriesData = sDiffSeries.map((aItem) => {
        const sPair = { left: aItem.left, right: aItem.right, metric: sMetric };
        const sShown = rows.flatMap((aRow): FineDifference[] => {
            const sValue = differenceAt(aRow, sPair);
            return sValue === undefined ? [] : [[aRow.at, sValue, differenceTextAt(aRow, sPair)]];
        });
        const sHasFine = aItem.fine.length > 0;
        const sBest = largestOf(sHasFine ? aItem.fine : sShown);
        return {
            ...aItem,
            pair: sPair,
            shown: sShown,
            latest: sShown[sShown.length - 1],
            hasFine: sHasFine,
            largest: sBest,
            // its own: beside values in the hundreds, a difference of 0.2 would be left without any
            digits: digitsFor([...sShown.map(([, aValue]) => aValue), sBest?.[1]]),
            unit: sharedDiffUnit(sources[aItem.left]?.info.unit, sources[aItem.right]?.info.unit),
            color: SOURCE_COLORS[sources[aItem.left].at],
            label: `${sNames[aItem.left]} − ${sNames[aItem.right]}`,
        };
    });

    const sBestEntry = sSeriesData.reduce<(typeof sSeriesData)[number] | undefined>((aBest, aOne) => {
        if (!aOne.largest) return aBest;
        if (!aBest?.largest) return aOne;
        return compareDecimalMagnitude(aOne.largest[2] ?? aOne.largest[1], aBest.largest[2] ?? aBest.largest[1]) > 0 ? aOne : aBest;
    }, undefined);
    const sLargest = sBestEntry?.largest;
    const sLargestStep = sBestEntry?.hasFine && difference ? difference.step : step;
    const sSkippedNames = (view.diffSkipped ?? []).map((aIdx) => sNames[aIdx]).filter(Boolean);

    return (
        <div className={styles.charts} data-testid="studio-charts">
            {sGroups.map(({ unit, at }, aGroupIndex) => (
                <section
                    key={at[0]}
                    className={styles.values}
                    aria-label={unit ? t('workspace.studio.values-unit.aria-label', { unit }) : t('workspace.studio.values.title')}
                >
                    <header className={`${catalog.chartHead} ${styles.chartHead}`}>
                        <h3>{title?.name ?? (sGroups.length > 1 && unit ? unit : t('workspace.studio.values.title'))}</h3>
                        <p>
                            {title?.words ??
                                [
                                    sGroups.length > 1 ? '' : unit,
                                    t('workspace.studio.average-band.label', { average: sWords }),
                                    aGroupIndex === 0 ? period : '',
                                ]
                                    .filter(Boolean)
                                    .join(', ')}
                        </p>
                        <ul>
                            {at.map((aAt) => (
                                <li key={aAt}>
                                    {sIsTold ? <i style={{ background: SOURCE_COLORS[sources[aAt].at] }} /> : null}
                                    <b title={sLasts[aAt] && exactText(sLasts[aAt]!.rawAverage, sLasts[aAt]!.average)}>
                                        {formatToldValue(sLasts[aAt]?.rawAverage, sLasts[aAt]?.average)}
                                        {!unit && sources[aAt].info.unit ? <small> {sources[aAt].info.unit}</small> : null}
                                    </b>
                                    {sIsTold ? <span title={sNames[aAt]}>{sNames[aAt]}</span> : null}
                                </li>
                            ))}
                        </ul>
                    </header>
                    <div className={styles.plot}>
                        <SeriesChart series={at.map(seriesOf)} range={range} axis="time" onPick={onPick} onSelectAt={onSelectAt} group={sGroup} moments={sMoments} adjustOption={adjustOption} />
                        {empty && aGroupIndex === 0 ? (
                            <div className={styles.emptyOverlay} data-testid="studio-empty-overlay">
                                <div className={styles.emptyCard} role="status">
                                    <strong>{empty.title}</strong>
                                    {empty.body ? <p>{empty.body}</p> : null}
                                    {empty.action ? <div className={styles.emptyActions}>{empty.action}</div> : null}
                                </div>
                            </div>
                        ) : null}
                    </div>
                </section>
            ))}
            {!title && sources.length > 1 && (onChangeDiff || difference || view.diffBlocked) ? (
                <section className={styles.difference} aria-label={t('workspace.studio.difference.title')} data-testid="studio-difference">
                    <header className={`${catalog.chartHead} ${styles.chartHead}`}>
                        <h3>{t('workspace.studio.difference.title')}</h3>
                        {onChangeDiff ? (
                            <DiffControls names={sNames} base={sDiff.base} metric={sDiff.metric} sources={sources} change={onChangeDiff} />
                        ) : sDiff.base >= 0 ? (
                            <p>{t('workspace.studio.diff-baseline-preview.label', { name: sNames[sDiff.base], metric: sMetricLabel })}</p>
                        ) : null}
                        {difference && sSeriesData.length ? (
                            <ul>
                                {sSeriesData.map((aEntry) => (
                                    <li key={aEntry.left}>
                                        {sSeriesData.length > 1 ? <i style={{ background: aEntry.color }} /> : null}
                                        <b title={aEntry.label}>
                                            {aEntry.latest ? formatSigned(aEntry.latest[1], aEntry.digits, aEntry.latest[2]) : '–'}
                                            {aEntry.unit ? <small> {aEntry.unit}</small> : null}
                                        </b>
                                        {sSeriesData.length > 1 ? <span title={aEntry.label}>{sNames[aEntry.left]}</span> : null}
                                    </li>
                                ))}
                            </ul>
                        ) : null}
                    </header>
                    {sSkippedNames.length && difference ? (
                        <p className={styles.diffSkipped} role="note" data-testid="studio-diff-skipped">
                            {t('workspace.studio.diff-skipped-units.hint', { names: sSkippedNames.join(', ') })}
                        </p>
                    ) : null}
                    {difference && sSeriesData.length ? (
                        <div className={styles.plot}>
                            <SeriesChart
                                series={sSeriesData.map((aEntry) => ({
                                    name: aEntry.label,
                                    color: aEntry.color,
                                    points: differencePoints(rows, aEntry.fine, step, range[0], aEntry.pair),
                                    format: (aValue: number) => formatSigned(aValue, aEntry.digits),
                                }))}
                                range={range}
                                axis="time"
                                onPick={onPick}
                                onSelectAt={onSelectAt}
                                isLow
                                group={sGroup}
                                moments={sMoments}
                                adjustOption={adjustOption}
                            />
                            {sLargest && sBestEntry ? (
                                <Largest
                                    at={sLargest[0]}
                                    step={sLargestStep}
                                    range={range}
                                    words={`${sSeriesData.length > 1 ? `${sNames[sBestEntry.left]} ` : ''}${formatSigned(sLargest[1], sBestEntry.digits, sLargest[2])}${sLargestStep === step ? '' : ` (${stepName(sLargestStep)})`}`}
                                />
                            ) : (
                                <div className={styles.emptyOverlay}>
                                    <p className={styles.noTimes} role="status" data-testid="studio-no-times">
                                        {t('workspace.studio.apart-period.message')}
                                    </p>
                                </div>
                            )}
                        </div>
                    ) : view.diffBlocked ? (
                        <p className={styles.noDifference} role="note">
                            {t(sources.length === 2 ? 'workspace.studio.diff-units-two.hint' : 'workspace.studio.diff-units.hint')}
                        </p>
                    ) : empty ? (
                        <div className={styles.plot}>
                            <SeriesChart
                                series={[{ name: t('workspace.studio.difference.title'), color: styles.differenceColor, points: [] }]}
                                range={range}
                                axis="time"
                                onPick={onPick}
                                onSelectAt={onSelectAt}
                                isLow
                            />
                        </div>
                    ) : null}
                </section>
            ) : isAlone && !title ? (
                <p className={styles.noDifference} role="note">
                    {t('workspace.studio.one-source.hint')}
                </p>
            ) : null}
        </div>
    );
};
