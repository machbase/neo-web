import { useTranslation } from 'react-i18next';
import type { QueryRun } from '@/api/repository/queryHistory';
import { TIME_MARKS, formatDuration, timePosition } from './historyModel';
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

/** How long a run took, as a bar on the scale. */
export const TimeBar = ({ run }: { run: QueryRun }) => {
    const { t } = useTranslation();
    const sEnd = `max(3px, ${timePosition(run.elapsedMs)}%)`;
    const duration = formatDuration(run.elapsedMs);
    const sName = t('workspace.history.elapsed.aria-label', { duration });
    return (
        <span className={styles.timeBar} role="img" aria-label={sName} title={sName} data-testid="history-time-bar">
            <b>
                {TIME_MARKS.map((aMark) => (
                    <s key={aMark} style={{ left: `${timePosition(aMark)}%` }} />
                ))}
                <u className={styles[run.status] ?? ''} style={{ width: sEnd }}>
                    <i />
                </u>
                <em className={run.elapsedMs > 1000 ? styles.slowRun : undefined} style={{ left: sEnd }}>
                    {duration}
                </em>
            </b>
        </span>
    );
};
