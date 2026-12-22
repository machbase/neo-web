import type { KeyboardEvent } from 'react';
import styles from './Monitor.module.scss';

export interface MonitorTabsProps<T extends string> {
    tabs: readonly { value: T; label: string }[];
    value: T;
    onPick: (aValue: T) => void;
    label: string;
    /** `<testId>-<value>` on each tab. */
    testId: string;
}

export const MonitorTabs = <T extends string>({ tabs, value, onPick, label, testId }: MonitorTabsProps<T>) => {
    const move = (aEvent: KeyboardEvent<HTMLDivElement>) => {
        const sStep = aEvent.key === 'ArrowRight' ? 1 : aEvent.key === 'ArrowLeft' ? -1 : 0;
        if (!sStep) return;
        aEvent.preventDefault();
        const sNext = (tabs.findIndex((aTab) => aTab.value === value) + sStep + tabs.length) % tabs.length;
        onPick(tabs[sNext].value);
        (aEvent.currentTarget.children[sNext] as HTMLElement).focus();
    };
    return (
        <div className={styles.tabs} role="tablist" aria-label={label} onKeyDown={move}>
            {tabs.map((aTab) => (
                <button
                    key={aTab.value}
                    type="button"
                    role="tab"
                    aria-selected={aTab.value === value}
                    tabIndex={aTab.value === value ? 0 : -1}
                    onClick={() => onPick(aTab.value)}
                    data-testid={`${testId}-${aTab.value}`}
                >
                    {aTab.label}
                </button>
            ))}
        </div>
    );
};
