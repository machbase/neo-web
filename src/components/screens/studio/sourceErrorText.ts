import { SourceError } from '@/api/repository/studio';
import type { StatementError } from '@/api/repository/sysTable';
import i18n from '@/i18n';

/** Why a source could not be read: in the reader's words when it is told by its kind, or as the server put it. */
export const sourceErrorText = (aError: StatementError): string => {
    if (aError instanceof SourceError) return i18n.t(`workspace.studio.source-${aError.issue}.error`, { column: aError.column });
    return aError.reason || i18n.t('workspace.no-response.error');
};
