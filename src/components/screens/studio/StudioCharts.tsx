import { useTranslation } from 'react-i18next';
import { LuArrowLeftRight } from 'react-icons/lu';
import type { CatalogRange } from '@/api/repository/catalog';
import type { FineDifference, StudioSource } from '@/api/repository/studio';
import { IconButton } from '@/design-system/components';
import { formatClock, formatDateTime, formatValue } from '../catalog/catalogModel';
import { SeriesChart } from '../catalog/SeriesChart';
import { GRID, type ChartSeries } from '../catalog/seriesOption';
import {
    chartGroups,
    differenceAt,
    differencePoints,
    differenceTextAt,
    digitsFor,
    formatExactValue,
    formatSigned,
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
import type { StudioView } from './useStudioData';
import styles from './Studio.module.scss';

export interface StudioChartsProps {
    view: StudioView;
    allSources?: readonly StudioSource[];
    layout?: StudioLayout;
    /** Setup indices, for when incompatible units leave view.diff unset. */
    requestedDiff?: StudioDiff;
    onChangeDiff?: (aDiff: StudioDiff) => void;
    onSelectAt?: (aAt: number) => void;
    /** In place of a single chart's own title and words. */
    title?: { name: string; words: string };
    /** The one source there is: another would give a difference. */
    isAlone?: boolean;
    /** Absent where there is nothing to look closer at it with. */
    onPick?: (aRange: CatalogRange) => void;
}

const nothing = () => undefined;

/** An interval by its start, as finely as the intervals are; the clock where a day is told by the axis already. */
const momentText = (aAt: number, aStep: number, [aFrom, aTo]: CatalogRange) => {
    const sParts = aStep % 1000 ? `.${String(Math.floor(aAt) % 1000).padStart(3, '0')}` : '';
    return aTo - aFrom > 86_400_000 ? formatDateTime(aAt).slice(5, 16) : formatClock(aAt, aStep % 60_000 !== 0) + sParts;
};

/** The mark of the place where two sources are furthest apart. The line tracks the exact point while the label stays within the plot width. */
const Largest = ({ at, step, words, range }: { at: number; step: number; words: string; range: CatalogRange }) => {
    const { t } = useTranslation();
    const sShare = Math.max(0, Math.min(1, (at - range[0]) / (range[1] - range[0] || 1)));
    const sSide = sShare > 0.5 ? 'left' : 'right';
    const sLineLeft = `calc(${GRID.left}px + (100% - ${GRID.left + GRID.right}px) * ${sShare})`;
    const sLabelStyle =
        sSide === 'left'
            ? { paddingRight: `max(8px, calc(${GRID.right}px + (100% - ${GRID.left + GRID.right}px) * ${1 - sShare} + 6px))` }
            : { paddingLeft: `max(8px, calc(${GRID.left}px + (100% - ${GRID.left + GRID.right}px) * ${sShare} + 6px))` };
    return (
        <>
            <span className={styles.largestLine} style={{ left: sLineLeft }} aria-hidden />
            <span className={styles.largest} data-side={sSide} style={sLabelStyle} data-testid="studio-largest">
                <em>{t('workspace.studio.largest.label', { time: momentText(at, step, range), value: words })}</em>
            </span>
        </>
    );
};

const displayPair = ({ sources, diff }: StudioView, requested?: StudioDiff): StudioDiff => {
    if (diff) return diff;
    const left = sources.findIndex(({ at }) => at === requested?.left);
    const right = sources.findIndex(({ at }) => at === requested?.right);
    const metric = requested?.metric ?? 'avg';
    if (requested && (left < 0 || right < 0)) return { left, right, metric };
    return left >= 0 && right >= 0 && left !== right ? { left, right, metric } : { left: 0, right: 1, metric };
};

const DiffControls = ({ names, diff, change }: { names: string[]; diff: StudioDiff; change: (aDiff: StudioDiff) => void }) => {
    const { t } = useTranslation();
    const { left, right, metric } = diff;
    const fallbackOther = (aPicked: number) => names.findIndex((_, i) => i !== aPicked);
    const pick = (aSide: 'left' | 'right') => {
        const sValue = diff[aSide];
        const sOther = aSide === 'left' ? right : left;
        return (
            <select
                value={sValue >= 0 ? sValue : ''}
                title={sValue >= 0 ? names[sValue] : undefined}
                aria-label={t(aSide === 'left' ? 'workspace.studio.diff-left.aria-label' : 'workspace.studio.diff-right.aria-label')}
                data-testid={`studio-diff-${aSide}`}
                onChange={(aEvent) => {
                    const sNext = Number(aEvent.target.value);
                    const sResolvedOther = sOther >= 0 && sOther !== sNext ? sOther : fallbackOther(sNext);
                    if (sResolvedOther < 0) return;
                    change(aSide === 'left' ? { left: sNext, right: sResolvedOther, metric } : { left: sResolvedOther, right: sNext, metric });
                }}
            >
                {sValue < 0 ? (
                    <option value="" disabled>
                        —
                    </option>
                ) : null}
                {names.map((aName, i) => (
                    <option key={i} value={i} disabled={i === sOther}>
                        {aName}
                    </option>
                ))}
            </select>
        );
    };
    const sCanSwap = left >= 0 && right >= 0 && left !== right;
    return (
        <div className={styles.diffControls}>
            {pick('left')}
            <IconButton
                variant="ghost"
                size="icon"
                className={styles.remove}
                icon={<LuArrowLeftRight size={15} />}
                aria-label={t('workspace.studio.diff-swap.aria-label')}
                title={t('workspace.studio.diff-swap.aria-label')}
                disabled={!sCanSwap}
                data-testid="studio-diff-swap"
                onClick={() => sCanSwap && change({ left: right, right: left, metric })}
            />
            {pick('right')}
            <select
                value={metric}
                aria-label={t('workspace.studio.diff-metric.aria-label')}
                data-testid="studio-diff-metric"
                onChange={(aEvent) => {
                    const sNextMetric = aEvent.target.value === 'max' ? 'max' : 'avg';
                    if (sCanSwap) change({ left, right, metric: sNextMetric });
                }}
            >
                <option value="avg">{t('workspace.catalog.average.label')}</option>
                <option value="max">{t('workspace.catalog.maximum.label')}</option>
            </select>
        </div>
    );
};

/** The values and the chosen pair's difference. Drag over a period or pick one interval. */
export const StudioCharts = ({
    view,
    title,
    isAlone,
    onPick = nothing,
    onSelectAt,
    onChangeDiff,
    requestedDiff,
    layout = 'auto',
    allSources = view.sources.map(({ source }) => source),
}: StudioChartsProps) => {
    const { t } = useTranslation();
    const { sources, rows, range, step } = view;
    const sGroups = chartGroups(
        sources.map(({ info }) => info.unit),
        layout,
    );
    const sLast = rows[rows.length - 1];
    const sWords = stepWords(step);
    const sNames = sources.map(({ source }) => sourceLabel(source, allSources));
    const seriesOf = (aAt: number): ChartSeries => ({
        name: sNames[aAt],
        color: SOURCE_COLORS[sources[aAt].at],
        points: sourcePoints(rows, aAt, step, range[0]),
    });
    const sDiff = displayPair(view, requestedDiff);
    const { left, right, metric } = sDiff;
    const difference = !view.diffBlocked && !title && sources.length > 1 ? view.difference : undefined;
    const sShown = difference
        ? rows.flatMap((aRow): FineDifference[] => {
              const sValue = differenceAt(aRow, sDiff);
              return sValue === undefined ? [] : [[aRow.at, sValue, differenceTextAt(aRow, sDiff)]];
          })
        : [];
    const sLatest = sShown[sShown.length - 1];
    const sHasFine = !!difference?.fine.length;
    const sLargest = difference && largestOf(sHasFine ? difference.fine : sShown);
    const sLargestStep = sHasFine ? difference!.step : step;
    const sDigits = digitsFor([...sShown.map(([, aValue]) => aValue), sLargest?.[1]]);
    const sUnit = sharedDiffUnit(sources[left]?.info.unit, sources[right]?.info.unit);
    const sMetric = t(metric === 'max' ? 'workspace.catalog.maximum.label' : 'workspace.catalog.average.label');

    return (
        <div className={styles.charts} data-testid="studio-charts">
            {sGroups.map(({ unit, at }) => (
                <section
                    key={at[0]}
                    className={styles.values}
                    aria-label={unit ? t('workspace.studio.values-unit.aria-label', { unit }) : t('workspace.studio.values.title')}
                >
                    <header className={styles.chartHead}>
                        <h3>{title?.name ?? (sGroups.length > 1 && unit ? unit : t('workspace.studio.values.title'))}</h3>
                        <p>
                            {title?.words ??
                                [sGroups.length > 1 ? '' : unit, t('workspace.studio.average-band.label', { average: sWords })].filter(Boolean).join(', ')}
                        </p>
                        <ul>
                            {at.map((aAt) => (
                                <li key={aAt}>
                                    {title ? null : (
                                        <>
                                            <i style={{ background: SOURCE_COLORS[sources[aAt].at] }} />
                                            <span title={sNames[aAt]}>{sNames[aAt]}</span>
                                        </>
                                    )}
                                    <b>
                                        {formatExactValue(sLast?.values[aAt]?.rawAverage, sLast?.values[aAt]?.average, formatValue)}
                                        {!unit && sources[aAt].info.unit ? ` ${sources[aAt].info.unit}` : ''}
                                    </b>
                                </li>
                            ))}
                        </ul>
                    </header>
                    <div className={styles.plot}>
                        <SeriesChart series={at.map(seriesOf)} range={range} axis="time" onPick={onPick} onSelectAt={onSelectAt} />
                    </div>
                </section>
            ))}
            {!title && sources.length > 1 && (onChangeDiff || difference || view.diffBlocked) ? (
                <section className={styles.difference} aria-label={t('workspace.studio.difference.title')} data-testid="studio-difference">
                    <header className={styles.chartHead}>
                        <h3>{t('workspace.studio.difference.title')}</h3>
                        {onChangeDiff ? (
                            <DiffControls
                                names={sNames}
                                diff={sDiff}
                                change={({ left: aLeft, right: aRight, metric: aMetric }) =>
                                    onChangeDiff({ left: sources[aLeft].at, right: sources[aRight].at, metric: aMetric })
                                }
                            />
                        ) : left >= 0 && right >= 0 ? (
                            <p>{`${sNames[left]} − ${sNames[right]} (${sMetric})`}</p>
                        ) : null}
                        {difference ? (
                            <b>
                                {sLatest ? formatSigned(sLatest[1], sDigits, sLatest[2]) : '–'}
                                {sUnit ? ` ${sUnit}` : ''}
                            </b>
                        ) : null}
                    </header>
                    {difference ? (
                        <div className={styles.plot}>
                            <SeriesChart
                                series={[
                                    {
                                        name: t('workspace.studio.difference.title'),
                                        color: styles.differenceColor,
                                        points: differencePoints(rows, difference.fine, step, range[0], sDiff),
                                    },
                                ]}
                                range={range}
                                axis="time"
                                onPick={onPick}
                                onSelectAt={onSelectAt}
                                isLow
                            />
                            {sLargest ? (
                                <Largest
                                    at={sLargest[0]}
                                    step={sLargestStep}
                                    range={range}
                                    words={`${formatSigned(sLargest[1], sDigits, sLargest[2])}${sLargestStep === step ? '' : ` (${stepName(sLargestStep)})`}`}
                                />
                            ) : null}
                        </div>
                    ) : view.diffBlocked ? (
                        <p className={styles.noDifference} role="note">
                            {t('workspace.studio.diff-units.hint')}
                        </p>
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
