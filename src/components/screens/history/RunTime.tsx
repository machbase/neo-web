import type { QueryRun } from '@/api/repository/queryHistory';
import { TIME_MARKS, formatDuration, runSteps, timePosition } from './historyModel';
import styles from './History.module.scss';

const STEP_CLASSES: Readonly<Record<string, string>> = { Connect: styles.connect, Prepare: styles.prepare, 'First row': styles.firstRow, Remaining: styles.remaining };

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

/** How long a run took, as a bar on the scale; split by step when the steps were recorded. */
export const TimeBar = ({ run }: { run: QueryRun }) => {
    const sSteps = runSteps(run);
    const sEnd = `max(3px, ${timePosition(run.elapsedMs)}%)`;
    const sName = [`Time taken ${formatDuration(run.elapsedMs)}`, ...sSteps.map((aStep) => `${aStep.label} ${formatDuration(aStep.duration)}`)].join(' · ');
    return (
        <span className={styles.timeBar} role="img" aria-label={sName} title={sName} data-testid="history-time-bar">
            <b>
                {TIME_MARKS.map((aMark) => (
                    <s key={aMark} style={{ left: `${timePosition(aMark)}%` }} />
                ))}
                <u className={styles[run.status] ?? ''} style={{ width: sEnd }}>
                    {sSteps.length ? sSteps.map((aStep) => (aStep.duration ? <i key={aStep.label} className={STEP_CLASSES[aStep.label]} style={{ flexGrow: aStep.duration }} /> : null)) : <i />}
                </u>
                <em className={run.elapsedMs > 1000 ? styles.slowRun : undefined} style={{ left: sEnd }}>
                    {formatDuration(run.elapsedMs)}
                </em>
            </b>
        </span>
    );
};

/** An opened run's steps, a line each: every bar starts where the one before ended. Nothing when they were not recorded. */
export const StepBars = ({ run }: { run: QueryRun }) => {
    const sSteps = runSteps(run);
    if (!sSteps.length) return null;
    const share = (aMs: number) => (run.elapsedMs ? (aMs / run.elapsedMs) * 100 : 0);
    return (
        <div className={`${styles.steps} ${styles[run.status] ?? ''}`} role="list" aria-label="Time by step" data-testid="history-steps">
            {sSteps.map(({ label, start, duration }) => {
                const sShare = share(duration);
                const sWhen = `Starts at ${formatDuration(start)} · ends at ${formatDuration(start + duration)} · ${sShare < 1 ? 'under 1' : Math.round(sShare)}% of the time`;
                return (
                    <div key={label} className={styles.step} role="listitem" tabIndex={0} aria-label={`${label} ${formatDuration(duration)}. ${sWhen}`} title={sWhen}>
                        <span>{label}</span>
                        <b>
                            <i style={{ marginLeft: `min(${share(start)}%, calc(100% - 3px))`, width: `${sShare}%` }} />
                        </b>
                        <em>{formatDuration(duration)}</em>
                    </div>
                );
            })}
            {run.status === 'completed' ? null : <p role="listitem">{run.status === 'failed' ? 'Failed' : 'Cancelled'}</p>}
        </div>
    );
};
