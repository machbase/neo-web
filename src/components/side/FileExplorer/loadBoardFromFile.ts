import type en from '@/i18n/locales/en.json';
import { classifyTazDocumentError, localizeTazDocumentError, type TazDocumentErrorInfo } from '@/components/tagAnalyzer/persistence/tazDocumentError';
import { isPlainObject } from '@/components/tagAnalyzer/objectGuards';
import { getFileResponseBody } from '@/utils/fileRequestResult';
import { observeFileAccess } from '@/utils/fileTargetInspection';
import { getRequestSession } from '@/api/core/requestSession';
import type { TFunction } from 'i18next';
import axios from 'axios';
import { getFiles } from '@/api/repository/fileTree';
import { getId, isImage, extractionExtension } from '@/utils';
import { useExperiment } from '@/hooks/useExperiment';
import { decodeWrk, toWorksheetDocument } from '@/features/tabs/codecs/wrkCodec';
import { decodeImage, decodeText, decodeUnknown } from '@/features/tabs/codecs/textCodec';
import { loadTazBoard } from '@/components/tagAnalyzer/persistence/tazDocumentService';
import { readDshContent, validateBoardContent } from '@/components/newBoard/openFileContent';
import { ConsistentFileReader, readFileConsistently, captureFileObservation, isBlockedFileResult, isCancelledFileResult, type FileObservation } from '@/api/repository/fileWriteQueue';

const hasOwn = (aValue: unknown, aKey: string) => typeof aValue === 'object' && aValue !== null && Object.prototype.hasOwnProperty.call(aValue, aKey);

// `transport` marks a request that never got a server answer. The request layer resolves (never
// rejects) and does NOT toast a network failure, so callers must report it themselves.
// `invalid` marks a file that exists but whose content is corrupt or not a board of its type, so
// callers can tell it apart from a missing file (keep it in Recent, say it is damaged).
type LoadBoardErrorCode = 'dashboard-shape' | 'worksheet-shape' | 'open-failed' | 'unconfirmed' | 'unknown-error' | 'file-load-failed' | 'invalid-json';
export type LoadBoardError = {
    error: string;
    transport?: boolean;
    invalid?: boolean;
    blocked?: boolean;
    cancelled?: boolean;
    code?: LoadBoardErrorCode;
    extension?: string;
    invalidPanels?: boolean;
    tazError?: TazDocumentErrorInfo;
};
export type LoadBoardResult = { board: any; observation: FileObservation; error?: undefined } | ({ board?: undefined } & LoadBoardError);

// Only classify local decoding failures. A server may return the very same text.
// Reuse the New tab's validation on failure without parsing successful files twice.
function invalidBoard(error: unknown, extension: 'wrk' | 'dsh' | 'taz', raw: unknown): LoadBoardError {
    if (!(error instanceof Error)) {
        const type = extension.toUpperCase();
        return { error: `Failed to load ${type} file.`, invalid: true, code: 'file-load-failed', extension: type };
    }
    const failure = { error: error.message, invalid: true };
    if (error instanceof SyntaxError) {
        return { ...failure, code: 'invalid-json' };
    }
    if (extension === 'taz') {
        const tazError = classifyTazDocumentError(error);
        return tazError ? { ...failure, tazError } : failure;
    }
    let parsed: unknown;
    try {
        parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
        return failure;
    }
    if (!validateBoardContent(extension, parsed)) return failure;
    if (extension === 'wrk') return { ...failure, code: 'worksheet-shape' };
    return { ...failure, code: 'dashboard-shape', invalidPanels: isPlainObject(parsed) && isPlainObject(parsed.dashboard) };
}

/**
 * Read a saved file and turn it into a tab (board) the way the file explorer opens it.
 *
 * Shared by the explorer and the New tab's recent list so both open every extension identically.
 * `aFile.path` is the directory with its trailing slash; the real `aFile.name` owns the format.
 * An optional ID may be a tree path or an editor UUID and must not choose the format.
 */
export const loadBoardFromFile = async (aFile: { name: string; path: string; id?: string }, aBoardId: string = getId(), read: ConsistentFileReader = readFileConsistently): Promise<LoadBoardResult> => {
    // File metadata may carry either a tree path or an editor UUID as its ID.
    // The real filename owns the format for every caller, including readback.
    const sId = aFile.name;
    // As stored: the tab shows and saves the file's own text, never a re-serialized copy of it.
    const filePath = aFile.path + aFile.name;
    const session = getRequestSession();
    await observeFileAccess(filePath, () => session === getRequestSession());
    if (session !== getRequestSession()) return {error: 'File lookup cancelled.', blocked: true};
    let observation!: FileObservation;
    const sContentResult: any = await read(filePath, async () => {
        const result = await getFiles(filePath, {rawText: true});
        observation = captureFileObservation(); return result;
    });
    const sFileExtension = extractionExtension(sId);
    if (axios.isAxiosError(sContentResult)) return sContentResult.message
        ? { error: sContentResult.message, transport: true }
        : { error: 'Failed to open the file.', transport: true, code: 'open-failed' };
    // A server response can have the same fields and reason as a local queue result.
    if (isCancelledFileResult(sContentResult)) return { error: sContentResult.reason, blocked: true, cancelled: true };
    if (isBlockedFileResult(sContentResult)) return { error: sContentResult.reason, blocked: true, code: 'unconfirmed' };
    if (hasOwn(sContentResult, 'headers') || hasOwn(sContentResult, 'reason') || hasOwn(sContentResult?.data, 'reason')) {
        const reason = sContentResult.reason ?? getFileResponseBody(sContentResult)?.reason;
        const empty = reason == null || (typeof reason === 'string' && !reason.trim());
        return empty ? { error: 'Unknown error', code: 'unknown-error', blocked: false } : { error: reason, blocked: false };
    }

    let sTmpBoard: any = { id: aBoardId, name: aFile.name, type: sFileExtension, path: aFile.path, savedCode: sContentResult, code: '' };
    if (sFileExtension === 'wrk') {
        try {
            const { getExperiment } = useExperiment();
            const sCells = toWorksheetDocument(decodeWrk(sContentResult, { experimentEnabled: getExperiment() }));
            sTmpBoard.sheet = sCells;
            sTmpBoard.savedCode = JSON.stringify(sCells);
        } catch (error) {
            return invalidBoard(error, sFileExtension, sContentResult);
        }
    } else if (sFileExtension === 'dsh') {
        try {
            sTmpBoard = { ...sTmpBoard, ...readDshContent(sContentResult) };
        } catch (error) {
            return invalidBoard(error, sFileExtension, sContentResult);
        }
    } else if (sFileExtension === 'taz') {
        try {
            const sParsedTaz = typeof sContentResult === 'string' ? JSON.parse(sContentResult) : sContentResult;
            sTmpBoard = loadTazBoard(sParsedTaz, aBoardId, aFile.name, aFile.path);
        } catch (error) {
            return invalidBoard(error, sFileExtension, sContentResult);
        }
    } else if (isImage(sId)) {
        const base64 = decodeImage(sContentResult);
        sTmpBoard = {
            ...sTmpBoard,
            code: base64,
            savedCode: base64,
            type: extractionExtension(sId),
        };
    } else {
        const sDecoded = typeof sContentResult === 'string' ? decodeText(sContentResult) : decodeUnknown(sContentResult);
        sTmpBoard.code = sDecoded;
        sTmpBoard.savedCode = sDecoded;
    }

    return { board: sTmpBoard, observation };
};

/** Reconcile confirmed file snapshots without replacing any current editor. */
export const readBoardSnapshots = async (paths: Iterable<string>, context: {read: ConsistentFileReader; isCurrent: () => boolean}, onRead: (board: any, observation: FileObservation) => void): Promise<void> => {
    for (const path of new Set(paths)) {
        if (!context.isCurrent()) return;
        const separator = path.lastIndexOf('/');
        const loaded = await loadBoardFromFile({path: path.slice(0, separator + 1), name: path.slice(separator + 1)}, undefined, context.read);
        if (!context.isCurrent()) return;
        if (loaded.error === undefined) onRead(loaded.board, loaded.observation);
    }
};

const loadKeys: Record<LoadBoardErrorCode, keyof (typeof en)['open-file-error']> = {
    'dashboard-shape': 'dashboard',
    'worksheet-shape': 'worksheet',
    'unknown-error': 'unknown',
    'open-failed': 'open-failed',
    unconfirmed: 'unconfirmed',
    'file-load-failed': 'load-failed',
    'invalid-json': 'invalid-detail',
};

export const localizeLoadedBoardError = (result: LoadBoardError, t: TFunction) => {
    if (result.cancelled) return t('file-explorer-errors.cancelled.error');
    if (result.invalidPanels) return t('dashboard-view.damaged-file.error');
    if (result.tazError) return localizeTazDocumentError(result.tazError, t);
    return result.code ? t(`open-file-error.${loadKeys[result.code]}.error`, { extension: result.extension, reason: result.error }) : result.error;
};
