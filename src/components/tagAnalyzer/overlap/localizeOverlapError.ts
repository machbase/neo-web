import type { TFunction } from 'i18next';
import { localizePanelSeriesRequestError } from '../panel/series/panelSeriesRequest';
import type { OverlapLoadError } from './useOverlapData';

export function localizeOverlapLoadError(error: OverlapLoadError, t: TFunction): string {
    switch (error.kind) {
        case 'request':
            return localizePanelSeriesRequestError(error.error, t, t('overlap.load-error.error'));
        case 'message':
            return error.message;
        case 'default':
            return t('overlap.load-error.error');
    }
}
