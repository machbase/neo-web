import type en from '@/i18n/locales/en.json';
import type { FileConflict, LocalFolderError } from './fileExistence';
import type { TFunction } from 'i18next';

type ConflictKey = `file-conflict.${keyof (typeof en)['file-conflict']}.error` | `reference-install.${keyof (typeof en)['reference-install']}.message`;
const conflictKeys: Record<FileConflict['kind'], ConflictKey> = {
    folder: 'file-conflict.folder.error',
    file: 'reference-install.file-exists.message',
    exists: 'file-conflict.exists.error',
};
const folderKeys: Record<LocalFolderError['kind'], keyof (typeof en)['file-conflict']> = {
    'not-folder': 'not-folder',
    'missing-folder': 'missing-folder',
    'missing-parent': 'missing-parent',
    'lookup-failed': 'lookup-failed',
    'create-failed': 'create-failed',
    'identify-folder-failed': 'identify-folder-failed',
    'identify-file-failed': 'identify-file-failed',
};

/** Server reasons are opaque, even when they look like our own messages. */
export const localizeFileDecision = (decision: { status: string; reason: string; local?: LocalFolderError; conflict?: FileConflict }, t: TFunction): string => {
    if (decision.local) return t(`file-conflict.${folderKeys[decision.local.kind]}.error`, { path: decision.local.path });
    if (decision.conflict) return t(conflictKeys[decision.conflict.kind], { name: decision.conflict.name });
    return decision.reason;
};
