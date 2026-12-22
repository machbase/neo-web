import { useTranslation } from 'react-i18next';
import { Dropdown } from '@/design-system/components';
import { formatCount } from './catalogModel';
import styles from './Catalog.module.scss';

export const LIMITS = [200, 500, 1000];

/** How many rows the grid shows. */
export const LimitMenu = ({ limit, onLimit }: { limit: number; onLimit: (aLimit: number) => void }) => {
    const { t } = useTranslation();
    return (
        <div className={styles.limit}>
            <span>{t('workspace.catalog.limit.label')}</span>
            <Dropdown.Root
                options={LIMITS.map((aLimit) => ({
                    value: String(aLimit),
                    label: t('workspace.controls.table-rows.label', { count: aLimit, countText: formatCount(aLimit) }),
                }))}
                value={String(limit)}
                onChange={(aValue) => onLimit(Number(aValue))}
            >
                <Dropdown.Trigger data-testid="catalog-limit" />
                <Dropdown.Menu>
                    <Dropdown.List />
                </Dropdown.Menu>
            </Dropdown.Root>
        </div>
    );
};
