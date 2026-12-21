import type { ExternalError, Issue } from '@/utils/domainIssue';
import { ArrayValueError } from '@/utils/arrayValue';
import type { TFunction } from 'i18next';
import type en from '@/i18n/locales/en.json';

export type DataViewerLocalErrorKey = 'array-unavailable' | 'array-pending' | 'array-metadata-failed' | 'array-metadata-missing' | 'array-metadata-invalid' | 'array-metadata-decimal' | 'distance-invalid' | 'time-invalid' | 'no-anchor' | 'distance-required' | 'time-required' | 'distance-order' | 'time-order' | 'resolve-failed' | 'update-range-failed' | 'global-unavailable' | 'global-failed' | 'shift-failed' | 'array-invalid-timestamp' | 'array-invalid-identifier' | 'array-invalid-page' | 'array-invalid-selection' | 'array-invalid-index' | 'array-invalid-column' | 'array-invalid-boundary' | 'array-elements-failed' | 'array-boundary-failed' | 'json-data-failed' | 'load-tags-failed' | 'load-data-failed' | 'end-page-failed' | 'time-base-failed' | 'chart-data-failed';

/** An error created by the viewer, rather than supplied by the server. */
export class DataViewerLocalError extends Error {
    constructor(message: string, public readonly localKey: DataViewerLocalErrorKey) {
        super(message);
    }
}

export type ViewerIssue = Issue<DataViewerLocalErrorKey> | ExternalError;

export const viewerLocalError = (code: DataViewerLocalErrorKey): ViewerIssue => ({ code });

export function getViewerIssue(error: unknown, fallback: DataViewerLocalErrorKey): ViewerIssue {
    if (error instanceof DataViewerLocalError) return viewerLocalError(error.localKey);
    if (error instanceof ArrayValueError && error.code === 'invalid-response') return viewerLocalError(fallback);
    const message = typeof error === 'string' ? error
        : error && typeof error === 'object' && 'message' in error ? error.message : undefined;
    return typeof message === 'string' && message ? { kind: 'external', message } : viewerLocalError(fallback);
}

export function localizeViewerError(issue: ViewerIssue, t: TFunction): string {
    if ('kind' in issue) return issue.message;
    const { code } = issue;
    switch (code) {
        case 'json-data-failed': return t('json-detail.load-error.error');
        case 'array-invalid-identifier':
        case 'array-invalid-page':
        case 'array-invalid-selection':
        case 'array-invalid-index':
        case 'array-invalid-column':
        case 'array-invalid-boundary':
        case 'array-elements-failed':
        case 'array-boundary-failed': {
            const key: keyof (typeof en)['array-detail'] = code;
            return t(`array-detail.${key}.error`);
        }
        default: {
            const key: keyof (typeof en)['viewer-controls'] = code;
            return t(`viewer-controls.${key}.error`);
        }
    }
}
