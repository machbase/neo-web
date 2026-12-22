import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { LuTriangleAlert } from 'react-icons/lu';
import { Checkbox, Screen } from '@/design-system/components';
import { TaggedText } from '@/i18n/TaggedText';
import { useShortTime } from '@/utils/shortTime';
import { timeFormats } from './importTime';
import { goToStep, isTyped, loadColumns, loadedBefore, retryCheck, shownTime, startLoad, tableLabel, type ImportState } from './importStore';
import { Action, Progress, StepFoot } from './parts';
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
    const { check, files, options, isNew, newTable, table } = state;
    const [sAgain, setAgain] = useState(false);
    const sName = tableLabel(state);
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
    const sBefore = loadedBefore(state);
    const sFormat = timeFormats(t).find(({ value }) => value === options.timeFormat)!.label;
    const sHasZone = options.timeFormat === 'iso' || options.timeFormat === 'compact';
    const sHasBoth = check.times.length > 1;
    const sIsTyped = isTyped(state);
    const sIsVolatile = (isNew ? newTable.kind : table!.kind) === 'VOLATILE';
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
                    {check.times.map(({ clock, text, ns }) => {
                        const sSaved = shownTime(ns);
                        return (
                            <div key={clock ?? 'file'} className={styles.line} data-testid="import-time-reading">
                                <span>
                                    {clock === 'utc' ? (
                                        <TaggedText
                                            i18nKey={sHasBoth ? 'workspace.import.result.utc-both.body' : 'workspace.import.result.utc.body'}
                                            values={{ zone: sSaved.zone }}
                                            components={{ zone: <b /> }}
                                        />
                                    ) : sHasZone || clock ? (
                                        <TaggedText
                                            i18nKey={sHasBoth ? 'workspace.import.result.local-both.body' : 'workspace.import.result.local.body'}
                                            values={{ zone: options.timeZone }}
                                            components={{ zone: <b /> }}
                                        />
                                    ) : (
                                        <TaggedText
                                            i18nKey={sHasBoth ? 'workspace.import.result.unix-both.body' : 'workspace.import.result.unix.body'}
                                            values={{ format: sFormat }}
                                            components={{ format: <b /> }}
                                        />
                                    )}
                                </span>
                                <span className={styles.mono}>
                                    {text} → {sSaved.text} ({sSaved.zone})
                                </span>
                                {/* a moment is a moment: there is nothing to change */}
                                {clock === 'utc' || (sIsTyped && !clock) ? null : (
                                    <button type="button" className={styles.link} onClick={() => goToStep(0)} data-testid="import-time-change">
                                        {t('workspace.import.result.change.label')}
                                    </button>
                                )}
                            </div>
                        );
                    })}
                    {sIsVolatile ? (
                        <div className={styles.line}>
                            <LuTriangleAlert size={16} className={styles.warnIcon} />
                            <span>{t('workspace.import.result.volatile.message', { table: sName })}</span>
                        </div>
                    ) : null}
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
            <StepFoot
                message={
                    check.ok ? t('workspace.import.result.undo.message') : <span className={styles.failed}>{t('workspace.import.result.none.message')}</span>
                }
            >
                {back}
                <Action primary disabled={!check.ok || (sBefore.length > 0 && !sAgain)} onClick={startLoad} data-testid="import-load">
                    {t('workspace.import.result.load.label', { rows: rowsText(check.ok, t), table: sName })}
                </Action>
            </StepFoot>
        </>
    );
};
