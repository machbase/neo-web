import type { TFunction } from 'i18next';
import type { SetupFailure } from '@/api/repository/sysTableSetup';

export const countText = ({ columns, indexes }: { columns: number; indexes: number }, t: TFunction) => {
    const sColumns = t('workspace.setup.columns.label', { count: columns });
    const sIndexes = t('workspace.setup.indexes-count.label', { count: indexes });
    return columns && indexes ? t('workspace.setup.both.label', { columns: sColumns, indexes: sIndexes }) : columns ? sColumns : sIndexes;
};

/** Why a step stopped. */
export const setupFailureText = ({ cause, reason, problem }: SetupFailure, t: TFunction) => {
    if (cause === 'unanswered') return t('workspace.setup.lost.error');
    if (!problem) return reason;
    if (typeof problem === 'object') return t('workspace.setup.mismatch.error', { count: problem.columns + problem.indexes, parts: countText(problem, t) });
    if (problem === 'no-response') return t('workspace.no-response.error');
    return t(`workspace.setup.${problem}.error`);
};
