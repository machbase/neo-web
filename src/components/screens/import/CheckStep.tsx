import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { LuRefreshCw, LuTriangleAlert } from 'react-icons/lu';
import { Checkbox, Screen } from '@/design-system/components';
import { TaggedText } from '@/i18n/TaggedText';
import { useShortTime } from '@/utils/shortTime';
import { timeFormats } from './importTime';
import {
    clearTableSql,
    goToStep,
    isTyped,
    loadColumns,
    loadedBefore,
    retryCheck,
    setErrorPolicy,
    setWriteMode,
    shownTime,
    startLoad,
    tableDisplayPath,
    tableSqlPath,
    type ErrorPolicy,
    type ImportState,
    type WriteMode,
} from './importStore';
import { Action, CardTitle, Progress, Segments, StepFoot } from './parts';
import { count, rowsText, say } from './text';
import { ProblemsCard } from './ProblemsCard';
import styles from './Import.module.scss';

const Figure = ({ label, value, unit, note, warn }: { label: string; value: number; unit: string; note: string; warn?: boolean }) => (
    <Screen.Card>
        <div className={styles.figure}>
            <span className={warn ? styles.warn : undefined}>{label}</span>
            <b>
                {count(value)}
                {/* the space is the unit's: as wide as its letters ask */}
                <small> {unit}</small>
            </b>
            <small title={note}>{note}</small>
        </div>
    </Screen.Card>
);

/** The third step (#1610): every row read as it would be saved. Nothing is written. */
export const CheckStep = ({ state }: { state: ImportState }) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { check, files, options, isNew, newTable, table } = state;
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
                    <div className={styles.cards}>
                        <Screen.Card title={t('workspace.import.checking.title')}>
                            <Progress label={t('workspace.import.checking.aria-label')} value={sRead / Math.max(sSize, 1)} />
                            <p className={styles.quiet}>
                                {t('workspace.import.checking.done.label', { rows: rowsText((check?.ok ?? 0) + (check?.left ?? 0), t) })}
                            </p>
                        </Screen.Card>
                    </div>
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
                        <Action icon={<LuRefreshCw size={15} />} onClick={retryCheck} data-testid="import-check-retry">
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
    const sIsReplace = !isNew && state.writeMode === 'replace';
    // what is in the table is gone before these rows are saved
    const sBefore = sIsReplace ? [] : loadedBefore(state);
    const sHasBoth = check.times.length > 1;
    // beside the times in UTC it is the others' format
    const sIsBesideUtc = check.times.length === 2 && check.times.some(({ as }) => as === 'utc');
    // it says itself what its times are: only the zone of those without one is asked for
    const sIsTyped = isTyped(state);
    const sIsVolatile = (isNew ? newTable.kind : table!.kind) === 'VOLATILE';
    const sErrorLabel = t('workspace.import.error-policy.label');
    const sWriteLabel = t('workspace.import.write-mode.label');
    const sAbortBlocked = state.errorPolicy === 'abort' && check.left > 0;
    const sReplaceUnconfirmed = sIsReplace && !sConfirmReplace;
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
                    {sBefore.length ? (
                        <div className={styles.before} role="alert" data-testid="import-loaded-before">
                            <LuTriangleAlert size={16} className={styles.warnIcon} aria-hidden />
                            <div>
                                {sBefore.map(({ name, saved, at }, i) => (
                                    // two files of one name can both be in the table
                                    <p key={i}>
                                        {t('workspace.import.result.before.message', {
                                            file: name,
                                            table: sName,
                                            time: shortTime(at),
                                            rows: rowsText(saved, t),
                                        })}
                                    </p>
                                ))}
                                <p>{t('workspace.import.result.before.hint')}</p>
                                <Checkbox
                                    label={t('workspace.import.result.again.label')}
                                    checked={sAgain}
                                    onChange={(aEvent) => setAgain(aEvent.target.checked)}
                                    data-testid="import-load-again"
                                />
                            </div>
                        </div>
                    ) : null}
                    <div className={styles.figures}>
                        <Figure
                            label={t('workspace.import.result.save.label')}
                            value={check.ok}
                            unit={t('workspace.import.result.rows-unit.label', { count: check.ok })}
                            note={
                                isNew
                                    ? t('workspace.import.result.new-table.hint', { table: sName })
                                    : sIsReplace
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
                    {check.times.map(({ as, text, ns }) => {
                        const sSaved = shownTime(ns);
                        return (
                            <div key={as} className={styles.line} data-testid="import-time-reading">
                                <span>
                                    {as === 'utc' ? (
                                        <TaggedText
                                            i18nKey={sHasBoth ? 'workspace.import.result.utc-both.body' : 'workspace.import.result.utc.body'}
                                            values={{ zone: sSaved.zone }}
                                            components={{ zone: <b /> }}
                                        />
                                    ) : as === 'zone' ? (
                                        <TaggedText
                                            i18nKey={sHasBoth ? 'workspace.import.result.local-both.body' : 'workspace.import.result.local.body'}
                                            values={{ zone: options.timeZone }}
                                            components={{ zone: <b /> }}
                                        />
                                    ) : (
                                        <TaggedText
                                            i18nKey={
                                                sIsBesideUtc && as !== 'iso' ? 'workspace.import.result.unix-both.body' : 'workspace.import.result.unix.body'
                                            }
                                            values={{
                                                format: as === 'custom' ? options.customTimePattern : timeFormats(t).find(({ value }) => value === as)!.label,
                                            }}
                                            components={{ format: <b /> }}
                                        />
                                    )}
                                </span>
                                <span className={styles.mono}>
                                    {text} → {sSaved.text} ({sSaved.zone})
                                </span>
                                {/* a moment is a moment: there is nothing to change */}
                                {as === 'utc' || (sIsTyped && as !== 'zone') ? null : (
                                    <button type="button" className={styles.link} onClick={() => goToStep(0)} data-testid="import-time-change">
                                        {t('workspace.import.result.change.label')}
                                    </button>
                                )}
                            </div>
                        );
                    })}
                    {check.isUnitUnsure ? (
                        <div className={styles.line} data-testid="import-time-unsure">
                            <LuTriangleAlert size={16} className={styles.warnIcon} />
                            <span>{t('workspace.import.result.unit-unsure.message')}</span>
                            <button type="button" className={styles.link} onClick={() => goToStep(0)} data-testid="import-time-unsure-change">
                                {t('workspace.import.result.change.label')}
                            </button>
                        </div>
                    ) : null}
                    {sIsVolatile ? (
                        <div className={styles.line}>
                            <LuTriangleAlert size={16} className={styles.warnIcon} />
                            <span>{t('workspace.import.result.volatile.message', { table: sName })}</span>
                        </div>
                    ) : null}
                    <div className={`${styles.part} ${styles.natural}`}>
                        <Screen.Card flush title={<CardTitle>{t('workspace.import.result.options.title')}</CardTitle>}>
                            <div className={styles.options}>
                                <div className={styles.fields}>
                                    <div>
                                        <span>{sErrorLabel}</span>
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
                                    {!isNew ? (
                                        <div>
                                            <span>{sWriteLabel}</span>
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
                                    ) : null}
                                </div>
                                {sIsReplace ? (
                                    <div className={styles.before} role="alert" data-testid="import-replace-warning">
                                        <LuTriangleAlert size={16} className={styles.warnIcon} aria-hidden />
                                        <div>
                                            <p>
                                                {t('workspace.import.replace.warning.body', { table: sName })}{' '}
                                                <code className={styles.mono}>{clearTableSql(table!.kind, tableSqlPath(table!))}</code>
                                            </p>
                                            <Checkbox
                                                label={t('workspace.import.replace.confirm.label', { table: sName })}
                                                checked={sConfirmReplace}
                                                onChange={(aEvent) => setConfirmReplace(aEvent.target.checked)}
                                                data-testid="import-replace-confirm"
                                            />
                                        </div>
                                    </div>
                                ) : null}
                            </div>
                        </Screen.Card>
                    </div>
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
