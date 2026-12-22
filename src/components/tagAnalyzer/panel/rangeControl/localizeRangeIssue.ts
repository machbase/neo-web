import type { TFunction } from 'i18next';
import { localizeSeriesIssue } from '../../seriesIssue';
import type { RangeIssue } from './rangeRuntime';

export function localizeRangeIssue(issue: RangeIssue, t: TFunction): string {
    if ('kind' in issue) return localizeSeriesIssue(issue, t);
    switch (issue.code) {
        case 'board': return t('panel-range-error.board.error');
        case 'global': return t('panel-range-error.global.error');
        case 'load': return t('panel-range-error.load.error');
    }
}
