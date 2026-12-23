import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { LuCircleAlert, LuCircleCheck, LuCircleStop, LuDatabase, LuLoaderCircle, LuTriangleAlert } from 'react-icons/lu';
import { Button, Modal, Screen } from '@/design-system/components';
import { formatDuration } from '../history/historyModel';
import {
    backFromLoad,
    canGoBack,
    continueLoad,
    resetImport,
    savedRows,
    stopLoad,
    sumOf,
    type ImportState,
    type LoadedFile,
    type LoadState,
} from './importStore';
import { Action, CardTitle, Progress, StepFoot } from './parts';
import { count, rowsText, say } from './text';
import { ProblemsCard } from './ProblemsCard';
import dialog from '../shared/Dialog.module.scss';
import styles from './Import.module.scss';

const STATUS = {
    creating: { Icon: LuLoaderCircle, text: (t: TFunction) => t('workspace.import.load.creating.label'), look: styles.run },
    running: { Icon: LuLoaderCircle, text: (t: TFunction) => t('workspace.import.load.running.label'), look: styles.run },
    stopping: { Icon: LuLoaderCircle, text: (t: TFunction) => t('workspace.import.load.stopping.label'), look: styles.run },
    stopped: { Icon: LuCircleStop, text: (t: TFunction) => t('workspace.import.load.stopped.label'), look: styles.quiet },
    failed: { Icon: LuCircleAlert, text: (t: TFunction) => t('workspace.import.load.failed.label'), look: styles.failed },
    done: { Icon: LuCircleCheck, text: (t: TFunction) => t('workspace.import.load.done.label'), look: styles.good },
    partly: { Icon: LuTriangleAlert, text: (t: TFunction) => t('workspace.import.load.partly.label'), look: styles.warnText },
} as const;

const FileState = ({ file: { status }, load }: { file: LoadedFile; load: LoadState }) => {
    const { t } = useTranslation();
    if (status === 'done')
        return (
            <span className={styles.good}>
                <LuCircleCheck size={15} /> {t('workspace.import.load.done.label')}
            </span>
        );
    if (status === 'wait') return <span className={styles.quiet}>{t('workspace.import.load.wait.label')}</span>;
    return (
        <span>
            {load.status === 'failed' || load.status === 'stopped' ? t('workspace.import.load.part-way.label') : t('workspace.import.load.running.label')}
        </span>
    );
};

/** What stands in the database after a load that did not reach its end. */
const Outcome = ({ load, files }: { load: LoadState; files: ImportState['files'] }) => {
    const { t } = useTranslation();
    const { cause, reason, created, table, unknownRows } = load;
    const sSaved = savedRows(load);
    const sHolds = sSaved
        ? t('workspace.import.outcome.saved.body', { count: sSaved, rows: rowsText(sSaved, t), table })
        : t('workspace.import.outcome.none.body', { table });
    return (
        <div className={styles.outcome} role="alert" data-testid="import-outcome">
            {cause === 'create' ? (
                <p>
                    {created === 'unknown'
                        ? t('workspace.import.outcome.unknown-table.body', { table })
                        : t('workspace.import.outcome.not-created.body', { table })}
                </p>
            ) : (
                <>
                    {cause === 'refused' ? <p>{t('workspace.import.outcome.refused.body')}</p> : null}
                    {cause === 'unasked' ? <p>{t('workspace.import.outcome.unasked.body')}</p> : null}
                    {cause === 'unanswered' ? <p>{t('workspace.import.outcome.unanswered.body')}</p> : null}
                    <p>
                        {created === 'yes' ? `${t('workspace.import.outcome.created.body', { table })} ` : ''}
                        {sHolds}
                    </p>
                </>
            )}
            {unknownRows.map(({ file, from, to }) => (
                <p key={`${file}:${from}`}>{t('workspace.import.outcome.lines.body', { from: count(from), to: count(to), file: files[file].file.name })}</p>
            ))}
            {reason ? <p className={styles.mono}>{say(reason, t)}</p> : null}
        </div>
    );
};

export interface LoadStepProps {
    state: ImportState;
    onOpenTable: () => void;
    /** Shows it in Load history; absent for an account whose loads are not recorded. */
    onOpenHistory?: () => void;
}

/** The last step (#1610): how far the load is, and what came of it. */
export const LoadStep = ({ state, onOpenTable, onOpenHistory }: LoadStepProps) => {
    const { t } = useTranslation();
    const load = state.load!;
    const [sIsAsking, setIsAsking] = useState(false);
    const { status, total, table, ms, created } = load;
    const sSaved = savedRows(load);
    const sRefused = sumOf(load, 'refused');
    const sLeft = sumOf(load, 'left') + sRefused;
    const sDealt = sSaved + sRefused + sumOf(load, 'unknown');
    const sIsGoing = status === 'creating' || status === 'running' || status === 'stopping';
    const { Icon, text, look } = STATUS[status === 'done' && (sLeft || load.unknownRows.length) ? 'partly' : status];
    const sSpeed = ms ? (sDealt / ms) * 1000 : 0;
    const sFacts: [string, string][] = [
        [t('workspace.import.load.speed.label'), sSpeed ? t('workspace.import.load.speed.message', { rows: count(Math.round(sSpeed)) }) : '–'],
        sIsGoing
            ? [t('workspace.import.load.time-left.label'), sSpeed ? formatLeft((total - sDealt) / sSpeed, t) : '–']
            : [t('workspace.import.load.time-taken.label'), ms ? formatDuration(ms) : '–'],
        [t('workspace.import.load.left.label'), rowsText(sLeft, t)],
        [t('workspace.import.table.title'), table],
    ];
    const sColumns = [
        { key: 'name', label: t('workspace.import.file.name.label') },
        {
            key: 'rows',
            label: t('workspace.import.file.rows.label'),
            align: 'right' as const,
            render: ({ rows }: LoadedFile) => <span className={styles.quiet}>{count(rows)}</span>,
        },
        { key: 'saved', label: t('workspace.import.load.saved.label'), align: 'right' as const, render: ({ saved }: LoadedFile) => count(saved) },
        {
            key: 'left',
            label: t('workspace.import.load.left.label'),
            align: 'right' as const,
            render: ({ left, refused }: LoadedFile) => <span className={styles.quiet}>{count(left + refused)}</span>,
        },
        { key: 'status', label: t('workspace.import.file.status.label'), render: (aFile: LoadedFile) => <FileState file={aFile} load={load} /> },
    ];
    const message =
        status === 'creating' || status === 'running'
            ? t('workspace.import.load.running.message')
            : status === 'stopping'
              ? t('workspace.import.load.stopping.message')
              : status === 'done'
                ? t('workspace.import.load.done.message', { rows: rowsText(sSaved, t), table })
                : created === 'no'
                  ? t('workspace.import.load.not-created.message')
                  : created === 'unknown'
                    ? t('workspace.import.load.unknown-table.message')
                    : t('workspace.import.load.continue.message');
    return (
        <>
            <Screen.Body>
                <div className={styles.cards}>
                    <Screen.Card>
                        <div className={styles.result} data-testid="import-result" data-status={status}>
                            <span className={`${styles.status} ${look}`} role="status">
                                <Icon size={16} /> {text(t)}
                            </span>
                            <b data-testid="import-saved">{count(sSaved)}</b>
                            <small>/ {rowsText(total, t)}</small>
                            <em>{Math.floor((sDealt / Math.max(total, 1)) * 100)}%</em>
                        </div>
                        <Progress label={t('workspace.import.load.aria-label')} value={sDealt / Math.max(total, 1)} />
                        <dl className={styles.facts}>
                            {sFacts.map(([aName, aValue]) => (
                                <div key={aName}>
                                    <dt>{aName}</dt>
                                    <dd>{aValue}</dd>
                                </div>
                            ))}
                        </dl>
                    </Screen.Card>
                    {load.unrecorded ? (
                        <p className={styles.unrecorded} role="status" data-testid="import-unrecorded">
                            {t('workspace.import.load.unrecorded.message')} <span>{load.unrecorded}</span>
                        </p>
                    ) : null}
                    {status === 'failed' || load.unknownRows.length ? <Outcome load={load} files={state.files} /> : null}
                    <Screen.Card flush title={<CardTitle>{t('workspace.import.load.files.title')}</CardTitle>}>
                        <Screen.Table columns={sColumns} rows={load.files} rowKey={(aFile) => String(load.files.indexOf(aFile))} />
                    </Screen.Card>
                    {!sIsGoing && sLeft ? <ProblemsCard problems={load.problems} total={sLeft} /> : null}
                </div>
            </Screen.Body>
            <StepFoot message={message}>
                {sIsGoing ? (
                    <Action disabled={status !== 'running'} onClick={() => setIsAsking(true)} data-testid="import-stop">
                        {t('workspace.import.stop.label')}
                    </Action>
                ) : (
                    <>
                        {canGoBack(load) ? (
                            <Action onClick={() => void backFromLoad()} data-testid="import-back">
                                {t('workspace.import.load.back.label')}
                            </Action>
                        ) : null}
                        {onOpenHistory && !load.unrecorded ? (
                            <Action onClick={onOpenHistory} data-testid="import-open-history">
                                {t('workspace.import.load.history.label')}
                            </Action>
                        ) : null}
                        <Action onClick={resetImport} data-testid="import-another">
                            {t('workspace.import.load.another.label')}
                        </Action>
                        {created === 'no' || created === 'unknown' ? null : (
                            <Action primary={status === 'done'} icon={<LuDatabase size={15} />} onClick={onOpenTable} data-testid="import-open-table">
                                {t('workspace.import.load.open-table.label')}
                            </Action>
                        )}
                        {status === 'done' ? null : (
                            <Action primary onClick={continueLoad} data-testid="import-continue">
                                {created === 'no' ? t('new-board.try-again.label') : t('workspace.import.load.continue.label')}
                            </Action>
                        )}
                    </>
                )}
            </StepFoot>
            {sIsAsking && status === 'running' ? (
                <Modal.Root isOpen onClose={() => setIsAsking(false)} className={dialog.typeface} data-testid="import-stop-dialog">
                    <Modal.Header>
                        <Modal.Title>{t('workspace.import.stop.title')}</Modal.Title>
                        <Modal.Close />
                    </Modal.Header>
                    <Modal.Body>
                        <div>{t('workspace.import.stop.body', { table })}</div>
                    </Modal.Body>
                    <Modal.Footer>
                        <Button
                            variant="danger"
                            onClick={() => {
                                stopLoad();
                                setIsAsking(false);
                            }}
                            data-testid="import-stop-confirm"
                        >
                            {t('workspace.import.stop.label')}
                        </Button>
                        <Modal.Cancel className={dialog.plain} autoFocus>
                            {t('workspace.import.stop.keep.label')}
                        </Modal.Cancel>
                    </Modal.Footer>
                </Modal.Root>
            ) : null}
        </>
    );
};

const formatLeft = (aSeconds: number, t: TFunction) => {
    const sSeconds = Math.max(1, Math.round(aSeconds));
    return sSeconds < 90
        ? t('workspace.import.load.seconds.label', { seconds: sSeconds })
        : t('workspace.import.load.minutes.label', { minutes: count(Math.round(sSeconds / 60)) });
};
