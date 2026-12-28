import { useTranslation } from 'react-i18next';
import { useRecoilValue } from 'recoil';
import { Screen } from '@/design-system/components';
import type { SessionsRead } from '@/api/repository/systemStatus';
import { gServerVersion } from '@/recoil/appStore';
import type { Polled } from '../monitor/usePolled';
import { Notice, RetryButton } from '../monitor/MetricsPage';
import { dayClock, reasonText, whole } from '../monitor/monitorFormat';
import styles from '../monitor/Monitor.module.scss';

/** The database sessions that are open. Web queries run in shared ones, so none of them can be told to be this screen's. */
export const SessionsView = ({ data, readAt = 0, reason, onRetry }: Polled<SessionsRead> & { onRetry: () => void }) => {
    const { t } = useTranslation();
    const sNeoVersion = useRecoilValue(gServerVersion);
    if (!data)
        return reason === undefined ? (
            <p className={styles.reading} role="status">
                {t('workspace.system.sessions-loading.message')}
            </p>
        ) : (
            <Screen.State variant="error" title={t('workspace.system.sessions-load.error')} actions={<RetryButton screen="system" onRetry={onRetry} />}>
                {reasonText(reason)}
            </Screen.State>
        );
    const { sessions, engine } = data;
    return (
        <>
            {reason !== undefined ? <Notice screen="system">{t('workspace.system.sessions-refresh.error', { reason: reasonText(reason) })}</Notice> : null}
            <div className={styles.sheet}>
                <div className={styles.rows}>
                    <table className={styles.table} data-testid="system-sessions">
                        <thead>
                            <tr>
                                <th>{t('workspace.system.session-id.label')}</th>
                                <th>{t('workspace.nav.account.label')}</th>
                                <th>{t('workspace.system.client.label')}</th>
                                <th>{t('series-editor.database.label')}</th>
                                <th>{t('workspace.system.login.label')}</th>
                                <th>{t('timezone.zone.label')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {sessions.map(({ id, user, client, address, database, loginAt, zone }) => (
                                <tr key={id}>
                                    <td>{id}</td>
                                    <td>{user}</td>
                                    <td>
                                        {client}
                                        <small>{address}</small>
                                    </td>
                                    <td>{database}</td>
                                    <td>{dayClock(loginAt, readAt)}</td>
                                    <td>{zone}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <div className={styles.foot}>
                    <span>{t('workspace.system.sessions-count.label', { count: sessions.length, countText: whole(sessions.length) })}</span>
                    <span data-testid="system-versions">
                        {[engine && t('workspace.system.engine.label', { version: engine }), sNeoVersion && `machbase-neo ${sNeoVersion}`].filter(Boolean).join(' · ')}
                    </span>
                </div>
            </div>
        </>
    );
};
