import { useTranslation } from 'react-i18next';
import type { Metrics } from '../monitor/metricSeries';
import { gibibytes } from '../monitor/monitorFormat';
import styles from '../monitor/Monitor.module.scss';

/** How full the server's disk is, on the title's line. */
export const StorageNote = ({ storage }: Pick<Metrics, 'storage'>) => {
    const { t } = useTranslation();
    return (
        <span
            className={styles.storage}
            title={storage ? t('workspace.system.storage.hint', { free: gibibytes(storage.free), total: gibibytes(storage.total) }) : t('workspace.system.storage.error')}
            data-testid="system-storage"
        >
            {t('workspace.activity.storage.label')} <b>{storage ? `${storage.used.toFixed(0)}%` : '–'}</b>
            {storage ? (
                <>
                    <i aria-hidden="true">
                        <i style={{ width: `${Math.min(100, storage.used)}%` }} />
                    </i>
                    {t('workspace.system.storage-free.label', { free: gibibytes(storage.free) })}
                </>
            ) : null}
        </span>
    );
};
