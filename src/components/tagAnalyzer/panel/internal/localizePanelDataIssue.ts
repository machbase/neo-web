import type { TFunction } from 'i18next';
import { localizeSeriesError } from '../../format/localizeSeriesError';
import { localizeRangeIssue } from '../rangeControl/localizeRangeIssue';
import { localizePanelSeriesRequestError } from '../series/panelSeriesRequest';
import type { PanelDataError, PanelDataIssue } from './panelData';

export function localizePanelDataError(error: PanelDataError, t: TFunction): string {
    switch (error.kind) {
        case 'range':
            return localizeRangeIssue(error.issue, t);
        case 'request':
            return localizePanelSeriesRequestError(
                error.error,
                t,
                error.target === 'main'
                    ? t('panel-request-error.load-main.error')
                    : t('panel-request-error.load-navigator.error'),
            );
        case 'load':
            return error.message
                ?? (error.target === 'main'
                    ? t('panel-request-error.load-main.error')
                    : t('panel-request-error.load-navigator.error'));
        case 'series':
            return [...new Set(error.errors.map((item) => localizeSeriesError(item, t)))].join(' ');
    }
}

export function localizePanelDataIssue(
    issue: PanelDataIssue | undefined,
    t: TFunction,
): string | undefined {
    if (!issue) return undefined;
    if (issue.kind === 'error') return localizePanelDataError(issue.error, t);
    return t(issue.kind === 'noData' ? 'panel-ui.no-data.label' : 'panel-ui.some-unavailable.error');
}
