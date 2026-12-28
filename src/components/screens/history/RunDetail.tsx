import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { LuCopy } from 'react-icons/lu';
import { CodeView } from '@/components/monaco/CodeView';
import { Button, Toast } from '@/design-system/components';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import type { QueryRun } from '@/api/repository/queryHistory';
import { formatClock, formatCount, formatDay, formatDuration, formatSize, maskedNote, type DatedRun } from './historyModel';
import { PhaseBars } from './RunTime';
import { RUN_LOOKS, lookOf } from './runLook';
import styles from './History.module.scss';

/** A longer SQL is cut to this many lines until all of it is asked for. */
const SHOWN_LINES = 10;

const Figure = ({ label, value }: { label: string; value: string }) => {
    const [sNumber, ...sUnit] = value.split(' ');
    return (
        <div>
            <small>{label}</small>
            <strong>
                {sNumber}
                {sUnit.length ? <small>{sUnit.join(' ')}</small> : null}
            </strong>
        </div>
    );
};

export interface RunDetailProps {
    /** The run of the row that was opened. */
    run: DatedRun;
    days: readonly number[];
    onClose: () => void;
    onOpenSql: (aRun: QueryRun) => void;
}

/** A row opened where it stands: when and where it ran, the SQL, and what it took. */
export const RunDetail = ({ run, days, onClose, onOpenSql }: RunDetailProps) => {
    const { t } = useTranslation();
    const [sWhole, setWhole] = useState(false);

    const { Icon, className } = RUN_LOOKS[lookOf(run)];
    const sLines = run.sql.split(/\r\n|\r|\n/);
    const sNote = maskedNote(run);
    const sWhere = [
        run.plan && t('workspace.history.plan.title'),
        run.status === 'cancelled' && t('workspace.history.cancelled.label'),
        `${formatDay(run.day, days)} ${formatClock(run.at)}`,
        run.database,
        run.zone,
    ].filter(Boolean).join(' · ');

    return (
        <div data-testid="history-detail">
            <div className={styles.openHead}>
                <button
                    type="button"
                    id={`history-run-${run.id}`}
                    className={`${styles.kindIcon} ${className}`}
                    aria-expanded="true"
                    aria-label={t('workspace.history.collapse.label')}
                    onClick={onClose}
                    data-testid="history-collapse"
                >
                    <Icon aria-hidden="true" />
                </button>
                {/* the button before it does the same from the keyboard */}
                <p onClick={onClose}>
                    <b title={run.file || undefined}>{run.file || t('workspace.history.untitled.label')}</b>
                    <span> · {sWhere}</span>
                </p>
                {run.sql ? (
                    <Button variant="primary" size="sm" className={styles.openButton} onClick={() => onOpenSql(run)} data-testid="history-open">
                        {t('workspace.history.open.label')}
                    </Button>
                ) : null}
            </div>
            <div className={styles.columns}>
                <div className={styles.codeColumn}>
                    {run.sql ? (
                        <div className={styles.codeHead}>
                            <button
                                type="button"
                                className={styles.rowButton}
                                aria-label={t('workspace.history.copy.label')}
                                title={t('workspace.history.copy.label')}
                                onClick={() => {
                                    ClipboardCopy(run.sql);
                                    showTranslatedToast(Toast.success, t => t('workspace.history.copy.success'));
                                }}
                                data-testid="history-copy"
                            >
                                <LuCopy aria-hidden="true" />
                            </button>
                        </div>
                    ) : null}
                    {run.sql ? (
                        <div
                            className={styles.code}
                            // pressing it closes the row, but not after a drag that picked some of the text
                            onClick={() => !String(window.getSelection()) && onClose()}
                        >
                            <CodeView
                                language="sql"
                                numbered={false}
                                text={(sWhole ? sLines : sLines.slice(0, SHOWN_LINES)).join('\n')}
                                data-testid="history-sql"
                            />
                        </div>
                    ) : null}
                    {sLines.length > SHOWN_LINES ? (
                        <button type="button" className={styles.textButton} aria-expanded={sWhole} onClick={() => setWhole(!sWhole)} data-testid="history-whole">
                            {sWhole ? t('workspace.history.less.label') : t('workspace.history.lines.label', { lines: formatCount(sLines.length) })}
                        </button>
                    ) : null}
                    {run.error ? <p className={run.status === 'failed' ? styles.failure : undefined}>{run.error}</p> : null}
                    {sNote ? <p>{sNote}</p> : null}
                </div>
                <div className={styles.figureColumn}>
                    <div className={styles.figures} data-testid="history-figures">
                        <Figure label={t('workspace.history.elapsed.label')} value={formatDuration(run.elapsedMs)} />
                        {/* a plan's rows are its own lines */}
                        {run.rows === undefined || run.plan ? null : (
                            <>
                                <Figure
                                    label={t('workspace.history.rows.label')}
                                    value={`${formatCount(run.rows)}${run.partial ? ` ${t('workspace.history.partial.label')}` : ''}`}
                                />
                                {run.bytes === undefined ? null : <Figure label={t('workspace.history.size.label')} value={formatSize(run.bytes)} />}
                            </>
                        )}
                    </div>
                    <PhaseBars run={run} />
                </div>
            </div>
        </div>
    );
};
