import type { TFunction } from 'i18next';
import type en from '@/i18n/locales/en.json';
import type { BridgeIssue } from './adapters';
import { localizeSeriesIssue } from '../seriesIssue';

export function localizeBridgeError(issue: BridgeIssue, t: TFunction): string {
    if ('kind' in issue) return localizeSeriesIssue(issue, t);
    const key: keyof (typeof en)['tag-bridge'] = issue.code;
    return t(`tag-bridge.${key}.error`, issue.params);
}
