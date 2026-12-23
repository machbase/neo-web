import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { useLayoutEffect, useRef } from 'react';
import { LuCodeXml, LuCopy } from 'react-icons/lu';
import type { QueryRun } from '@/api/repository/queryHistory';
import { CodeView } from '@/components/monaco/CodeView';
import { Toast } from '@/design-system/components';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { PAGE_SIZE, formatClock, formatCount, formatDay, formatDuration, formatRows, groupByDay, oneLine, type DatedRun, type SortOrder } from './historyModel';
import { RunDetail } from './RunDetail';
import { TimeBar, TimeScale } from './RunTime';
import { RUN_LOOKS, lookOf } from './runLook';
import styles from './History.module.scss';

export interface RunListProps {
    /** The runs to list, in their order. */
    runs: readonly DatedRun[];
    /** All the runs the filters found: a day's count is of these. */
    found: readonly DatedRun[];
    /** The bars' days, for the day names. */
    days: readonly number[];
    order: SortOrder;
    openId: string | null;
    onToggle: (aId: string) => void;
    onOpenSql: (aRun: QueryRun) => void;
    /** Shows the next page; absent when all are listed. */
    onMore?: () => void;
}

const Row = ({ run, time, onOpenSql }: { run: DatedRun; time: string; onOpenSql: () => void }) => {
    const { t } = useTranslation();
    const { label, Icon, className } = RUN_LOOKS[lookOf(run)];
    const sRows = run.plan ? '' : formatRows(run);
    return (
        <>
            <span className={styles.kind}>
                <i className={`${styles.kindIcon} ${className}`}>
                    <Icon aria-hidden="true" />
                </i>
                <small className={run.status === 'failed' ? styles.kindFailed : undefined} data-ended={run.status === 'completed' ? undefined : run.status}>{label(t)}</small>
            </span>
            <div className={styles.rowText}>
                {/* the row takes the click; from the keyboard it is this button's, which reaches the row */}
                <button type="button" id={`history-run-${run.id}`} aria-expanded="false" className={styles.sqlLine}>
                    {run.sql ? <CodeView language="sql" numbered={false} text={oneLine(run.sql)} /> : t('workspace.history.no-sql.label')}
                </button>
                <p>
                    {run.status === 'failed' && run.error ? (
                        <>
                            <em>{run.error}</em> ·{' '}
                        </>
                    ) : null}
                    {run.file || t('workspace.history.untitled.label')}
                    <span className={styles.narrowTime}> · {run.elapsedMs > 1000 ? <b>{formatDuration(run.elapsedMs)}</b> : formatDuration(run.elapsedMs)}</span>
                    {sRows ? ` · ${sRows}` : null}
                </p>
            </div>
            <TimeBar run={run} />
            <time>{time}</time>
            {run.sql ? (
                <span className={styles.rowButtons} onClick={(aEvent) => aEvent.stopPropagation()}>
                    <button type="button" className={styles.rowButton} aria-label={t('workspace.history.open.label')} title={t('workspace.history.open.label')} onClick={onOpenSql} data-testid="history-row-open">
                        <LuCodeXml aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        className={styles.rowButton}
                        aria-label={t('workspace.history.copy.label')}
                        title={t('workspace.history.copy.label')}
                        onClick={() => {
                            ClipboardCopy(run.sql);
                            showTranslatedToast(Toast.success, t => t('workspace.history.copy.success'));
                        }}
                        data-testid="history-row-copy"
                    >
                        <LuCopy aria-hidden="true" />
                    </button>
                </span>
            ) : null}
        </>
    );
};

/** The runs by day, or the slowest first. A row opens where it stands. */
export const RunList = ({ runs, found, days, order, openId, onToggle, onOpenSql, onMore }: RunListProps) => {
    const { t } = useTranslation();
    const sList = useRef<HTMLDivElement>(null);
    const sPressed = useRef<{ id: string; top: number } | null>(null);
    const rowOf = (aId: string) => document.getElementById(`history-run-${aId}`)?.closest('li');

    const toggle = (aId: string) => {
        sPressed.current = { id: aId, top: rowOf(aId)?.getBoundingClientRect().top ?? 0 };
        onToggle(aId);
    };

    // The pressed row stays where it was when one above it closes, and moves up only as far as its end is cut
    // off. The button that was pressed is replaced by the row's other one, which takes the focus.
    useLayoutEffect(() => {
        const sPress = sPressed.current;
        const sScroller = sList.current;
        const sRow = sPress && rowOf(sPress.id);
        sPressed.current = null;
        if (!sPress || !sScroller || !sRow) return;
        document.getElementById(`history-run-${sPress.id}`)?.focus({ preventScroll: true });
        sScroller.scrollTop += sRow.getBoundingClientRect().top - sPress.top;
        const sView = sScroller.getBoundingClientRect();
        const sBox = sRow.getBoundingClientRect();
        // under the day's name, which stays at the top
        const sTop = sView.top + (sRow.closest('section')?.querySelector('h3')?.offsetHeight ?? 0);
        const sCut = openId === sPress.id ? Math.min(sBox.top - sTop, sBox.bottom + 12 - sView.bottom) : 0;
        if (sCut > 0) sScroller.scrollTop += sCut;
        else if (sBox.top < sTop) sScroller.scrollTop += sBox.top - sTop;
    }, [openId]);

    const sGroups =
        order === 'slowest'
            ? [{ key: 'slowest', name: t('workspace.history.slowest.title'), count: found.length, runs }]
            : groupByDay(runs).map(({ day, runs: aRuns }) => ({
                  key: String(day),
                  name: formatDay(day, days),
                  count: found.filter((aRun) => aRun.day === day).length,
                  runs: aRuns,
              }));
    const sLeft = found.length - runs.length;

    return (
        <div ref={sList} className={`${styles.list} ${order === 'slowest' ? styles.dated : ''}`} data-testid="history-list">
            {sGroups.map((aGroup) => (
                <section key={aGroup.key}>
                    <h3 data-testid="history-day-row">
                        <span>
                            {aGroup.name}
                            <small>{formatCount(aGroup.count)}</small>
                        </span>
                        <TimeScale />
                        <time />
                    </h3>
                    <ul>
                        {aGroup.runs.map((aRun) =>
                            aRun.id === openId ? (
                                <li key={aRun.id} className={styles.open} data-testid="history-row">
                                    <RunDetail run={aRun} days={days} onClose={() => toggle(aRun.id)} onOpenSql={onOpenSql} />
                                </li>
                            ) : (
                                <li key={aRun.id} className={styles.row} onClick={() => toggle(aRun.id)} data-testid="history-row">
                                    <Row
                                        run={aRun}
                                        time={order === 'slowest' ? `${formatDay(aRun.day, days)} ${formatClock(aRun.at)}` : formatClock(aRun.at)}
                                        onOpenSql={() => onOpenSql(aRun)}
                                    />
                                </li>
                            )
                        )}
                    </ul>
                </section>
            ))}
            {onMore ? (
                <button type="button" className={`${styles.textButton} ${styles.more}`} onClick={onMore} data-testid="history-more">
                    {t('workspace.history.more.label', { left: formatCount(sLeft), next: Math.min(PAGE_SIZE, sLeft) })}
                </button>
            ) : null}
        </div>
    );
};
