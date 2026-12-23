import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { pathOf, readViewSql } from '@/api/repository/catalog';
import { CodeView } from '@/components/monaco/CodeView';
import { Button, Screen, Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { LuCopy } from 'react-icons/lu';
import { tableDdl } from './catalogModel';
import type { TableData } from './useTableData';
import { useRead } from './useRead';
import styles from './Catalog.module.scss';

const roleText = (aRole: string, t: TFunction) => {
    if (aRole === 'tag name') return t('workspace.catalog.role-tag-name.label');
    if (aRole === 'base time') return t('workspace.catalog.role-base-time.label');
    if (aRole === 'base distance') return t('workspace.catalog.role-base-distance.label');
    if (aRole === 'summarized') return t('workspace.catalog.role-summarized.label');
    if (aRole === 'PK') return t('workspace.catalog.role-primary-key.label');
    if (aRole === 'meta') return t('workspace.catalog.role-metadata.label');
    if (aRole === 'meta (lsl)') return t('workspace.catalog.role-lower-limit.label');
    if (aRole === 'meta (usl)') return t('workspace.catalog.role-upper-limit.label');
    return aRole.charAt(0).toUpperCase() + aRole.slice(1);
};
const quiet = (aText: string) => aText || <span className={styles.quiet}>–</span>;

export const ColumnsTab = ({ data: { schema } }: { data: TableData }) => {
    const { t } = useTranslation();
    return (
        <div className={styles.flatTable} data-testid="catalog-columns">
            <Screen.Table
                columns={[
                    { key: 'name', label: t('workspace.catalog.column.label'), render: ({ name }) => <span className={styles.mono}>{name}</span> },
                    { key: 'type', label: t('workspace.catalog.type.label') },
                    { key: 'role', label: t('workspace.catalog.role.label'), render: ({ role }) => quiet(roleText(role, t)) },
                ]}
                rows={schema?.columns ?? []}
                rowKey={({ name }) => name}
            />
        </div>
    );
};

export const IndexesTab = ({ data: { schema } }: { data: TableData }) => {
    const { t } = useTranslation();
    return (
        <div className={styles.flatTable} data-testid="catalog-indexes">
            <Screen.Table
                columns={[
                    { key: 'name', label: t('workspace.catalog.index.label'), render: ({ name }) => <span className={styles.mono}>{name}</span> },
                    { key: 'kind', label: t('workspace.catalog.index-kind.label'), render: ({ kind }) => quiet(kind) },
                    { key: 'columns', label: t('workspace.catalog.columns.label'), render: ({ columns }) => columns.join(', ') },
                ]}
                rows={schema?.indexes ?? []}
                rowKey={({ name }) => name}
                empty={schema ? t('workspace.catalog.no-indexes.message') : ''}
            />
        </div>
    );
};

export const DdlTab = ({ data: { table, schema, version } }: { data: TableData }) => {
    const { t } = useTranslation();
    const sIsView = table.kind === 'VIEW';
    const { data: sViewSql, error, reload } = useRead(sIsView ? String(version) : null, () => readViewSql(table));
    const sText = sIsView ? sViewSql && `CREATE VIEW ${pathOf(table)} AS\n${sViewSql}` : schema && tableDdl(table, schema);
    if (error)
        return (
            <div className={`${styles.scroll} ${styles.first}`}>
                <p className={styles.problem} role="alert">
                    {t('workspace.catalog.view.error', { reason: error })}{' '}
                    <button type="button" className={styles.link} onClick={reload}>
                        {t('error-page.retry.label')}
                    </button>
                </p>
            </div>
        );
    if (!sText) return null;
    return (
        <div className={`${styles.scroll} ${styles.first}`}>
            <section className={styles.ddl}>
                <CodeView language="sql" text={sText} data-testid="catalog-ddl" />
                <footer>
                    <span className={styles.quiet}>{sIsView ? '' : t('workspace.catalog.ddl.hint')}</span>
                    <Button
                        variant="secondary"
                        size="sm"
                        className={styles.button}
                        icon={<LuCopy size={15} />}
                        onClick={() => {
                            ClipboardCopy(sText);
                            showTranslatedToast(Toast.success, (translate) => translate('workspace.catalog.ddl-copy.success'), { id: 'catalog-ddl' });
                        }}
                        data-testid="catalog-ddl-copy"
                    >
                        {t('workspace.catalog.ddl-copy.label')}
                    </Button>
                </footer>
            </section>
        </div>
    );
};
