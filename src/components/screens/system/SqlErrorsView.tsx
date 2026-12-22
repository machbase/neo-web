import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Screen } from '@/design-system/components';
import { getSqlErrors, onSqlErrors } from '@/api/repository/sqlErrors';
import { isCurUserEqualAdmin } from '@/utils';
import { useHomeOpen } from '../home/useHomeOpen';
import { dayClock } from '../monitor/monitorFormat';
import styles from '../monitor/Monitor.module.scss';

/** The SQL that failed in the SQL editor since this sign-in, newest first. */
export const SqlErrorsView = () => {
    const { t } = useTranslation();
    const sErrors = useSyncExternalStore(onSqlErrors, getSqlErrors);
    const open = useHomeOpen();
    // a new unsaved tab holding the statement, not run
    const openSql = (code: string) =>
        open.example({
            id: 'sql-error',
            build: () => ({ type: 'sql', name: 'SQL', path: '', code, savedCode: false }),
        });
    // the history is SYS's table
    const sHistory = isCurUserEqualAdmin() ? (
        <button type="button" className={styles.link} onClick={() => open.screen('history')} data-testid="system-errors-history">
            {t('workspace.system.errors-history.label')}
        </button>
    ) : null;
    if (!sErrors.length)
        return (
            <Screen.State variant="empty" title={t('workspace.system.errors-empty.title')} actions={sHistory}>
                {t('workspace.system.errors-empty.body')}
            </Screen.State>
        );
    return (
        <div className={styles.sheet}>
            <div className={styles.rows}>
                <table className={`${styles.table} ${styles.fixed}`} data-testid="system-errors">
                    <colgroup>
                        <col style={{ width: 130 }} />
                        <col />
                        <col />
                        <col style={{ width: 124 }} />
                    </colgroup>
                    <thead>
                        <tr>
                            <th>{t('range-editor.time.label')}</th>
                            <th>{t('new-board.card.sql.title')}</th>
                            <th>{t('tql-ui.error.label')}</th>
                            <th aria-label={t('new-board.open.label')} />
                        </tr>
                    </thead>
                    <tbody>
                        {sErrors.map(({ id, at, sql, error }) => (
                            <tr key={id}>
                                <td className={styles.quiet}>{dayClock(at, Date.now())}</td>
                                {sql ? (
                                    <>
                                        <td className={styles.mono} title={sql}>
                                            {sql.replace(/\s+/g, ' ')}
                                        </td>
                                        <td className={styles.errorText} title={error}>
                                            {error}
                                        </td>
                                        <td className={styles.number}>
                                            <button type="button" className={styles.link} onClick={() => openSql(sql)} data-testid="system-errors-open">
                                                {t('workspace.history.open.label')}
                                            </button>
                                        </td>
                                    </>
                                ) : (
                                    <td className={styles.quiet} colSpan={3}>
                                        {t('workspace.system.errors-hidden.message')}
                                    </td>
                                )}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <div className={styles.foot}>
                <span>{t('workspace.system.errors-total.label', { total: sErrors.length })}</span>
                {sHistory}
            </div>
        </div>
    );
};
