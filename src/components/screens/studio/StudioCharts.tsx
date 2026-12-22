import { useTranslation } from 'react-i18next';
import type { CatalogRange } from '@/api/repository/catalog';
import { formatClock, formatDateTime, formatValue } from '../catalog/catalogModel';
import { SeriesChart } from '../catalog/SeriesChart';
import { GRID, type ChartSeries } from '../catalog/seriesOption';
import {
    differenceAt,
    differencePoints,
    digitsFor,
    formatSigned,
    largestOf,
    SOURCE_COLORS,
    sourceName,
    sourcePoints,
    stepWords,
    unitGroups,
} from './studioModel';
import type { StudioView } from './useStudioData';
import styles from './Studio.module.scss';

export interface StudioChartsProps {
    view: StudioView;
    /** In place of a single chart's own title and words. */
    title?: { name: string; words: string };
    /** The one source there is: another would give a difference. */
    isAlone?: boolean;
    /** Absent where there is nothing to look closer at it with. */
    onPick?: (aRange: CatalogRange) => void;
}

const nothing = () => undefined;
const DIFFERENCE_COLOR = 'var(--neo-text-secondary, #c4c4c4)';

/** An interval by its start, as finely as the intervals are; the clock where a day is told by the axis already. */
const momentText = (aAt: number, aStep: number, [aFrom, aTo]: CatalogRange) => {
    const sParts = aStep % 1000 ? `.${String(Math.floor(aAt) % 1000).padStart(3, '0')}` : '';
    return aTo - aFrom > 86_400_000 ? formatDateTime(aAt).slice(5, 16) : formatClock(aAt, aStep % 60_000 !== 0) + sParts;
};

/** The mark of the place where two sources are furthest apart. It stands over the plot, by the plot's own edges. */
const Largest = ({ at, step, words, range }: { at: number; step: number; words: string; range: CatalogRange }) => {
    const { t } = useTranslation();
    const sShare = Math.max(0, Math.min(1, (at - range[0]) / (range[1] - range[0] || 1)));
    return (
        <span
            className={styles.largest}
            data-side={sShare > 0.7 ? 'left' : 'right'}
            style={{ left: `calc(${GRID.left}px + (100% - ${GRID.left + GRID.right}px) * ${sShare})` }}
            data-testid="studio-largest"
        >
            <em>{t('workspace.studio.largest.label', { time: momentText(at, step, range), value: words })}</em>
        </span>
    );
};

/** The values, a chart for each unit, and how far the first two sources are apart (#1610). Dragging over one looks at that part. */
export const StudioCharts = ({ view, title, isAlone, onPick = nothing }: StudioChartsProps) => {
    const { t } = useTranslation();
    const { sources, rows, range, step, difference } = view;
    const sGroups = unitGroups(sources.map(({ info }) => info.unit));
    const sLast = rows[rows.length - 1];
    const sWords = stepWords(step);
    // told apart by where they are, when two have one name
    const sNames = sources.map(({ source }) => sourceName(source));
    const seriesOf = (aAt: number): ChartSeries => ({
        name: sNames[aAt],
        color: SOURCE_COLORS[sources[aAt].at],
        points: sourcePoints(rows, aAt, step, range[0]),
    });
    const sShown = rows.flatMap((aRow): [number, number][] => {
        const sValue = differenceAt(aRow);
        return sValue === undefined ? [] : [[aRow.at, sValue]];
    });
    const sLargest = difference && largestOf(difference.fine.length ? difference.fine : sShown);
    const sDigits = digitsFor([...sShown.map(([, aValue]) => aValue), sLargest?.[1]]);
    const sUnit = sGroups[0].unit;

    return (
        <div className={styles.charts} data-testid="studio-charts">
            {sGroups.map(({ unit, at }) => (
                <section key={at[0]} className={styles.values} aria-label={unit ? t('workspace.studio.values-unit.aria-label', { unit }) : t('workspace.studio.values.title')}>
                    <header className={styles.chartHead}>
                        <h3>{title?.name ?? (sGroups.length > 1 ? unit : t('workspace.studio.values.title'))}</h3>
                        <p>{title?.words ?? [sGroups.length > 1 ? '' : unit, t('workspace.studio.average-band.label', { average: sWords })].filter(Boolean).join(', ')}</p>
                        <ul>
                            {at.map((aAt) => (
                                <li key={aAt}>
                                    {title ? null : (
                                        <>
                                            <i style={{ background: SOURCE_COLORS[sources[aAt].at] }} />
                                            <span title={sNames[aAt]}>{sNames[aAt]}</span>
                                        </>
                                    )}
                                    <b>{formatValue(sLast?.values[aAt]?.average)}</b>
                                </li>
                            ))}
                        </ul>
                    </header>
                    <div className={styles.plot}>
                        <SeriesChart series={at.map(seriesOf)} range={range} axis="time" onPick={onPick} />
                    </div>
                </section>
            ))}
            {difference ? (
                <section className={styles.difference} aria-label={t('workspace.studio.difference.title')} data-testid="studio-difference">
                    <header className={styles.chartHead}>
                        <h3>{t('workspace.studio.difference.title')}</h3>
                        <p>{`${sNames[0]} − ${sNames[1]}${sUnit ? `, ${sUnit}` : ''}`}</p>
                        <b>{sShown.length ? formatSigned(sShown[sShown.length - 1][1], sDigits) : '–'}</b>
                    </header>
                    <div className={styles.plot}>
                        <SeriesChart
                            series={[{ name: t('workspace.studio.difference.title'), color: DIFFERENCE_COLOR, points: differencePoints(rows, difference.fine, step, range[0]) }]}
                            range={range}
                            axis="time"
                            onPick={onPick}
                            isLow
                        />
                        {sLargest ? (
                            <Largest
                                at={sLargest[0]}
                                step={difference.step}
                                range={range}
                                words={`${formatSigned(sLargest[1], sDigits)}${difference.step === step ? '' : ` (${stepWords(difference.step)})`}`}
                            />
                        ) : null}
                    </div>
                </section>
            ) : isAlone || sources.length > 1 ? (
                <p className={styles.noDifference} role="note">
                    {sources.length > 1
                        ? t('workspace.studio.different-units.hint')
                        : t('workspace.studio.one-source.hint')}
                </p>
            ) : null}
        </div>
    );
};
