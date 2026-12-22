import axios from 'axios';
import type { TFunction } from 'i18next';
import request from '@/api/core';
import { getRequestSession } from '@/api/core/requestSession';
import { isBlockedFileResult, isCancelledFileResult, isUncertainFileResult } from '@/api/repository/fileWriteQueue';
import { getFileRequestFailureDetails, isSuccessfulFileWrite } from '@/utils/fileRequestResult';
import { postFileList } from '@/api/repository/api';
import { getUserName } from '@/utils';
import { ensureFolderPath, readTargetDir, type LocalFolderError } from '@/utils/fileExistence';
import { localizeFileDecision } from '@/utils/localizeFileDecision';
import { buildFilesUrl } from '@/utils/filePath';

/**
 * New tab settings live as JSON files in a hidden folder of the server's file root. The file API
 * serves dot paths but leaves them out of every listing, so they never show up in the explorer,
 * and they follow the user to any browser. Writing into a folder that does not exist yet fails, with
 * a different error text per OS (#1572), so a failed save looks the folder up and creates it if missing.
 */
export const NEW_TAB_DIR = '/.neo-web/new-tab';

/** Login names go into file names, so keep them to characters every file system accepts. */
export const accountKey = () => String(getUserName() ?? 'unknown').toUpperCase().replace(/[^A-Z0-9_-]/g, '_');

export const layoutFileName = () => `layout.${accountKey()}.json`;
export const privateGroupsFileName = () => `groups.${accountKey()}.json`;
export const SHARED_GROUPS_FILE = 'groups.shared.json';

export type ReadResult<T> = { status: 'ok'; data: T } | { status: 'missing' } | { status: 'error'; reason: string; invalidJsonFile?: string; localUnknown?: boolean };

const isErrorResponse = (aResult: any) => !!aResult && typeof aResult === 'object' && 'status' in aResult && 'headers' in aResult && 'config' in aResult;
const nonBlank = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value : undefined;
const reasonOf = (aResult: any) =>
    nonBlank(aResult?.data?.reason) ?? nonBlank(aResult?.reason) ?? nonBlank(aResult?.message);
type NewTabFailure = { reason: string; cancelled?: boolean; localUnknown?: boolean; unconfirmed?: boolean; local?: LocalFolderError };
export const localizeNewTabFailure = (failure: NewTabFailure, t: TFunction) => {
    if (failure.unconfirmed) return t('new-tab-errors.unconfirmed.error');
    if (failure.localUnknown) return t('new-tab-errors.unknown.error');
    return localizeFileDecision({ status: 'failed', ...failure }, t);
};
const readFailure = (result: any) => {
    const reason = reasonOf(result);
    return { status: 'error' as const, reason: reason ?? 'Unknown error', ...(reason == null ? { localUnknown: true } : {}) };
};

export const readJsonFile = async <T = unknown>(aName: string): Promise<ReadResult<T>> => {
    const sResult: any = await request({ method: 'GET', url: buildFilesUrl(`${NEW_TAB_DIR}/${aName}`) });
    if (axios.isAxiosError(sResult)) return readFailure(sResult);
    if (isErrorResponse(sResult)) return sResult.status === 404 ? { status: 'missing' } : readFailure(sResult);
    if (typeof sResult === 'string') {
        try {
            return { status: 'ok', data: JSON.parse(sResult) as T };
        } catch {
            return { status: 'error', reason: `${aName} is not valid JSON.`, invalidJsonFile: aName };
        }
    }
    return { status: 'ok', data: sResult as T };
};

// A group move spans several reads and writes, all owned by the same login.
export const newTabWriteGuard = (account = accountKey()) => {
    const session = getRequestSession();
    return () => session === getRequestSession() && account === accountKey();
};

export const cancelledWrite = { ok: false, cancelled: true, reason: 'File operation cancelled.' } as const;
type WriteResult = { ok: true } | ({ ok: false } & NewTabFailure);

export const writeJsonFile = async (aName: string, aData: unknown): Promise<WriteResult> => {
    const current = newTabWriteGuard();
    const body = JSON.stringify(aData, null, 2);
    const write = async (allowMkdir: boolean): Promise<WriteResult> => {
        if (!current()) return cancelledWrite;
        const result = await postFileList(body, NEW_TAB_DIR, aName);
        const saved = isSuccessfulFileWrite(result);
        if (!current() || isCancelledFileResult(result)) return cancelledWrite;
        if (saved) return { ok: true };
        // Only the queue can identify a blocked write. A server can send the same reason.
        if (isBlockedFileResult(result)) return { ok: false, unconfirmed: true, reason: result.reason };

        // Reason text is diagnostic only. Even a readable response may lack a write acknowledgement.
        // Prefer specific nested `data.reason` over a generic or blank outer reason (matching read failures).
        const details = getFileRequestFailureDetails(result, 'Unknown error');
        const reason = reasonOf(result) ?? (details && !details.fallbackUsed ? nonBlank(details.reason) : undefined);
        const failure: WriteResult = reason
            ? { ok: false, reason: String(reason) }
            : { ok: false, reason: 'Unknown error', localUnknown: true };
        if (!allowMkdir || !details || isUncertainFileResult(result)) return failure;

        const directory = await readTargetDir(NEW_TAB_DIR, current);
        if (!current()) return cancelledWrite;
        if (!directory.ok || !directory.dir.missing) return failure;

        const ensured = await ensureFolderPath(NEW_TAB_DIR, current);
        if (!current()) return cancelledWrite;
        return ensured.ok ? write(false) : ensured;
    };
    return write(true);
};
