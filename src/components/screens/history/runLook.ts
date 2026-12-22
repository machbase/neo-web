import type { TFunction } from 'i18next';
import type { IconType } from 'react-icons';
import { LuCircleX, LuCodeXml, LuListTree } from 'react-icons/lu';
import type { QueryRun } from '@/api/repository/queryHistory';
import styles from './History.module.scss';

export type RunLook = 'sql' | 'plan' | 'cancelled' | 'failed';

/** A run's icon and the word under it. One that succeeded is only named by what it is. */
export const RUN_LOOKS: Readonly<Record<RunLook, { label: (t: TFunction) => string; Icon: IconType; className: string }>> = {
    sql: { label: () => 'SQL', Icon: LuCodeXml, className: styles.kindSql },
    plan: { label: (t) => t('workspace.history.plan.label'), Icon: LuListTree, className: styles.kindPlan },
    // the word stands under a 26px icon: the longer one runs into the SQL
    cancelled: { label: (t) => t('workspace.history.cancel-short.label'), Icon: LuCodeXml, className: styles.kindSql },
    failed: { label: (t) => t('workspace.history.failed.label'), Icon: LuCircleX, className: styles.kindFailed },
};

export const lookOf = (aRun: QueryRun): RunLook => (aRun.status !== 'completed' ? aRun.status : aRun.plan ? 'plan' : 'sql');
