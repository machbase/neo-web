import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { refreshTimeList, refreshTimeOptions } from '@/utils/dashboardUtil';

/** Unknown values may come from saved data, so keep them unchanged. */
export const refreshTimeLabel = (value: string, t: TFunction): string =>
    refreshTimeList.includes(value) ? t(`dashboard-refresh.${value.toLowerCase().replace(' ', '-')}.label`) : value;

/** Translate only the visible labels; the server and saved boards keep the original values. */
export const useRefreshTimeOptions = () => {
    const { t } = useTranslation();
    return refreshTimeOptions.map((option) => ({
        ...option,
        label: refreshTimeLabel(option.value, t),
    }));
};
