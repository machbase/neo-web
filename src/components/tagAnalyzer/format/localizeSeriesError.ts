import { localizeJsonPathIssue } from '@/utils/dashboardJsonValueMessages';
import type en from '@/i18n/locales/en.json';
import type { TFunction } from 'i18next';
import type { SeriesErrorDetails } from '../api/seriesSchemaError';

export function localizeSeriesError(error: SeriesErrorDetails, t: TFunction): string {
    const { prefix = '', local, metadataLocal, rangeLocal, queryLocal } = error;
    if (local) {
        if (local.key === 'json-path') return prefix + localizeJsonPathIssue(local.issue, t);
        const key: keyof (typeof en)['tag-series-schema'] = local.key;
        if (key === 'invalid-identifier') {
            const label: keyof (typeof en)['tag-series-identifier'] = local.label ?? 'identifier';
            return prefix + t('tag-series-schema.invalid-identifier.error', { label: t(`tag-series-identifier.${label}.label`), identifier: local.identifier });
        }
        return prefix + t(`tag-series-schema.${key}.error`, { column: local.column });
    }
    if (metadataLocal) {
        const key: keyof (typeof en)['series-editor'] = metadataLocal.key;
        return prefix + t(`series-editor.${key}.error`, { status: metadataLocal.status });
    }
    if (rangeLocal) {
        const key: keyof (typeof en)['tag-series-range'] = rangeLocal.key;
        return prefix + t(`tag-series-range.${key}.error`, { status: rangeLocal.status });
    }
    if (queryLocal) {
        const key: keyof (typeof en)['tag-series-query'] = queryLocal.key;
        return prefix + t(`tag-series-query.${key}.error`, { status: queryLocal.status });
    }
    return error.message;
}
