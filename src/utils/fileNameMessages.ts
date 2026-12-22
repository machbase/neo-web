import type en from '@/i18n/locales/en.json';
import type { TFunction } from 'i18next';
import type { NameFromUrl, NameIssue, NameVerdict } from './fileName';

const keys: Record<NameIssue, keyof (typeof en)['file-name-error']> = {
    empty: 'empty',
    'single-line': 'single-line',
    'leading-dot': 'leading-dot',
    'invalid-chars': 'invalid-chars',
    'missing-extension': 'missing-extension',
    'missing-base': 'missing-base',
    'unsupported-extension': 'unsupported-extension',
    'wrong-extension': 'wrong-extension',
    'path-empty': 'path-empty',
    'empty-folder': 'empty-folder',
    'dot-segment': 'dot-segment',
};

export const nameVerdictError = (result: Extract<NameVerdict, { ok: false }>, t: TFunction): string => {
    const name = result.subject ?? '';
    const extension = result.issue === 'wrong-extension' ? result.expectedExt : name.slice(name.lastIndexOf('.') + 1);
    return t(`file-name-error.${keys[result.issue]}.error`, { name, extension });
};

export const urlFileNameError = (result: Extract<NameFromUrl, { ok: false }>, t: TFunction, kind: 'file' | 'folder' = 'file'): string => {
    const reason = nameVerdictError({ ...result, subject: result.name }, t);
    return t(kind === 'folder' ? 'file-name-error.url-folder.error' : 'file-name-error.url-file.error', { name: result.name, reason });
};
