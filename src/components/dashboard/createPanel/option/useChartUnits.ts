import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { UNITS } from '@/utils/Chart/AxisConstants';

/** Translate the selector only; the original unit definitions remain the saved values. */
export const useChartUnits = () => {
    const { t } = useTranslation();
    return useMemo(() => UNITS.map((group) => ({
        ...group,
        label: t(`chart-unit-groups.${group.id}.label`),
        items: group.items?.map((item) => ({ ...item, label: t(`chart-unit-items.${item.id}.label`) })),
    })), [t]);
};
