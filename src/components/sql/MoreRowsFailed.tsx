import { useTranslation } from 'react-i18next';
import { Button } from '@/design-system/components';
import styles from './MoreRowsFailed.module.scss';

/** Under a result whose next rows could not be read: the rows there are stay, and the rest is asked for again. */
export const MoreRowsFailed = ({ onRetry }: { onRetry: () => void }) => {
    const { t } = useTranslation();
    return (
        <div className={styles.failed} role="alert" data-testid="sql-more-failed">
            <span>{t('sql-ui.more-rows.error')}</span>
            <Button variant="secondary" size="sm" onClick={onRetry} data-testid="sql-more-retry">
                {t('sql-ui.more-rows.retry.label')}
            </Button>
        </div>
    );
};
