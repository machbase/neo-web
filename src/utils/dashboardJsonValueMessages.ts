import type { TFunction } from 'i18next';
import type en from '@/i18n/locales/en.json';
import type { JsonPathIssue } from './dashboardJsonValue';

export function localizeJsonPathIssue(issue: JsonPathIssue, t: TFunction): string {
    const key: keyof (typeof en)['json-picker'] = issue.code;
    return t(`json-picker.${key}.error`, issue.params);
}
