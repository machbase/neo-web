import styles from './Library.module.scss';

export interface SegmentProps {
    label: string;
    value: string;
    /** Each with its label. */
    options: readonly (readonly [string, string])[];
    onChange: (aValue: string) => void;
    className?: string;
    /** Followed by the value on each button. */
    testId?: string;
}

/** Ways to look at the same thing, side by side: one of them is on. */
export const Segment = ({ label, value, options, onChange, className = '', testId }: SegmentProps) => (
    <div className={`${styles.segment} ${className}`} role="group" aria-label={label}>
        {options.map(([aValue, aLabel]) => (
            <button key={aValue} type="button" aria-pressed={aValue === value} onClick={() => onChange(aValue)} data-testid={testId && `${testId}-${aValue}`}>
                {aLabel}
            </button>
        ))}
    </div>
);
