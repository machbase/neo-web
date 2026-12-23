import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { LuTriangleAlert } from 'react-icons/lu';
import { Checkbox, Screen } from '@/design-system/components';
import { useShortTime } from '@/utils/shortTime';
import {
    clearTableSql,
    goToStep,
    loadColumns,
    loadedBefore,
    retryCheck,
    setErrorPolicy,
    setWriteMode,
    startLoad,
    tableDisplayPath,
    tableSqlPath,
    type ErrorPolicy,
    type ImportState,
    type WriteMode,
} from './importStore';
import { Action, Progress, Segments, StepFoot } from './parts';
import { count, rowsText, say } from './text';
import { ProblemsCard } from './ProblemsCard';
import styles from './Import.module.scss';

const Figure = ({ label, value, unit, note, warn }: { label: string; value: number; unit: string; note: string; warn?: boolean }) => (
    <Screen.Card>
        <div className={styles.figure}>
            <span className={warn ? styles.warn : undefined}>{label}</span>
            <b>
                {count(value)} <small>{unit}</small>
            </b>
            <small title={note}>{note}</small>
        </div>
    </Screen.Card>
);

/** The third step (#1610): every row read as it would be saved. Nothing is written. */
export const CheckStep = ({ state }: { state: ImportState }) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { check, files, isNew, newTable, table } = state;
    const [sAgain, setAgain] = useState(false);
    const [sConfirmReplace, setConfirmReplace] = useState(false);
    useEffect(() => setConfirmReplace(false), [state.writeMode, table?.database, table?.user, table?.name, table?.id]);
    const sName = tableDisplayPath(state);
    const back = (
        <Action onClick={() => goToStep(1)} data-testid="import-back">
            {t('workspace.import.back.label')}
        </Action>
    );
    if (!check || check.status === 'running') {
        const sSize = files.reduce((aSum, { file }) => aSum + file.size, 0);
        const sRead = check?.read ?? 0;
        return (
            <>
                <Screen.Body>
                    <Screen.Card title={t('workspace.import.checking.title')}>
                        <Progress label={t('workspace.import.checking.aria-label')} value={sRead / Math.max(sSize, 1)} />
                        <p className={styles.quiet}>
                            {t('workspace.import.checking.done.label', { rows: rowsText((check?.ok ?? 0) + (check?.left ?? 0), t) })}
                        </p>
                    </Screen.Card>
                </Screen.Body>
                <StepFoot message={t('workspace.import.checking.unwritten.message')}>{back}</StepFoot>
            </>
        );
    }
    if (check.status === 'failed') {
        return (
            <>
                <Screen.State
                    variant="error"
                    title={t('workspace.import.checking.failed.title')}
                    actions={
                        <Action onClick={retryCheck} data-testid="import-check-retry">
                            {t('new-board.try-again.label')}
                        </Action>
                    }
                >
                    {say(check.reason, t)}
                </Screen.State>
                <StepFoot message={t('workspace.import.checking.failed.message')}>{back}</StepFoot>
            </>
        );
    }
    const sColumns = loadColumns(state);
    const sBefore = !isNew && state.writeMode === 'replace' ? [] : loadedBefore(state);
    const sIsVolatile = (isNew ? newTable.kind : table!.kind) === 'VOLATILE';
    const sErrorLabel = t('workspace.import.error-policy.label');
    const sWriteLabel = t('workspace.import.write-mode.label');
    const sAbortBlocked = state.errorPolicy === 'abort' && check.left > 0;
    const sReplaceUnconfirmed = !isNew && state.writeMode === 'replace' && !sConfirmReplace;
    const sBlocked = !check.ok || sAbortBlocked || sReplaceUnconfirmed || (sBefore.length > 0 && !sAgain);
    const sMessage = !check.ok ? (
        <span className={styles.failed}>{t('workspace.import.result.none.message')}</span>
    ) : sAbortBlocked ? (
        <span className={styles.failed}>{t('workspace.import.result.abort-blocked.message', { rows: rowsText(check.left, t) })}</span>
    ) : sReplaceUnconfirmed ? (
        t('workspace.import.result.replace-confirm.message', { table: sName })
    ) : (
        t('workspace.import.result.undo.message')
    );
    return (
        <>
            <Screen.Body>
                <div className={styles.cards}>
                    <div className={styles.figures}>
                        <Figure
                            label={t('workspace.import.result.save.label')}
                            value={check.ok}
                            unit={t('workspace.import.result.rows-unit.label', { count: check.ok })}
                            note={
                                isNew
                                    ? t('workspace.import.result.new-table.hint', { table: sName })
                                    : state.writeMode === 'replace'
                                      ? t('workspace.import.result.replace-table.hint', { table: sName })
                                      : t('workspace.import.result.table.hint', { table: sName })
                            }
                        />
                        <Figure
                            label={t('workspace.import.result.left.label')}
                            value={check.left}
                            unit={t('workspace.import.result.rows-unit.label', { count: check.left })}
                            note={check.left ? t('workspace.import.result.left.hint') : t('workspace.import.result.all.hint')}
                            warn={check.left > 0}
                        />
                        <Figure
                            label={t('workspace.import.result.fill.label')}
                            value={sColumns.length}
                            unit={t('workspace.import.result.columns-unit.label', { count: sColumns.length })}
                            note={sColumns.map(({ name }) => name).join(', ')}
                        />
                    </div>
                    {sIsVolatile ? (
                        <div className={styles.line}>
                            <LuTriangleAlert size={16} className={styles.warnIcon} />
                            <span>{t('workspace.import.result.volatile.message', { table: sName })}</span>
                        </div>
                    ) : null}
                    <Screen.Card title={t('workspace.import.result.options.title')}>
                        <div className={styles.cards}>
                            <div className={styles.fields}>
                                <span>{sErrorLabel}</span>
                                <div>
                                    <Segments<ErrorPolicy>
                                        label={sErrorLabel}
                                        options={[
                                            { value: 'skip', label: t('workspace.import.error-policy.skip.label') },
                                            { value: 'abort', label: t('workspace.import.error-policy.abort.label') },
                                        ]}
                                        value={state.errorPolicy}
                                        onChange={setErrorPolicy}
                                        testId="import-error-policy"
                                    />
                                </div>
                                {!isNew && table ? (
                                    <>
                                        <span>{sWriteLabel}</span>
                                        <div>
                                            <Segments<WriteMode>
                                                label={sWriteLabel}
                                                options={[
                                                    { value: 'append', label: t('workspace.import.write-mode.append.label') },
                                                    { value: 'replace', label: t('workspace.import.write-mode.replace.label') },
                                                ]}
                                                value={state.writeMode}
                                                onChange={setWriteMode}
                                                testId="import-write-mode"
                                            />
                                        </div>
                                    </>
                                ) : null}
                            </div>
                            {!isNew && table && state.writeMode === 'replace' ? (
                                <div className={styles.replaceWarning} role="alert" data-testid="import-replace-warning">
                                    <div>
                                        <LuTriangleAlert size={16} className={styles.warnIcon} />
                                        <span>
                                            {t('workspace.import.replace.warning.body', { table: sName })}{' '}
                                            <code className={styles.mono}>{clearTableSql(table.kind, tableSqlPath(table))}</code>
                                        </span>
                                    </div>
                                    <Checkbox
                                        label={t('workspace.import.replace.confirm.label', { table: sName })}
                                        checked={sConfirmReplace}
                                        onChange={(aEvent) => setConfirmReplace(aEvent.target.checked)}
                                        data-testid="import-replace-confirm"
                                    />
                                </div>
                            ) : null}
                        </div>
                    </Screen.Card>
                    {sBefore.length ? (
                        <div className={styles.line} role="alert" data-testid="import-loaded-before">
                            <LuTriangleAlert size={16} className={styles.warnIcon} />
                            <span>
                                {sBefore
                                    .map(({ name, saved, at }) =>
                                        t('workspace.import.result.before.message', {
                                            file: name,
                                            table: sName,
                                            time: shortTime(at),
                                            rows: rowsText(saved, t),
                                        }),
                                    )
                                    .join(' ')}{' '}
                                {t('workspace.import.result.before.hint')}
                            </span>
                            <Checkbox
                                label={t('workspace.import.result.again.label')}
                                checked={sAgain}
                                onChange={(aEvent) => setAgain(aEvent.target.checked)}
                                data-testid="import-load-again"
                            />
                        </div>
                    ) : null}
                    {check.left ? <ProblemsCard problems={check.problems} total={check.left} /> : null}
                </div>
            </Screen.Body>
            <StepFoot message={sMessage}>
                {back}
                <Action primary disabled={sBlocked} onClick={startLoad} data-testid="import-load">
                    {t('workspace.import.result.load.label', { rows: rowsText(check.ok, t), table: sName })}
                </Action>
            </StepFoot>
        </>
    );
};
