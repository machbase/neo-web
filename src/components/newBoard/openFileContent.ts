import { loadTazBoard } from '@/components/tagAnalyzer/persistence/tazDocumentService';
import { CheckDataCompatibility, dashboardShapeError } from '@/utils/CheckDataCompatibility';

export const TEXT_OPEN_EXTENSIONS = ['sql', 'tql', 'json', 'csv', 'md', 'txt'];

/** Every extension "Open a file" can open — the file picker `accept` is built from this so it never greys out a supported file. */
const IMPORT_EXTENSIONS = ['csv', 'tsv', 'json', 'jsonl', 'ndjson'];
export const DOCUMENT_EXTENSIONS = ['wrk', 'taz', 'dsh', ...TEXT_OPEN_EXTENSIONS];
export const OPENABLE_EXTENSIONS = [...new Set([...DOCUMENT_EXTENSIONS, ...IMPORT_EXTENSIONS])];
export const isImportFile = (name: string) => IMPORT_EXTENSIONS.includes(name.slice(name.lastIndexOf('.') + 1).toLowerCase());
export const OPEN_FILE_ACCEPT = OPENABLE_EXTENSIONS.map((aExt) => '.' + aExt).join(',');
export const IMPORT_FILE_ACCEPT = IMPORT_EXTENSIONS.map((aExt) => '.' + aExt).join(',');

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
    | { ok: false; error: string };

const parseJson = (aText: string): { value: any } | { error: string } => {
    try {
        return { value: JSON.parse(aText) };
    } catch (aError) {
        return { error: aError instanceof Error ? `Invalid file: ${aError.message}` : 'Invalid file.' };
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
    if (aExt !== 'dsh' && aExt !== 'taz' && aExt !== 'wrk') return { ok: false, error: `Cannot open .${aExt} files here.` };

    const sParsed = parseJson(aText);
    if ('error' in sParsed) return { ok: false, error: sParsed.error };

    if (aExt === 'taz') {
        try {
            return { ok: true, mode: 'replace', board: loadTazBoard(sParsed.value, aId, aFileName, '') as any };
        } catch (aError) {
            return { ok: false, error: aError instanceof Error ? aError.message : 'Failed to load TAZ file.' };
        }
    }

    const sShapeError = validateBoardContent(aExt, sParsed.value);
    if (sShapeError) return { ok: false, error: sShapeError };

    // Same repair the File Explorer applies (loadBoardFromFile) — opened raw, a board missing keys
    // such as `dashboard.timeRange` crashed on its first render (#1547). A panel it cannot repair is
    // kept as saved; only a board it cannot read at all is refused, as the File Explorer refuses it.
    if (aExt === 'dsh') {
        try {
            return { ok: true, mode: 'replace', board: { ...CheckDataCompatibility(aText, 'dsh'), id: aId, name: aFileName, type: 'dsh', path: '' } };
        } catch (aError) {
            return { ok: false, error: aError instanceof Error ? aError.message : 'Failed to load DSH file.' };
        }
    }
    return { ok: true, mode: 'merge', fields: { name: aFileName, sheet: sParsed.value.data, type: 'wrk' } };
};
