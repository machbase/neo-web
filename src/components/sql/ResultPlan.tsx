import { useEffect, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { LuTimer } from 'react-icons/lu';
import { getTqlChart } from '@/api/repository/machiot';
import { Button, Modal, Screen } from '@/design-system/components';
import { useAbortController } from '@/hooks/useAbortController';
import { sqlBasicFormatter } from '@/utils/sqlFormatter';
import { sqlDiagnosticText, type SqlDiagnostic } from './sqlDiagnostic';
import { count, engineTimes, isSelect, planSteps, readAnswer, withoutLeadingComments, type EngineTime, type PlanStep, type SqlResult } from './sqlResult';
import styles from './Sql.module.scss';

type Reading<T> = { status: 'none' } | { status: 'reading' } | { status: 'failed'; reason?: SqlDiagnostic } | { status: 'ok'; value: T };

/** All of the plan's lines: `EXPLAIN FULL` answers about 260. */
const PLAN_LINES = 5000;

/** `reason` is absent when the server answered without a plan. */
const reasonText = (aReason: SqlDiagnostic | undefined, t: TFunction) =>
    aReason === undefined ? t('workspace.sql.plan-empty.error') : sqlDiagnosticText(aReason, t);

/** How the engine runs a SELECT, and how long each part took. Mounted for each result (`key`). */
export const ResultPlan = ({ result }: { result: SqlResult }) => {
    const { t } = useTranslation();
    const [sPlan, setPlan] = useState<Reading<PlanStep[]>>({ status: 'none' });
    const [sTimes, setTimes] = useState<Reading<EngineTime[]>>({ status: 'none' });
    const [sIsAsking, setAsking] = useState(false);
    const { createSignal } = useAbortController();
    const { statement } = result;
    const sIsSelect = isSelect(statement);

    const explain = async <T,>(aWord: string, aRead: (aRows: unknown[][]) => T, aSet: (aReading: Reading<T>) => void) => {
        const signal = createSignal(aWord);
        aSet({ status: 'reading' });
        try {
            // a comment before the SELECT is a syntax error after EXPLAIN
            const sSql = `${aWord} ${withoutLeadingComments(statement.text)}`;
            const { data, error } = readAnswer(
                await getTqlChart(sqlBasicFormatter(sSql, 1, result.timeFormat, result.timeZone, PLAN_LINES, statement.env), undefined, signal),
            );
            aSet(data ? { status: 'ok', value: aRead(data.rows) } : { status: 'failed', reason: error });
        } catch (e: any) {
            if (!signal.aborted) aSet({ status: 'failed', reason: e?.message || { kind: 'request-failed' } });
        }
    };

    useEffect(() => {
        if (sIsSelect) void explain('EXPLAIN', planSteps, setPlan);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [statement, sIsSelect]);

    if (!sIsSelect) {
        return (
            <Screen.State variant="empty" title={t('workspace.sql.no-plan.title')}>
                {t('workspace.sql.no-plan.body')}
            </Screen.State>
        );
    }
    const sLongest = sTimes.status === 'ok' ? (sTimes.value[0]?.ms ?? 1) : 1;
    return (
        <div className={styles.plan} data-testid="sql-plan">
            <section>
                <h4>{t('workspace.history.plan.title')}</h4>
                {sPlan.status === 'ok' ? (
                    <ol>
                        {sPlan.value.map(({ text, depth }, i) => (
                            <li key={i} style={{ paddingLeft: depth * 18 }}>
                                {text}
                            </li>
                        ))}
                    </ol>
                ) : (
                    <p className={styles.quiet}>{sPlan.status === 'failed' ? t('workspace.sql.plan.error', { reason: reasonText(sPlan.reason, t) }) : t('workspace.sql.plan.message')}</p>
                )}
            </section>
            <section>
                <h4>
                    {t('workspace.sql.engine-time.title')}
                    {sTimes.status === 'ok' ? <small>{t('workspace.sql.engine-time.hint')}</small> : null}
                </h4>
                {sTimes.status === 'ok' ? (
                    sTimes.value.length ? (
                        sTimes.value.map(({ name, count: aTimes, ms }) => (
                            <div key={name} className={styles.time}>
                                <span title={name}>{name}</span>
                                <i>
                                    <u style={{ width: `${Math.max(1, (ms / sLongest) * 100)}%` }} />
                                </i>
                                <b>{ms < 1 ? ms.toFixed(3) : ms.toFixed(1)} ms</b>
                                <small>×{count(aTimes)}</small>
                            </div>
                        ))
                    ) : (
                        <p className={styles.quiet}>{t('workspace.sql.engine-time.message')}</p>
                    )
                ) : (
                    <>
                        <p className={styles.quiet} role={sTimes.status === 'failed' ? 'alert' : undefined}>
                            {sTimes.status === 'failed'
                                ? t('workspace.sql.engine-time.error', { reason: reasonText(sTimes.reason, t) })
                                : t('workspace.sql.engine-time.body')}
                        </p>
                        <Button
                            variant="secondary"
                            size="sm"
                            className={styles.button}
                            icon={<LuTimer size={15} />}
                            loading={sTimes.status === 'reading'}
                            onClick={() => setAsking(true)}
                            data-testid="sql-plan-measure"
                        >
                            {t('workspace.sql.measure.label')}
                        </Button>
                    </>
                )}
            </section>
            {sIsAsking ? (
                <Modal.Root isOpen onClose={() => setAsking(false)} className={styles.dialog} data-testid="sql-plan-measure-dialog">
                    <Modal.Header>
                        <Modal.Title>{t('workspace.sql.measure.label')}</Modal.Title>
                        <Modal.Close />
                    </Modal.Header>
                    <Modal.Body>
                        <div>{t('workspace.sql.measure.body')}</div>
                    </Modal.Body>
                    <Modal.Footer>
                        <Modal.Confirm
                            autoFocus
                            onClick={() => {
                                setAsking(false);
                                void explain('EXPLAIN FULL', engineTimes, setTimes);
                            }}
                            data-testid="confirm"
                        >
                            {t('workspace.sql.run-again.label')}
                        </Modal.Confirm>
                        <Modal.Cancel>{t('common.cancel.label')}</Modal.Cancel>
                    </Modal.Footer>
                </Modal.Root>
            ) : null}
        </div>
    );
};
