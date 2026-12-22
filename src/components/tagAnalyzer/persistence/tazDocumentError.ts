import type en from '@/i18n/locales/en.json';
import type { TFunction } from 'i18next';

export type TazDocumentErrorInfo = { key: 'board' | 'panels' | 'version' | 'range'; value?: string };

export class TazDocumentError extends Error {
    constructor(message: string, readonly info: TazDocumentErrorInfo) { super(message); }
}

export function classifyTazDocumentError(error: unknown): TazDocumentErrorInfo | undefined {
    return error instanceof TazDocumentError ? error.info : undefined;
}

export const localizeTazDocumentError = (info: TazDocumentErrorInfo, t: TFunction): string => {
    const key: keyof (typeof en)['taz-document-error'] = info.key;
    return t(`taz-document-error.${key}.error`, { value: info.value });
};

export function localizeCaughtTazError(error: unknown, t: TFunction, fallback: string): string {
    const info = classifyTazDocumentError(error);
    return info ? localizeTazDocumentError(info, t) : error instanceof Error ? error.message : fallback;
}
