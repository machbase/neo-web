import { useTranslation } from 'react-i18next';
import type { QueryRun } from '@/api/repository/queryHistory';
import { TIME_MARKS, formatDuration, formatShare, phaseName, phasesOf, timePosition } from './historyModel';
import styles from './History.module.scss';

/** The scale over the list's bars. */
export const TimeScale = () => (
    <span className={styles.scale} aria-hidden="true">
        <b>
            {TIME_MARKS.map((aMark) => (
                <i key={aMark} style={{ left: `${timePosition(aMark)}%` }}>
                    {aMark < 1000 ? `${aMark} ms` : `${aMark / 1000} s`}
                </i>
            ))}
        </b>
    </span>
);

/** How long a run took, as a bar on the scale, in the shares of its phases. */
export const TimeBar = ({ run }: { run: QueryRun }) => {
    const { t } = useTranslation();
    const sEnd = `max(3px, ${timePosition(run.elapsedMs)}%)`;
    const duration = formatDuration(run.elapsedMs);
    const sElapsed = t('workspace.history.elapsed.aria-label', { duration });
    const sPhases = phasesOf(run);
    const sParts = sPhases.map(({ phase, ms }) => `${phaseName(phase, t)} ${formatDuration(ms)}`).join(' · ');
    return (
        <span className={styles.timeBar} role="img" aria-label={[sElapsed, sParts].filter(Boolean).join('. ')} title={sParts || sElapsed} data-testid="history-time-bar">
            <b>
                {TIME_MARKS.map((aMark) => (
                    <s key={aMark} style={{ left: `${timePosition(aMark)}%` }} />
                ))}
                <u className={styles[run.status] ?? ''} style={{ width: sEnd }}>
                    {sPhases.length ? sPhases.map(({ phase, ms }) => <i key={phase} data-phase={phase} style={{ flexGrow: ms }} />) : <i />}
                </u>
                <em className={run.elapsedMs > 1000 ? styles.slowRun : undefined} style={{ left: sEnd }}>
                    {duration}
                </em>
            </b>
        </span>
    );
};

/** An opened run's phases: each on a line of its own, from where the one before it ended. One that did not finish ends at a mark. */
export const PhaseBars = ({ run }: { run: QueryRun }) => {
    const { t } = useTranslation();
    const sPhases = phasesOf(run);
    if (!sPhases.length) return null;
    const sWhole = sPhases.reduce((aSum, { ms }) => aSum + ms, 0);
    const percent = (aMs: number) => (sWhole > 0 ? (aMs / sWhole) * 100 : 0);
    let sEnd = 0;
    return (
        <div className={`${styles.phases} ${styles[run.status] ?? ''}`} role="list" aria-label={t('workspace.history.phases.aria-label')} data-testid="history-phases">
            {sPhases.map(({ phase, ms }) => {
                const sStart = sEnd;
                sEnd += ms;
                const sName = phaseName(phase, t);
                const sTime = formatDuration(ms);
                const sWhere = t('workspace.history.phase.summary', { start: formatDuration(sStart), end: formatDuration(sEnd), share: formatShare(ms, sWhole, t) });
                return (
                    <div key={phase} role="listitem" tabIndex={0} aria-label={`${sName} ${sTime}. ${sWhere}`} title={sWhere} data-testid={`history-phase-${phase}`}>
                        <span>{sName}</span>
                        <b>
                            <i style={{ marginLeft: `min(${percent(sStart)}%, calc(100% - 3px))`, width: `${percent(ms)}%` }} />
                        </b>
                        <em>{sTime}</em>
                    </div>
                );
            })}
            {run.status === 'completed' ? null : <p role="listitem">{run.status === 'failed' ? t('workspace.history.failed.label') : t('workspace.history.cancel-short.label')}</p>}
        </div>
    );
};
