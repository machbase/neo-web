import { useTranslation } from 'react-i18next';
import { timePresetLabel } from '@/i18n/timePresets';
import type { QuickTimeRangeProps } from '@/design-system/components/QuickTimeRange';
import { Inline, Stack, Text } from './Presentation';
import styles from './QuickTimeRange.module.scss';

export function QuickTimeRange({
    options, onSelect, title, className, translatePresets = false, layout = 'columns',
}: QuickTimeRangeProps & { layout?: 'columns' | 'responsive' }) {
    const { t } = useTranslation();
    const displayTitle = title ?? t('public-time-range.quick-range.title');
    return (
        <Inline gap={0} align="stretch" className={[styles.root, className].filter(Boolean).join(' ')} data-layout={layout} data-testid="quick-time-range">
            {displayTitle && <Text as="div" variant="section" className={styles.title}>{displayTitle}</Text>}
            <div className={styles.grid}>
                {options.map((group, index) => (
                    <Stack key={index} gap={0} className={styles.group}>
                        {group.map((option) => (
                            <button key={option.key} data-testid={`preset-${option.value.map(encodeURIComponent).join(':')}`} className={styles.button} type="button" onClick={() => onSelect(option)}>
                                {translatePresets ? timePresetLabel(option, t) : option.name}
                            </button>
                        ))}
                    </Stack>
                ))}
            </div>
        </Inline>
    );
}
