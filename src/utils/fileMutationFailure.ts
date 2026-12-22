import type { TFunction } from 'i18next';
import { isBlockedFileResult, isCancelledFileResult } from '@/api/repository/fileWriteQueue';
import { getFileRequestFailureDetails } from './fileRequestResult';

export type FileMutationFailure =
    | { kind: 'unconfirmed' }
    | { kind: 'cancelled' }
    | { kind: 'fallback' }
    | { kind: 'raw'; message: string };

// Keep the original queue result until we have checked its identity. A server
// can send the very same fields and reason. The queue itself uses fileRequestResult.
export const getFileMutationFailure = (result: unknown): FileMutationFailure | null => {
    if (isBlockedFileResult(result)) return { kind: 'unconfirmed' };
    if (isCancelledFileResult(result)) return { kind: 'cancelled' };
    const failure = getFileRequestFailureDetails(result);
    if (!failure) return null;
    return failure.fallbackUsed ? { kind: 'fallback' } : { kind: 'raw', message: failure.reason };
};

export const fileMutationMessage = (failure: FileMutationFailure, t: TFunction, fallback: string) => {
    if (failure.kind === 'unconfirmed') return t('file-explorer-errors.unconfirmed.error');
    if (failure.kind === 'cancelled') return t('file-explorer-errors.cancelled.error');
    return failure.kind === 'raw' ? failure.message : fallback;
};
