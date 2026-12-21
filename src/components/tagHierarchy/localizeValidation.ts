import type { TFunction } from 'i18next';
import type en from '@/i18n/locales/en.json';
import type { HierarchyValidationIssue } from '@/api/repository/tagHierarchy';

export function localizeValidation(issue: HierarchyValidationIssue, t: TFunction): string {
    const key: keyof (typeof en)['hierarchy-validation'] = issue.code;
    return t(`hierarchy-validation.${key}.error`, issue.params);
}
