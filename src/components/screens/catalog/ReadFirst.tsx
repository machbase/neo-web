import { useTranslation } from 'react-i18next';
import type { CatalogAxis } from '@/api/repository/catalog';
import { Button } from '@/design-system/components';
import { formatRowCount } from '@/components/side/DBExplorer/utils';
import styles from './Catalog.module.scss';

/** In place of something that would read a great many rows: it is read when asked for. */
export interface ReadFirstProps {
    rows?: number;
    words?: string;
    axis?: CatalogAxis['kind'];
    label: string;
    onRead: () => void;
    /** It has a chart's whole place: in the middle of it. */
    isMiddle?: boolean;
}
export const ReadFirst = ({ rows = 0, words, axis = 'time', label, onRead, isMiddle }: ReadFirstProps) => {
    const { t } = useTranslation();
    return (
        <div className={isMiddle ? `${styles.readFirst} ${styles.middle}` : styles.readFirst} data-testid="catalog-read-first">
            <p>{words ?? t(axis === 'time' ? 'workspace.catalog.read-first.hint' : 'workspace.catalog.read-first-range.hint', { rows: formatRowCount(rows) })}</p>
            <Button variant="secondary" size="sm" className={styles.button} onClick={onRead}>
                {label}
            </Button>
        </div>
    );
};
