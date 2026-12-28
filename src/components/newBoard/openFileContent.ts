import type { TFunction } from 'i18next';
import { loadTazBoard } from '@/components/tagAnalyzer/persistence/tazDocumentService';
import { classifyTazDocumentError, localizeTazDocumentError, type TazDocumentErrorInfo } from '@/components/tagAnalyzer/persistence/tazDocumentError';
import { isPlainObject } from '@/components/tagAnalyzer/objectGuards';
import { decodeDsh } from '@/features/tabs/codecs/dshCodec';
import { decodeWrk, toWorksheetDocument } from '@/features/tabs/codecs/wrkCodec';
import { isExperimentOn } from '@/hooks/useExperiment';
import { EDITABLE_TEXT_EXTENSIONS, LOCAL_UPLOAD_EXTENSIONS } from '@/features/tabs/core/fileCapabilities';
import { dashboardShapeError } from '@/utils/CheckDataCompatibility';

export const OPENABLE_EXTENSIONS = LOCAL_UPLOAD_EXTENSIONS.map(ext => ext.slice(1));
export const OPEN_FILE_ACCEPT = LOCAL_UPLOAD_EXTENSIONS.join(',');
export const TEXT_OPEN_EXTENSIONS = OPENABLE_EXTENSIONS.filter(ext => EDITABLE_TEXT_EXTENSIONS.some(kind => kind === ext));

/** Only the dashboard and its pre-repair baseline come from the file, even for legacy tab dumps. */
export const readDshContent = (raw: unknown) => {
    const { document, rawDashboardJson } = decodeDsh(raw);
    return { dashboard: document, savedCode: rawDashboardJson };
};

/**
 * Required-key check shared by the New tab ("Open a file") and the file explorer (loadBoardFromFile),
 * so both refuse the same broken boards. Returns an error message, or null when the shape is valid.
 */
export const validateBoardContent = (aExt: string, aParsed: unknown): string | null => {
    if (aExt === 'dsh') return dashboardShapeError(aParsed);
    if (aExt === 'wrk') {
        if (!Array.isArray((aParsed as any)?.data)) return 'Not a worksheet file: "data" is missing.';
        return null;
    }
    return null;
};

export type OpenedFileResult =
    | { ok: true; mode: 'replace'; board: Record<string, any> }
    | { ok: true; mode: 'merge'; fields: Record<string, any> }
    | {
          ok: false;
          error: string;
          code?: 'invalid-json' | 'dashboard-shape' | 'worksheet-shape' | 'unsupported-extension' | 'load-taz' | 'load-dsh' | 'load-wrk';
          detail?: string;
          invalidPanels?: boolean;
          tazError?: TazDocumentErrorInfo;
      };

export const boardContentError = (ext: string, parsed: unknown): Extract<OpenedFileResult, { ok: false }> | undefined => {
    const error = validateBoardContent(ext, parsed);
    if (!error) return;
    if (ext === 'wrk') return { ok: false, error, code: 'worksheet-shape' };
    return { ok: false, error, code: 'dashboard-shape', invalidPanels: isPlainObject(parsed) && isPlainObject(parsed.dashboard) };
};

const parseJson = (aText: string): { value: any } | { error: string | undefined } => {
    try {
        return { value: JSON.parse(aText) };
    } catch (aError) {
        return { error: aError instanceof Error ? aError.message : undefined };
    }
};

/**
 * Turn a locally opened file into tab content. Never throws.
 * - dsh/taz: a whole board that REPLACES the current tab (merging would keep the old tab's code/sheet).
 *   path stays '' so the first save goes through Save as instead of silently overwriting a server file.
 * - wrk/text: fields merged into the current tab.
 */
export const parseOpenedFile = (aExt: string, aText: string, aFileName: string, aId: string): OpenedFileResult => {
    if (TEXT_OPEN_EXTENSIONS.includes(aExt)) return { ok: true, mode: 'merge', fields: { name: aFileName, code: aText, type: aExt } };
    if (aExt !== 'dsh' && aExt !== 'taz' && aExt !== 'wrk') return { ok: false, error: `Cannot open .${aExt} files here.`, code: 'unsupported-extension', detail: aExt };

    const sParsed = parseJson(aText);
    if ('error' in sParsed) return { ok: false, error: sParsed.error ? `Invalid file: ${sParsed.error}` : 'Invalid file.', code: 'invalid-json', detail: sParsed.error };

    if (aExt === 'taz') {
        try {
            return { ok: true, mode: 'replace', board: loadTazBoard(sParsed.value, aId, aFileName, '') as any };
        } catch (aError) {
            const tazError = classifyTazDocumentError(aError);
            return aError instanceof Error ? { ok: false, error: aError.message, ...(tazError ? { tazError } : {}) } : { ok: false, error: 'Failed to load TAZ file.', code: 'load-taz' };
        }
    }

    const sShapeError = boardContentError(aExt, sParsed.value);
    if (sShapeError) return sShapeError;

    // Same repair the File Explorer applies (loadBoardFromFile) — opened raw, a board missing keys
    // such as `dashboard.timeRange` crashed on its first render (#1547). A panel it cannot repair is
    // kept as saved; only a board it cannot read at all is refused, as the File Explorer refuses it.
    if (aExt === 'dsh') {
        try {
            return { ok: true, mode: 'replace', board: { ...readDshContent(sParsed.value), id: aId, name: aFileName, type: 'dsh', path: '' } };
        } catch (aError) {
            return aError instanceof Error ? { ok: false, error: aError.message } : { ok: false, error: 'Failed to load DSH file.', code: 'load-dsh' };
        }
    }
    try {
        const sheet = toWorksheetDocument(decodeWrk(sParsed.value, { experimentEnabled: isExperimentOn() }));
        return { ok: true, mode: 'merge', fields: { name: aFileName, sheet, type: 'wrk' } };
    } catch (error) {
        return error instanceof Error ? { ok: false, error: error.message } : { ok: false, error: 'Failed to load WRK file.', code: 'load-wrk' };
    }
};

/** Translate only errors classified by this file parser; preserve other exception messages. */
export const localizeOpenFileError = (result: Extract<OpenedFileResult, { ok: false }>, t: TFunction): string => {
    if (result.tazError) return localizeTazDocumentError(result.tazError, t);
    if (result.code === 'invalid-json') return result.detail ? t('open-file-error.invalid-detail.error', { reason: result.detail }) : t('open-file-error.invalid.error');
    if (result.code === 'dashboard-shape') return t(result.invalidPanels ? 'open-file-error.panels.error' : 'open-file-error.dashboard.error');
    if (result.code === 'worksheet-shape') return t('open-file-error.worksheet.error');
    if (result.code === 'unsupported-extension') return t('open-file-error.unsupported-extension.error', { extension: result.detail });
    if (result.code === 'load-taz' || result.code === 'load-dsh' || result.code === 'load-wrk') {
        const extension = { 'load-taz': 'TAZ', 'load-dsh': 'DSH', 'load-wrk': 'WRK' }[result.code];
        return t('open-file-error.load-failed.error', { extension });
    }
    return result.error;
};
