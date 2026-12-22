import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { LuCircleCheck, LuCircleSlash, LuCircleX } from 'react-icons/lu';
import { ErrorHint, type ErrorHintProps } from './ErrorHint';
import { sqlDiagnosticText } from './sqlDiagnostic';
import { elapseText, rowsText, statementLine, type SqlResult } from './sqlResult';
import styles from './Sql.module.scss';

const LOOKS = {
    done: { label: (t: TFunction) => t('new-board.done.label'), Icon: LuCircleCheck },
    failed: { label: (t: TFunction) => t('workspace.history.failed.label'), Icon: LuCircleX },
    cancelled: { label: (t: TFunction) => t('resource-status.stopped.label'), Icon: LuCircleSlash },
} as const;

export interface ResultLogProps extends Omit<ErrorHintProps, 'result'> {
    results: readonly SqlResult[];
    onShow: (aKey: string) => void;
}

/** What the last run did, statement by statement. */
export const ResultLog = ({ results, onShow, ...hint }: ResultLogProps) => {
    const { t } = useTranslation();
    return (
        <ol className={styles.log} data-testid="sql-log">
            {results.map((aResult) => {
                const { label, Icon } = LOOKS[aResult.status];
                return (
                    <li key={aResult.key}>
                        <span className={styles[aResult.status]}>
                            <Icon size={14} />
                            {label(t)}
                        </span>
                        <div>
                            <code>{statementLine(aResult.statement.text)}</code>
                            {aResult.status === 'failed' ? (
                                <>
                                    <p>
                                        {t('workspace.sql.error-line.label', { line: aResult.statement.beginLine })} {sqlDiagnosticText(aResult.error ?? '', t)}
                                    </p>
                                    <ErrorHint result={aResult} {...hint} />
                                </>
                            ) : aResult.status === 'done' ? (
                                <p>
                                    {[aResult.data ? rowsText(aResult.data.rows.length, t) : '', elapseText(aResult.elapse)].filter(Boolean).join(' · ')}
                                    {results.length > 1 && aResult.data ? (
                                        <button type="button" className={styles.link} onClick={() => onShow(aResult.key)}>
                                            {t('workspace.sql.show-result.label')}
                                        </button>
                                    ) : null}
                                </p>
                            ) : null}
                        </div>
                    </li>
                );
            })}
        </ol>
    );
};
