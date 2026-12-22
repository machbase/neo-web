import type { ExternalError } from '@/utils/domainIssue';
import type { TFunction } from 'i18next';
import {
    SeriesSchemaError,
    SeriesRangeLocalError,
    SeriesMetadataLocalError,
    type SeriesSchemaErrorInfo,
    type SeriesRangeErrorInfo,
    type SeriesMetadataErrorInfo,
} from './api/seriesSchemaError';
import { localizeSeriesError } from './format/localizeSeriesError';
import { TableMetadataLocalError } from './api/tableMetadataApi';

export type SeriesIssue = ExternalError | {
    kind: 'series';
    prefix?: string;
} & ({ local: SeriesSchemaErrorInfo } | { rangeLocal: SeriesRangeErrorInfo } | { metadataLocal: SeriesMetadataErrorInfo });

/** Keep the failure as plain data until the component renders it or emits a notice. */
export function getSeriesIssue(error: unknown): SeriesIssue | undefined {
    if (error instanceof SeriesSchemaError) return { kind: 'series', local: error.local, prefix: error.prefix };
    if (error instanceof SeriesRangeLocalError) return { kind: 'series', rangeLocal: error.rangeLocal, prefix: error.prefix };
    if (error instanceof SeriesMetadataLocalError) return { kind: 'series', metadataLocal: error.metadataLocal, prefix: error.prefix };
    if (error instanceof TableMetadataLocalError) return { kind: 'series', metadataLocal: { key: error.key, status: error.status } };
    const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
    return message ? { kind: 'external', message } : undefined;
}

export function localizeSeriesIssue(issue: SeriesIssue, t: TFunction): string {
    return issue.kind === 'external' ? issue.message : localizeSeriesError({ ...issue, message: '' }, t);
}
