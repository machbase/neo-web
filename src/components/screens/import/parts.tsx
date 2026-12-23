import type { ReactNode } from 'react';
import { Button, Dropdown, type ButtonProps, type DropdownOption } from '@/design-system/components';
import styles from './Import.module.scss';

// What the steps of an import (#1610) share.

export interface PickProps {
    options: DropdownOption[];
    value: string;
    onChange: (aValue: string) => void;
    disabled?: boolean;
    className?: string;
    'data-testid': string;
}
export const Pick = ({ 'data-testid': testId, className = '', ...props }: PickProps) => (
    <Dropdown.Root {...props} className={`${styles.pick} ${className}`}>
        <Dropdown.Trigger data-testid={testId} />
        <Dropdown.Menu className={styles.pickMenu}>
            <Dropdown.List />
        </Dropdown.Menu>
    </Dropdown.Root>
);

export interface SegmentsProps<T extends string> {
    label: string;
    options: readonly { value: T; label: string; disabled?: boolean; title?: string }[];
    value: T;
    onChange: (aValue: T) => void;
    /** Each button's is this and its value. */
    testId: string;
}
export const Segments = <T extends string>({ label, options, value, onChange, testId }: SegmentsProps<T>) => (
    <div className={styles.segments} role="group" aria-label={label}>
        {options.map((aOption) => (
            <button
                key={aOption.value}
                type="button"
                aria-pressed={value === aOption.value}
                disabled={aOption.disabled}
                title={aOption.title}
                onClick={() => onChange(aOption.value)}
                data-testid={`${testId}-${aOption.value}`}
            >
                {aOption.label}
            </button>
        ))}
    </div>
);

export interface ActionProps {
    children: ReactNode;
    onClick: () => void;
    primary?: boolean;
    icon?: ReactNode;
    disabled?: boolean;
    loading?: boolean;
    'data-testid': string;
}
export const Action = ({ primary, ...props }: ActionProps) => (
    <Button {...props} variant={primary ? 'primary' : 'secondary'} className={`${styles.button} ${primary ? '' : styles.buttonQuiet}`} />
);

/** The line under a step: what comes next, and the buttons that go there. */
export const StepFoot = ({ children, message }: { children: ReactNode; message: ReactNode }) => (
    <footer className={styles.foot}>
        <p role="status" data-testid="import-message">
            {message}
        </p>
        {children}
    </footer>
);

/** An icon alone, for what it stands beside. */
export const IconAction = ({
    className = '',
    ...props
}: Pick<ButtonProps, 'icon' | 'className' | 'onClick' | 'aria-label' | 'aria-pressed' | 'isToolTip' | 'toolTipContent'> & { 'data-testid': string }) => (
    <Button {...props} size="icon" variant="ghost" className={`${styles.iconButton} ${className}`} />
);

export const CardTitle = ({ children, note }: { children: ReactNode; note?: ReactNode }) => (
    <span className={styles.cardTitle}>
        {children}
        {note ? <small>{note}</small> : null}
    </span>
);

export const Progress = ({ label, value }: { label: string; value: number }) => (
    <div className={styles.progress} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(value * 100)}>
        <i style={{ width: `${value * 100}%` }} />
    </div>
);
