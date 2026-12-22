import type { TFunction } from 'i18next';
import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCircle, LuCircleAlert, LuCircleCheck, LuCircleMinus, LuCircleX, LuLoaderCircle } from 'react-icons/lu';
import { SETUP, type SetupFailure, type SetupNote, type SetupStep, type SysTableSpec } from '@/api/repository/sysTableSetup';
import { formatDuration } from '../history/historyModel';
import styles from './SetupSteps.module.scss';

const LOOKS: Readonly<Record<SetupStep['state'], ComponentType>> = {
    wait: LuCircle,
    run: LuLoaderCircle,
    ok: LuCircleCheck,
    pass: LuCircleMinus,
    fail: LuCircleX,
    unknown: LuCircleAlert,
};

const countText = ({ columns, indexes }: { columns: number; indexes: number }, t: TFunction) => {
    const sColumns = t('workspace.setup.columns.label', { count: columns });
    const sIndexes = t('workspace.setup.indexes-count.label', { count: indexes });
    return columns && indexes ? t('workspace.setup.both.label', { columns: sColumns, indexes: sIndexes }) : columns ? sColumns : sIndexes;
};

const noteText = (aNote: SetupNote, t: TFunction) => {
    if (typeof aNote === 'object') return t('workspace.setup.match.hint', { parts: countText(aNote, t) });
    if (aNote === 'skipped') return t('workspace.setup.pass.aria-label');
    return t(`workspace.setup.${aNote}.hint`);
};

const failureText = ({ cause, reason, problem }: SetupFailure, t: TFunction) => {
    if (cause === 'unanswered') return t('workspace.setup.lost.error');
    if (!problem) return reason;
    if (typeof problem === 'object') return t('workspace.setup.mismatch.error', { count: problem.columns + problem.indexes, parts: countText(problem, t) });
    if (problem === 'no-response') return t('workspace.no-response.error');
    return t(`workspace.setup.${problem}.error`);
};

export interface SetupStepsProps {
    spec: SysTableSpec;
    /** The last step: the use the table is made for. */
    use: { name: string; note: string };
    steps: readonly SetupStep[];
    failure?: SetupFailure;
    /** In a dialog. */
    narrow?: boolean;
}

/** Making a table, step by step (#1610): how each went, where it began and how long it took, and why one stopped. */
export const SetupSteps = ({ spec, use, steps, failure, narrow }: SetupStepsProps) => {
    const { t } = useTranslation();
    const sIndexNames = spec.indexes.length === 1 ? spec.indexes[0].name : spec.indexes.map(({ name }) => name.replace(spec.name, '')).join(', ');
    const sNames = [
        { name: t('workspace.setup.check.label'), note: t('workspace.setup.check.hint') },
        { name: t('workspace.setup.table.label'), note: spec.name },
        { name: spec.indexes.length === 1 ? t('workspace.setup.index.label') : t('workspace.setup.indexes.label', { total: spec.indexes.length }), note: sIndexNames },
        { name: t('workspace.setup.shape.label'), note: t('workspace.setup.shape.hint') },
        use,
    ];
    // room is kept on the right while there is more to come
    const sTotal = steps.reduce((aSum, { ms }) => aSum + ms, 0) * (steps.some(({ state }) => state === 'run') ? 1.25 : 1) || 1;

    return (
        <ol className={`${styles.steps} ${narrow ? styles.narrow : ''}`} data-testid="setup-steps">
            {sNames.map(({ name, note }, aIndex) => {
                const { state, ms, note: sFound } = steps[aIndex] ?? { state: 'wait', ms: 0 };
                const Icon = LOOKS[state];
                const sFrom = (steps.slice(0, aIndex).reduce((aSum, aStep) => aSum + aStep.ms, 0) / sTotal) * 100;
                const sStopped = failure?.at === aIndex ? failure : undefined;
                return (
                    <li key={aIndex} className={styles[state]} data-state={state}>
                        <span className={styles.icon} role="img" aria-label={t(`workspace.setup.${state}.aria-label`)}>
                            <Icon />
                        </span>
                        <div>
                            <b>{name}</b>
                            {sStopped ? null : <small>{sFound === undefined ? note : typeof sFound === 'string' ? sFound : noteText(sFound.found, t)}</small>}
                        </div>
                        <u aria-hidden="true">
                            {ms || state === 'run' ? (
                                <i style={{ marginLeft: `min(${sFrom}%, calc(100% - 3px))`, width: `${ms ? (ms / sTotal) * 100 : 100 - sFrom}%` }} />
                            ) : null}
                        </u>
                        <em>{ms ? formatDuration(ms) : ''}</em>
                        {sStopped ? <p>{failureText(sStopped, t)}</p> : null}
                        {sStopped && aIndex === SETUP.shape && sStopped.diffs.length ? (
                            <table data-testid="setup-diffs">
                                <thead>
                                    <tr>
                                        <th scope="col">{t('common.name.label')}</th>
                                        <th scope="col">{t('workspace.setup.needed.label')}</th>
                                        <th scope="col">{t('workspace.setup.found.label')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {sStopped.diffs.map((aDiff) => (
                                        <tr key={aDiff.name}>
                                            <td>{aDiff.name}</td>
                                            <td>{aDiff.expected}</td>
                                            <td className={styles.found}>{aDiff.found || t('database-ui.none.label')}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        ) : null}
                    </li>
                );
            })}
        </ol>
    );
};
