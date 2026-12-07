import { isBoardQueryPanel } from '@/utils/dashboardTimeMinMax';

import type { TFunction } from 'i18next';

/** Return a notice only when a TQL-only dashboard uses a data-relative time range. */
export const tqlRangeNotice = (panels: { type: string }[], start: string, end: string, t: TFunction): string | undefined => {
    const charts = panels.filter(isBoardQueryPanel);
    const tql = panels.filter((panel) => panel.type === 'Tql chart');
    if (charts.length === 0 && tql.length > 0 && ((typeof start === 'string' && start.includes('last')) || (typeof end === 'string' && end.includes('last')))) {
        return t('dashboard-range.tql-last.label');
    }
    return undefined;
};
