import type { TFunction } from 'i18next';

export type ChartMessage = {
    kind?: 'query' | 'options' | 'load-failed' | 'network' | 'request';
    reason: string;
};

// Panel-building errors and empty-reason local fallbacks carry a kind. Display transport and server diagnostics verbatim.
export const chartMessage = (message: ChartMessage | undefined, t: TFunction) => {
    if (!message) return undefined;
    const { kind, reason } = message;
    switch (kind) {
        case 'network': return t('line-chart.network-error.error', { reason });
        case 'request': return t('line-chart.request-failed.error', { reason });
        case 'query': return t('line-chart.query-error.error', { reason });
        case 'options': return t('line-chart.options-error.error', { reason });
        case 'load-failed': return t('line-chart.load-failed.error');
        default: return reason;
    }
};
