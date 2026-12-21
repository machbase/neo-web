import type { TimePresetKey } from '@/utils/timeRangePresets';
import { useTranslation } from 'react-i18next';
import { timePresetLabel } from '@/i18n/timePresets';
import React from 'react';
import styles from './index.module.scss';

export interface QuickTimeRangeOption {
    key: number | string;
    name: string;
    value: string[];
    presetKey?: TimePresetKey;
}

export interface QuickTimeRangeProps {
    options: QuickTimeRangeOption[][];
    translatePresets?: boolean;
    onSelect: (option: QuickTimeRangeOption) => void;
    title?: string;
    className?: string;
}

/**
 * QuickTimeRange Component
 *
 * Display quick time range selection buttons in a grid layout
 *
 * @example
 * ```tsx
 * const timeRanges = [
 *   [
 *     { key: 1, name: 'Last 5 seconds', value: ['now-5s', 'now'] },
 *     { key: 2, name: 'Last 10 seconds', value: ['now-10s', 'now'] },
 *   ],
 *   [
 *     { key: 3, name: 'Last 5 minutes', value: ['now-5m', 'now'] },
 *     { key: 4, name: 'Last 10 minutes', value: ['now-10m', 'now'] },
 *   ]
 * ];
 *
 * <QuickTimeRange
 *   options={timeRanges}
 *   onSelect={(option) => console.log(option)}
 *   title="Quick Range"
 * />
 * ```
 */
export const QuickTimeRange: React.FC<QuickTimeRangeProps> = ({ options, onSelect, title, className, translatePresets = false }) => {
    const { t } = useTranslation();
    const displayTitle = title ?? t('public-time-range.quick-range.title');
    return (
        <div className={`${styles['quick-time-range']} ${className ?? ''}`} data-testid="quick-time-range">
            {displayTitle && <div className={styles['quick-time-range__title']}>{displayTitle}</div>}
            <div className={styles['quick-time-range__grid']}>
                {options.map((group, groupIdx) => (
                    <div key={groupIdx} className={styles['quick-time-range__group']}>
                        {group.map((option) => (
                            <button key={option.key} data-testid={`preset-${option.value.map(encodeURIComponent).join(':')}`} className={styles['quick-time-range__button']} onClick={() => onSelect(option)} type="button">
                                {translatePresets ? timePresetLabel(option, t) : option.name}
                            </button>
                        ))}
                    </div>
                ))}
            </div>
        </div>
    );
};
