import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { LuCircleAlert, LuCircleCheck, LuCircleStop, LuDatabase, LuLoaderCircle, LuTriangleAlert } from 'react-icons/lu';
import { Button, Modal, Screen } from '@/design-system/components';
import { formatDuration } from '../history/historyModel';
import {
    backFromLoad,
    canGoBack,
    continueLoad,
    isLoading,
    resetImport,
    savedRows,
    stopLoad,
    sumOf,
    tableDisplayPath,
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
    clearing: { Icon: LuLoaderCircle, text: (t: TFunction) => t('workspace.import.load.clearing.label'), look: styles.run },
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
const Outcome = ({ load, files, table }: { load: LoadState; files: ImportState['files']; table: string }) => {
    const { t } = useTranslation();
    const { cause, reason, created, cleared, unknownRows } = load;
    const sSaved = savedRows(load);
    const sUnknown = sumOf(load, 'unknown');
    const sHolds = sSaved
        ? t('workspace.import.outcome.saved.body', { count: sSaved, rows: rowsText(sSaved, t), table })
        : cleared === 'yes'
          ? sUnknown
              ? t('workspace.import.outcome.cleared-unknown.body', { table })
              : t('workspace.import.outcome.cleared-none.body', { table })
          : t('workspace.import.outcome.none.body', { table });
    return (
        <div className={styles.outcome} role="alert" data-testid="import-outcome">
            {cleared === 'unknown' ? (
                <p>{t('workspace.import.outcome.unknown-clear.body', { table })}</p>
            ) : cause === 'table-check' || cause === 'table-changed' ? (
                <>
                    {cause === 'table-check' ? <p>{t('workspace.import.outcome.table-check.body', { table })}</p> : null}
                    <p>{cleared === 'yes' ? sHolds : t('workspace.import.outcome.none.body', { table })}</p>
                </>
            ) : cause === 'create' ? (
                <p>
                    {created === 'unknown'
                        ? t('workspace.import.outcome.unknown-table.body', { table })
                        : t('workspace.import.outcome.not-created.body', { table })}
                </p>
            ) : cause === 'clear' ? (
                <p>{t('workspace.import.outcome.not-cleared.body', { table })}</p>
            ) : (
                <>
                    {cause === 'refused' ? (
                        <p>{load.errorPolicy === 'abort' ? t('workspace.import.outcome.aborted.body') : t('workspace.import.outcome.refused.body')}</p>
                    ) : null}
                    {cause === 'unasked' ? <p>{t('workspace.import.outcome.unasked.body')}</p> : null}
                    {cause === 'unanswered' ? <p>{t('workspace.import.outcome.unanswered.body')}</p> : null}
                    <p>
                        {created === 'yes' ? `${t('workspace.import.outcome.created.body', { table })} ` : ''}
                        {sHolds}
                    </p>
                </>
            )}
            {unknownRows.map(({ file, from, to }) => {
                const sRange = { from: count(from), to: count(to), file: files[file].file.name };
                return (
                    <p key={`${file}:${from}`}>
                        {cause === 'table-changed' ? t('workspace.import.outcome.lines-check.body', sRange) : t('workspace.import.outcome.lines.body', sRange)}
                    </p>
                );
            })}
            {reason ? <p className={styles.mono}>{say(reason, t)}</p> : null}
        </div>
    );
};

const loadMessage = (load: LoadState, table: string, aSaved: number, t: TFunction) => {
    const { status, cause, created, cleared } = load;
    if (status === 'clearing') return t('workspace.import.load.clearing.message', { table });
    if (status === 'creating' || status === 'running') return t('workspace.import.load.running.message');
    if (status === 'stopping') return t('workspace.import.load.stopping.message');
    if (status === 'done') return t('workspace.import.load.done.message', { rows: rowsText(aSaved, t), table });
    if (status === 'failed') {
        if (cause === 'table-changed')
            return canGoBack(load) ? t('workspace.import.load.table-changed-back.message') : t('workspace.import.load.table-changed.message');
        if (cleared === 'unknown') return t('workspace.import.load.unknown-clear.message');
        if (cleared === 'no') return t('workspace.import.load.not-cleared.message');
    }
    if (created === 'no') return t('workspace.import.load.not-created.message');
    if (created === 'unknown') return t('workspace.import.load.unknown-table.message');
    return t('workspace.import.load.continue.message');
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
    const { status, total, table, ms, created, cleared } = load;
    useEffect(() => {
        if (status !== 'running') setIsAsking(false);
    }, [status]);
    const sDisplayTable = tableDisplayPath(state) || table;
    const sSaved = savedRows(load);
    const sRefused = sumOf(load, 'refused');
    const sLeft = sumOf(load, 'left') + sRefused;
    const sDealt = sSaved + sRefused + sumOf(load, 'unknown');
    const sIsGoing = isLoading(load);
    const { Icon, text, look } = STATUS[status === 'done' && (sLeft || load.unknownRows.length) ? 'partly' : status];
    const sSpeed = ms ? (sDealt / ms) * 1000 : 0;
    const sFacts: [string, string][] = [
        [t('workspace.import.load.speed.label'), sSpeed ? t('workspace.import.load.speed.message', { rows: count(Math.round(sSpeed)) }) : '–'],
        sIsGoing
            ? [t('workspace.import.load.time-left.label'), sSpeed ? formatLeft((total - sDealt) / sSpeed, t) : '–']
            : [t('workspace.import.load.time-taken.label'), ms ? formatDuration(ms) : '–'],
        [t('workspace.import.load.left.label'), rowsText(sLeft, t)],
        [t('workspace.import.table.title'), sDisplayTable],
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
                    {status === 'failed' || load.unknownRows.length ? <Outcome load={load} files={state.files} table={sDisplayTable} /> : null}
                    <Screen.Card flush title={<CardTitle>{t('workspace.import.load.files.title')}</CardTitle>}>
                        <Screen.Table columns={sColumns} rows={load.files} rowKey={(aFile) => String(load.files.indexOf(aFile))} />
                    </Screen.Card>
                    {!sIsGoing && sLeft ? <ProblemsCard problems={load.problems} total={sLeft} /> : null}
                </div>
            </Screen.Body>
            <StepFoot message={loadMessage(load, sDisplayTable, sSaved, t)}>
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
                        {status === 'done' || load.cause === 'table-changed' ? null : (
                            <Action primary onClick={continueLoad} data-testid="import-continue">
                                {created === 'no' || cleared === 'no' ? t('new-board.try-again.label') : t('workspace.import.load.continue.label')}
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
                        <div>{t('workspace.import.stop.body', { table: sDisplayTable })}</div>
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
