import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import type { IconType } from 'react-icons';
import { LuCircleCheck, LuCircleMinus, LuCircleX, LuLoaderCircle, LuTriangleAlert } from 'react-icons/lu';
import { listImportJobs, recordsImportJobs, SILENT_MS, type ImportJob, type ImportJobFilter, type ImportJobStatus } from '@/api/repository/importJobs';
import type { CatalogTable } from '@/api/repository/catalog';
import { StatementError } from '@/api/repository/sysTable';
import type { ScreenKind } from '@/features/tabs/core/screens';
import { useActiveTabKind } from '@/features/tabs/runtime';
import type { StageFileRef } from '@/recoil/stages';
import { useShortTime } from '@/utils/shortTime';
import { useRead } from '../catalog/useRead';
import { useFileActions } from './useFileActions';
import styles from './Stages.module.scss';

// The latest load of a file, or into a table (#1610): how it ended and when, with the way to Load history.

const LOOKS: Readonly<Record<ImportJobStatus, { label: (t: TFunction) => string; Icon: IconType; className: string }>> = {
    running: { label: (t) => t('workspace.stages.last-load.running.label'), Icon: LuLoaderCircle, className: styles.running },
    stopping: { label: (t) => t('workspace.stages.last-load.stopping.label'), Icon: LuLoaderCircle, className: styles.running },
    completed: { label: (t) => t('workspace.stages.last-load.completed.label'), Icon: LuCircleCheck, className: styles.completed },
    partial: { label: (t) => t('workspace.stages.last-load.partial.label'), Icon: LuTriangleAlert, className: styles.warning },
    review: { label: (t) => t('workspace.stages.last-load.review.label'), Icon: LuTriangleAlert, className: styles.warning },
    failed: { label: (t) => t('workspace.stages.last-load.failed.label'), Icon: LuCircleX, className: styles.failed },
    cancelled: { label: (t) => t('workspace.stages.last-load.cancelled.label'), Icon: LuCircleMinus, className: styles.stopped },
};
const isGoing = ({ status, updatedAt }: ImportJob) => (status === 'running' || status === 'stopping') && Date.now() - updatedAt < SILENT_MS;
/** One whose page went away is no longer going on, whatever its row says. */
const lookOf = (aJob: ImportJob) => LOOKS[(aJob.status === 'running' || aJob.status === 'stopping') && !isGoing(aJob) ? 'review' : aJob.status];

const REREAD_MS = 5000;

/** The newest load that matches; read again each time the screen is come back to, and while the load goes on. Null when there is none. */
export const useLastLoad = (aScreen: ScreenKind, aFilter: ImportJobFilter, aMatches: (aJob: ImportJob) => boolean = () => true) => {
    const sIsActive = useActiveTabKind() === aScreen;
    const [sTimes, setTimes] = useState(0);
    const sWasActive = useRef(sIsActive);
    useEffect(() => {
        if (sIsActive && !sWasActive.current) setTimes((aTimes) => aTimes + 1);
        sWasActive.current = sIsActive;
    }, [sIsActive]);
    const sKey = JSON.stringify(aFilter);
    const { data, error, reload } = useRead(recordsImportJobs() ? `${sKey}${sTimes}` : null, async () => {
        const sRead = await listImportJobs(aFilter);
        if (sRead.status === 'error') throw new StatementError(sRead.reason);
        return { key: sKey, jobs: sRead.status === 'ok' ? sRead.jobs : [] };
    });
    const job = data?.key === sKey ? (data.jobs.find(aMatches) ?? null) : undefined;
    const sIsGoing = !!job && isGoing(job);
    useEffect(() => {
        if (!sIsGoing || !sIsActive) return;
        const sTimer = setInterval(reload, REREAD_MS);
        return () => clearInterval(sTimer);
    }, [sIsGoing, sIsActive, reload]);
    return { job, error };
};

const Status = ({ job, short }: { job: ImportJob; short?: boolean }) => {
    const { t } = useTranslation();
    const { label, Icon, className } = lookOf(job);
    return (
        <span className={`${styles.status} ${className}`} title={job.message}>
            <Icon size={14} aria-hidden />
            {short ? null : label(t)}
        </span>
    );
};

/** The latest load of a file: how it ended, the table, and when. Nothing for an account whose loads are not recorded. */
export const FileLoad = ({ file, screen, label }: { file: StageFileRef; screen: ScreenKind; label: (aContent: React.ReactNode) => React.ReactNode }) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { job, error } = useLastLoad(screen, { stage: file.stage }, ({ files }) => files.some(({ path }) => path === file.path));
    const { showLoads } = useFileActions();
    if (!recordsImportJobs()) return null;
    return label(
        job ? (
            <span className={styles.load}>
                <Status job={job} />
                <button type="button" className={styles.link} onClick={() => showLoads({ job: job.id })} data-testid="stage-file-load">
                    {job.table}, {shortTime(job.createdAt)}
                </button>
            </span>
        ) : (
            <span className={styles.quiet} title={error}>
                {job === null ? t('workspace.stages.last-load.none.label') : error ? t('workspace.stages.last-load.error') : ' '}
            </span>
        ),
    );
};

/** The latest load into a table, after what is said of the table: nothing when there has been none. */
export const TableLoad = ({ table: { database, user, name } }: { table: CatalogTable }) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { job } = useLastLoad('catalog', { table: { database, user, table: name } });
    const { showLoads } = useFileActions();
    if (!job) return null;
    const sWhen = shortTime(job.createdAt);
    const sLabel = t('workspace.stages.last-load.show.label', { table: name, status: lookOf(job).label(t), time: sWhen });
    return (
        <span className={styles.tableLoad}>
            <span className={styles.wide}>
                {t('workspace.stages.last-load.title')} <Status job={job} />
            </span>
            <span className={styles.narrow}>
                <Status job={job} short />
            </span>
            <button
                type="button"
                className={styles.link}
                aria-label={sLabel}
                title={sLabel}
                onClick={() => showLoads({ database, user, table: name })}
                data-testid="catalog-table-load"
            >
                <span className={styles.wide}>{sWhen}</span>
                <span className={styles.narrow}>{t('workspace.stages.last-load.title')}</span>
            </button>
        </span>
    );
};
