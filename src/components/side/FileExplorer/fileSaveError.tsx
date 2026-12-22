import { Toast } from '@/design-system/components';
import i18n from '@/i18n';
import { LiveText } from '@/i18n/LiveText';
import type { FileSaveErrorCode } from '@/utils/boardFileSave';

export const fileSaveErrorKeys = {
    'request-failed': 'file-save.request-failed.error',
    'save-failed': 'file-save.save-failed.error',
    unconfirmed: 'file-save.unconfirmed.error',
    cancelled: 'file-explorer-errors.cancelled.error',
} as const satisfies Record<FileSaveErrorCode, string>;

export function showFileSaveError(code: FileSaveErrorCode) {
    const key = fileSaveErrorKeys[code];
    Toast.error(i18n.t(key), { content: <LiveText render={t => t(key)} /> });
}
