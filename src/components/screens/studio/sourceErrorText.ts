import type { TFunction } from 'i18next';
import { formatOfFile } from '@/api/repository/stages';
import { isFileSource, SourceError, type StudioSource } from '@/api/repository/studio';
import { NoAnswerError, type StatementError } from '@/api/repository/sysTable';
import i18n from '@/i18n';

/** Why a source could not be read: in the reader's words when it is told by its kind, or as the server put it. */
export const sourceErrorText = (aError: StatementError, aT: TFunction = i18n.t.bind(i18n)): string => {
    if (aError instanceof SourceError) return aT(`workspace.studio.source-${aError.issue}.error`, { column: aError.column });
    // what the browser says of a request without an answer is in no language of the screen's
    if (aError instanceof NoAnswerError) return aT('workspace.no-response.error');
    return aError.reason || aT('workspace.no-response.error');
};

/** The same of a known source: what the server says of a file it cannot read is told after what can be done about it, as in Stages. */
export const sourceErrorWords = (aError: StatementError, aT: TFunction, aSource: StudioSource): { text: string; reason?: string } => {
    const sText = sourceErrorText(aError, aT);
    const sIsServers = !(aError instanceof SourceError) && !(aError instanceof NoAnswerError) && !!aError.reason;
    if (!isFileSource(aSource) || !sIsServers) return { text: sText };
    return { text: aT('workspace.stages.file.refused.hint', { format: formatOfFile(aSource.path) }), reason: sText };
};
