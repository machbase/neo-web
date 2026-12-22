import type { TFunction } from 'i18next';
import type { WorksheetCellIssue, WorksheetCellValueKind } from './worksheetCell';

const localizeValueKind = (kind: WorksheetCellValueKind, t: TFunction): string => {
    switch (kind) {
        case 'null': return t('worksheet-page.type-null.label');
        case 'list': return t('worksheet-page.type-list.label');
        case 'object': return t('worksheet-page.type-object.label');
        case 'string': return t('worksheet-page.type-string.label');
        case 'number': return t('worksheet-page.type-number.label');
        case 'boolean': return t('worksheet-page.type-boolean.label');
        case 'undefined': return t('worksheet-page.type-undefined.label');
        case 'bigint': return t('worksheet-page.type-bigint.label');
        case 'symbol': return t('worksheet-page.type-symbol.label');
        case 'function': return t('worksheet-page.type-function.label');
    }
};

export const localizeWorksheetCellIssue = (issue: WorksheetCellIssue | undefined, t: TFunction): string | undefined => {
    if (!issue) return undefined;
    const value = localizeValueKind(issue.valueKind, t);
    return issue.code === 'invalid-cell'
        ? t('worksheet-page.invalid-cell.label', { value })
        : t('worksheet-page.invalid-content.label', { value });
};
