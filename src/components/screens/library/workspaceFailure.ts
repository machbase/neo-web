import type { TFunction } from 'i18next';
import type { WorkspaceFailure } from '@/api/repository/workspaceDocs';
import { setupFailureText } from '../setup/setupText';

/** Never classify server text by its wording. Only the repository knows which reasons it generated. */
export const workspaceFailureText = (failure: WorkspaceFailure, t: TFunction): string => {
    if (failure.code === 'too-large') return t('workspace.library.too-large.error');
    if (failure.code === 'name-too-long') return t('workspace.library.name-long.error');
    if (failure.code === 'version-expired') return t('workspace.library.version-expired.error');
    if (failure.code === 'no-workspaces') return t('workspace.library.workspace.unavailable.error');
    if (failure.code === 'no-response') return t('workspace.no-response.error');
    if (failure.setup) return setupFailureText(failure.setup.failure, t);
    if (failure.cause === 'missing') return t('workspace.library.missing.body');
    if (failure.cause === 'conflict') return t('workspace.library.conflict.body');
    return failure.reason;
};
