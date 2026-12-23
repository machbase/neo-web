import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LuCircleCheck, LuCircleX, LuCodeXml, LuCopy, LuLock, LuRefreshCw, LuTriangleAlert } from 'react-icons/lu';
import { HISTORY_TABLE, QUERY_HISTORY_TABLE } from '@/api/repository/queryHistory';
import { SETUP, setupSql } from '@/api/repository/sysTableSetup';
import { CodeView } from '@/components/monaco/CodeView';
import { Button, Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { SetupSteps } from '../setup/SetupSteps';
import { useOpenTableInfo } from '../setup/useOpenTableInfo';
import { formatDuration } from './historyModel';
import type { RecordingStart } from './useRecordingStart';
import shared from './History.module.scss';
import styles from './StartRecording.module.scss';

export interface StartRecordingProps {
    /** Not an account that can start it. */
    denied?: boolean;
    start: RecordingStart | null;
    onStart: (aAgain: boolean) => void;
    onOpenSql: () => void;
    onShowHistory: () => void;
}

const copySql = () => {
    ClipboardCopy(setupSql(HISTORY_TABLE));
    showTranslatedToast(Toast.success, (t) => t('workspace.history.copy.success'));
};

/** The list as it will look, with nothing in it: [name, line under it, time], in percent. */
const BLANK_ROWS = [
    [78, 40, 62],
    [64, 28, 34],
    [86, 34, 82],
    [52, 44, 26],
    [70, 30, 54],
    [60, 36, 40],
    [74, 26, 70],
    [58, 38, 30],
    [82, 32, 58],
    [68, 42, 44],
    [50, 24, 76],
];
const BlankList = () => (
    <div className={styles.blank} aria-hidden="true">
        <p>
            <s style={{ width: 44 }} />
        </p>
        {BLANK_ROWS.map(([aName, aNote, aTime]) => (
            <div key={aName}>
                <i />
                <span>
                    <s style={{ width: `${aName}%` }} />
                    <s style={{ width: `${aNote}%` }} />
                </span>
                <u>
                    <s style={{ width: `${aTime}%` }} />
                </u>
                <s style={{ width: 32 }} />
            </div>
        ))}
    </div>
);

type Tone = 'ok' | 'fail' | 'unknown';
const TONES = { ok: LuCircleCheck, fail: LuCircleX, unknown: LuTriangleAlert } as const;

/** The query history before it is recorded (#1610): what is kept and where, then each step of making its table. */
export const StartRecording = ({ denied, start, onStart, onOpenSql, onShowHistory }: StartRecordingProps) => {
    const { t } = useTranslation();
    const [sShowsSql, setShowsSql] = useState(false);
    const openTableInfo = useOpenTableInfo();
    const sTitle = useRef<HTMLHeadingElement>(null);
    const sState = start?.state;

    // the button that was pressed goes away with its step: the title says what came of it
    const sShownState = useRef(sState);
    useEffect(() => {
        const sBefore = sShownState.current;
        sShownState.current = sState;
        if (sBefore === sState || !sState) return;
        const sFocused = document.activeElement;
        if (sState === 'running' || !sFocused || sFocused === document.body || sFocused === sTitle.current) sTitle.current?.focus();
    }, [sState]);

    const button = (aLabel: string, aOnClick: () => void, aTestId: string, aIcon?: ReactNode, aPrimary = true) => (
        <Button
            variant={aPrimary ? 'primary' : 'secondary'}
            size="sm"
            className={`${shared.button} ${aPrimary ? '' : shared.buttonQuiet}`}
            icon={aIcon}
            onClick={aOnClick}
            data-testid={aTestId}
        >
            {aLabel}
        </Button>
    );
    const again = () => onStart(!!start?.again);

    const words = (): { tone?: Tone; title: string; text: ReactNode; buttons: ReactNode } => {
        if (denied || !start)
            return {
                title: t('workspace.history-start.before.title'),
                text: t('workspace.history-start.before.body'),
                buttons: denied ? (
                    <span className={styles.locked} data-testid="history-start-denied">
                        <LuLock aria-hidden="true" />
                        {t('workspace.history-start.denied.message')}
                    </span>
                ) : (
                    button(t('workspace.history-start.start.label'), () => onStart(false), 'history-start')
                ),
            };
        if (start.state === 'running')
            return {
                title: t('workspace.history-start.running.title'),
                text: t('workspace.history-start.running.body'),
                buttons: (
                    <Button variant="primary" size="sm" className={shared.button} disabled data-testid="history-start-running">
                        {t('workspace.history-start.running.label')}
                    </Button>
                ),
            };
        if (start.state === 'done') {
            const sTook = formatDuration(start.steps.reduce((aSum, { ms }) => aSum + ms, 0));
            return {
                tone: 'ok',
                title: start.again ? t('workspace.history-start.done-again.title') : t('workspace.history-start.done.title'),
                text: t('workspace.history-start.done.body', { duration: sTook }),
                buttons: start.again
                    ? button(t('workspace.history-start.view.label'), onShowHistory, 'history-start-show')
                    : button(t('workspace.open-sql.label'), onOpenSql, 'history-new-sql', <LuCodeXml size={15} />),
            };
        }

        const { at, cause } = start.failure!;
        const sIsMade = start.steps[SETUP.table]?.state === 'ok';
        const sMade = sIsMade ? t('workspace.history-start.table-created.message') : t('workspace.history-start.table-there.message');
        const retry = (aLabel: string) => button(aLabel, again, 'history-start-retry');
        if (cause === 'unanswered')
            return {
                tone: 'unknown',
                title: t('workspace.history-start.unanswered.title'),
                text: `${at === SETUP.check ? '' : `${at === SETUP.table ? t('workspace.history-start.table-unknown.message') : sMade} `}${t('workspace.history-start.unanswered.body')}`,
                buttons: retry(t('workspace.check-again.label')),
            };
        if (cause === 'shape')
            return {
                tone: 'fail',
                title: t('workspace.history-start.shape.title'),
                text: t('workspace.history-start.shape.body'),
                buttons: (
                    <>
                        {button(t('workspace.history-start.table-info.label'), () => void openTableInfo(HISTORY_TABLE.name), 'history-start-table')}
                        {button(t('workspace.check-again.label'), again, 'history-start-retry', <LuRefreshCw size={15} />, false)}
                    </>
                ),
            };
        if (at === SETUP.table)
            return {
                tone: 'fail',
                title: t('workspace.history-start.table-failed.title'),
                text: t('workspace.history-start.table-failed.body'),
                buttons: (
                    <>
                        {retry(t('new-board.try-again.label'))}
                        {button(t('workspace.history.copy.label'), copySql, 'history-start-copy', <LuCopy size={15} />, false)}
                    </>
                ),
            };
        if (at === SETUP.indexes)
            return {
                tone: 'fail',
                title: t('workspace.history-start.indexes-failed.title'),
                text: (
                    <>
                        <b>{sMade}</b> {t('workspace.history-start.indexes-failed.body')}
                    </>
                ),
                buttons: retry(t('workspace.history-start.continue.label')),
            };
        return {
            tone: 'fail',
            title: t('workspace.history-start.failed.title'),
            text:
                at === SETUP.use
                    ? sIsMade
                        ? t('workspace.history-start.use-created.body')
                        : t('workspace.history-start.use-there.body')
                    : t('workspace.history-start.check-failed.body'),
            buttons: retry(t('new-board.try-again.label')),
        };
    };

    const { tone, title, text, buttons } = words();
    const ToneIcon = tone && TONES[tone];
    const sBefore = denied || !start;

    return (
        <div className={styles.page} data-testid="history-start-page" data-state={denied ? 'denied' : (sState ?? 'before')}>
            <div className={styles.columns}>
                <section>
                    <h3 ref={sTitle} tabIndex={-1} className={tone && styles[tone]}>
                        {ToneIcon ? <ToneIcon aria-hidden="true" /> : null}
                        {title}
                    </h3>
                    <p>{text}</p>
                    <div className={styles.buttons}>{buttons}</div>
                    {sBefore ? (
                        <>
                            <dl>
                                <dt>{t('workspace.history-start.kept.label')}</dt>
                                <dd>
                                    {t('workspace.history-start.kept.body')} <small>{t('workspace.history-start.kept.hint')}</small>
                                </dd>
                                <dt>{t('workspace.history-start.days.label')}</dt>
                                <dd>{t('workspace.history-start.days.body')}</dd>
                                <dt>{t('workspace.history-start.place.label')}</dt>
                                <dd className={styles.path}>{QUERY_HISTORY_TABLE}</dd>
                            </dl>
                            {denied ? null : (
                                <button
                                    type="button"
                                    className={`${shared.textButton} ${styles.sqlToggle}`}
                                    aria-expanded={sShowsSql}
                                    onClick={() => setShowsSql(!sShowsSql)}
                                    data-testid="history-start-sql-toggle"
                                >
                                    {sShowsSql ? t('workspace.history-start.sql-hide.label') : t('workspace.history-start.sql-show.label')}
                                </button>
                            )}
                        </>
                    ) : (
                        <SetupSteps spec={HISTORY_TABLE} use={{ name: t('workspace.history-start.use.label'), note: t('workspace.history-start.use.hint') }} steps={start.steps} failure={start.failure} />
                    )}
                </section>
                {!sBefore ? null : sShowsSql && !denied ? (
                    <div className={styles.sql}>
                        <header>
                            {t('workspace.history-start.sql.title')}
                            <button
                                type="button"
                                className={shared.rowButton}
                                aria-label={t('workspace.history.copy.label')}
                                title={t('workspace.history.copy.label')}
                                onClick={copySql}
                                data-testid="history-start-sql-copy"
                            >
                                <LuCopy aria-hidden="true" />
                            </button>
                        </header>
                        <div className={styles.code} tabIndex={0} role="region" aria-label={t('workspace.history-start.sql.aria-label')}>
                            <CodeView language="sql" numbered={false} text={setupSql(HISTORY_TABLE)} data-testid="history-start-sql" />
                        </div>
                    </div>
                ) : (
                    <BlankList />
                )}
            </div>
        </div>
    );
};
