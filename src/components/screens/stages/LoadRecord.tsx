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
    cancelled: { label: (t) => t('workspace.stages.last-load.cancelled.label'), Icon: LuCircleMinus, className: '' },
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

const useFileLoad = ({ stage, path }: StageFileRef, aScreen: ScreenKind) =>
    useLastLoad(aScreen, { stage }, ({ files }) => files.some((aFile) => aFile.path === path));

/** The latest load of a file: how it ended, the table, and when. Nothing for an account whose loads are not recorded. */
export const FileLoad = ({ file, screen, label }: { file: StageFileRef; screen: ScreenKind; label: (aContent: React.ReactNode) => React.ReactNode }) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { job, error } = useFileLoad(file, screen);
    const { showLoads } = useFileActions();
    if (!recordsImportJobs()) return null;
    const sWords = job ? `${job.table}, ${shortTime(job.createdAt)}` : undefined;
    return label(
        job ? (
            <span className={styles.load}>
                <Status job={job} />
                <button type="button" className={styles.link} title={sWords} onClick={() => showLoads({ job: job.id })} data-testid="stage-file-load">
                    {sWords}
                </button>
            </span>
        ) : (
            <span className={styles.quiet} title={error}>
                {job === null ? t('workspace.stages.last-load.none.label') : error ? t('workspace.stages.last-load.error') : ' '}
            </span>
        ),
    );
};

/** A load as a header's line tells of it. In a narrow pane its words go: the icon of how it ended, and the way to Load history. */
const HeaderLoad = ({ job, children, onShow, testId }: { job: ImportJob; children: React.ReactNode; onShow: () => void; testId: string }) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const sLabel = t('workspace.stages.last-load.show.label', { table: job.table, status: lookOf(job).label(t), time: shortTime(job.createdAt) });
    return (
        <span className={styles.tableLoad}>
            <span className={styles.wide}>
                {t('workspace.stages.last-load.title')} <Status job={job} />
            </span>
            <span className={styles.narrow}>
                <Status job={job} short />
            </span>
            <button type="button" className={styles.link} aria-label={sLabel} title={sLabel} onClick={onShow} data-testid={testId}>
                <span className={styles.wide}>{children}</span>
                <span className={styles.narrow}>{t('workspace.stages.last-load.title')}</span>
            </button>
        </span>
    );
};

/** The latest load into a table, after what is said of the table: nothing when there has been none. */
export const TableLoad = ({ table: { database, user, name } }: { table: CatalogTable }) => {
    const shortTime = useShortTime();
    const { job } = useLastLoad('catalog', { table: { database, user, table: name } });
    const { showLoads } = useFileActions();
    return job ? (
        <HeaderLoad job={job} onShow={() => showLoads({ database, user, table: name })} testId="catalog-table-load">
            {shortTime(job.createdAt)}
        </HeaderLoad>
    ) : null;
};

/** The latest load of a file, after what is said of the file in the Stages screen's header. */
export const FileLoadLine = ({ file }: { file: StageFileRef }) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { job, error } = useFileLoad(file, 'stages');
    const { showLoads } = useFileActions();
    if (job)
        return (
            <HeaderLoad job={job} onShow={() => showLoads({ job: job.id })} testId="stage-file-load">
                {job.table}, {shortTime(job.createdAt)}
            </HeaderLoad>
        );
    // an account whose loads are not recorded, or not read yet
    if (!recordsImportJobs() || (job === undefined && !error)) return null;
    return (
        <span className={styles.noLoad} title={error}>
            {job === null ? t('workspace.stages.last-load.none.label') : `${t('workspace.stages.last-load.title')} · ${t('workspace.stages.last-load.error')}`}
        </span>
    );
};
