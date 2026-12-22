import type { Point } from './metricSeries';
import styles from './Monitor.module.scss';

/** The period as a line, with no axis: the number above it says how much. */
const Spark = ({ points, alert }: { points: readonly Point[]; alert?: boolean }) => {
    const sValues = points.flatMap(({ value }) => (value === null ? [] : [value]));
    const sHigh = Math.max(...sValues);
    const sLow = Math.min(...sValues, sHigh * 0.8);
    const x = (aIndex: number) => (aIndex / Math.max(1, points.length - 1)) * 100;
    const y = (aValue: number) => (sHigh === sLow ? 26 : 26 - (24 * (aValue - sLow)) / (sHigh - sLow));
    const sPath = points
        .map(({ value }, i) => (value === null ? '' : `${i && points[i - 1].value !== null ? 'L' : 'M'}${x(i).toFixed(1)} ${y(value).toFixed(1)}`))
        .join('');
    return (
        <svg className={`${styles.spark} ${alert ? styles.sparkAlert : ''}`} viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
            {sPath ? <path d={sPath} vectorEffect="non-scaling-stroke" /> : null}
        </svg>
    );
};

export interface MetricTileProps {
    label: string;
    value: string;
    unit?: string;
    note?: string;
    /** Something went wrong in the period: a red dot beside the name. */
    alert?: boolean;
    points?: readonly Point[];
    'data-testid'?: string;
}

export const MetricTile = ({ label, value, unit, note, alert, points, 'data-testid': testId }: MetricTileProps) => (
    <div className={styles.tile} data-testid={testId}>
        <span>
            {alert ? <i className={styles.alertDot} /> : null}
            {label}
        </span>
        <b>
            {value}
            {unit && value !== '–' ? <small>{unit}</small> : null}
        </b>
        <em title={note}>{note}</em>
        {points ? <Spark points={points} alert={alert} /> : null}
    </div>
);
