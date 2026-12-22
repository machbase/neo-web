import type { TFunction } from 'i18next';
import {
    decomposeRollupInterval,
    type PanelSeriesRollupInfo,
} from '../api/rollupMetadata';

export function formatLocalizedRollupIntervalList(
    intervals: number[],
    t: TFunction,
): string {
    return intervals
        .map((intervalMs) => {
            const { value, unit } = decomposeRollupInterval(intervalMs);
            return t(`rollup-duration.${unit}.label`, { value });
        })
        .join(', ');
}

export function formatLocalizedRollupRangeLabel(
    rollupInfo: PanelSeriesRollupInfo,
    t: TFunction,
): string {
    const min = decomposeRollupInterval(rollupInfo.minimumInterval);
    const max = decomposeRollupInterval(rollupInfo.maximumInterval);
    const sMinimumLabel = t(`rollup-duration.${min.unit}.label`, { value: min.value });
    const sMaximumLabel = t(`rollup-duration.${max.unit}.label`, { value: max.value });
    return sMinimumLabel === sMaximumLabel
        ? sMinimumLabel
        : `${sMinimumLabel} - ${sMaximumLabel}`;
}
