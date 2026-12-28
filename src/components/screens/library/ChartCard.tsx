import type { ReactNode } from 'react';
import styles from './Library.module.scss';

/** A series as it stands at the end of what is drawn. */
export interface SeriesValue {
    name: string;
    color: string;
    /** Undefined where the end is not one value: a scatter of one tag against another. */
    text?: string;
}

/** More than these are told small, in two lines. */
const LARGE_VALUES = 3;

/** What a chart is called and where its series stand now, over the chart in a well of its own (#1610). */
export const ChartCard = ({
    name,
    note,
    values,
    label,
    children,
    'data-testid': testId,
}: {
    name: string;
    /** Beside the name: the unit, how the values were worked out. */
    note?: string;
    /** Undefined for a chart that says its value itself. Its line is kept while they are on their way. */
    values?: readonly SeriesValue[];
    /** For a chart that has no other name where it is read out. */
    label?: string;
    children: ReactNode;
    'data-testid'?: string;
}) => (
    <section className={styles.card} aria-label={label ?? name} data-testid={testId}>
        <h3 title={name}>
            <span>{name}</span>
            {note ? <small>{note}</small> : null}
        </h3>
        {values ? (
            <ul className={styles.values} data-size={values.length > LARGE_VALUES ? 'small' : undefined} data-testid="library-chart-values">
                {values.map(({ name: aName, color, text }, i) => (
                    <li key={i} title={aName}>
                        {values.length > 1 ? <i style={{ background: color }} aria-hidden /> : null}
                        {text === undefined ? null : <b>{text}</b>}
                        {/* the only one is told by the chart's name; it is in the tooltip */}
                        {values.length > 1 || text === undefined ? <span>{aName}</span> : null}
                    </li>
                ))}
            </ul>
        ) : null}
        <div className={styles.plot}>{children}</div>
    </section>
);
