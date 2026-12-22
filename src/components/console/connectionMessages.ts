import type { TFunction } from 'i18next';

// Only local entries can carry this symbol. A server message may have exactly
// the same text as a fallback, or even a field named "key".
const localMessage = Symbol('local console message');
type ConnectionStatus = 'connected' | 'lost';
type ErrorKey = 'tql-ui.error.label' | 'worksheet-result.error.message' | 'file-explorer-errors.delete-failed.error';
type FileOperationKey = 'file-explorer-errors.unconfirmed.error' | 'file-explorer-errors.cancelled.error';
type MessageKey = `connection-status.${ConnectionStatus}.message` | ErrorKey;

const FALLBACK_MESSAGES: Record<MessageKey, string> = {
    'connection-status.connected.message': 'Connected',
    'connection-status.lost.message': 'Connection lost',
    'tql-ui.error.label': 'Error',
    'worksheet-result.error.message': 'Error',
    'file-explorer-errors.delete-failed.error': 'Failed to delete.',
};

export const createConnectionLog = (status: ConnectionStatus, timestamp: number) => {
    const key: MessageKey = `connection-status.${status}.message`;
    return {
        timestamp, level: '', task: '',
        message: FALLBACK_MESSAGES[key],
        [localMessage]: key,
    };
};

export const createErrorLog = (reason: string | undefined, key: ErrorKey) => ({
    timestamp: Date.now(), level: 'ERROR', task: '',
    message: reason || FALLBACK_MESSAGES[key],
    [localMessage]: reason ? undefined : key,
});

export const createFileOperationLog = (key: FileOperationKey, message: string) => ({
    timestamp: Date.now(), level: 'ERROR', task: '', message, [localMessage]: key,
});

export const consoleMessage = (entry: { message: string; [localMessage]?: MessageKey | FileOperationKey }, t: TFunction) => {
    switch (entry[localMessage]) {
        case 'connection-status.connected.message': return t('connection-status.connected.message');
        case 'connection-status.lost.message': return t('connection-status.lost.message');
        case 'tql-ui.error.label': return t('tql-ui.error.label');
        case 'worksheet-result.error.message': return t('worksheet-result.error.message');
        case 'file-explorer-errors.cancelled.error': return t('file-explorer-errors.cancelled.error');
        case 'file-explorer-errors.unconfirmed.error': return t('file-explorer-errors.unconfirmed.error');
        case 'file-explorer-errors.delete-failed.error': return t('file-explorer-errors.delete-failed.error');
        default: return entry.message;
    }
};
