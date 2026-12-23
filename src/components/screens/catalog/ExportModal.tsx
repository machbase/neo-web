import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { rowsSql } from '@/api/repository/catalog';
import { Checkbox, Dropdown, Modal } from '@/design-system/components';
import { sqlCsvDownloadUrl } from '@/utils/sqlFormatter';
import { DOWNLOADER_EXTENSION, sqlOriginDataDownloader } from '@/utils/sqlOriginDataDownloader';
import { formatRange, localZone } from './catalogModel';
import { shownColumns } from './useRows';
import type { TableState } from './useTableData';
import dialog from '../shared/Dialog.module.scss';
import styles from './Catalog.module.scss';

/** Every row of the shown tags and period as a CSV file, not only those in the grid. */
export const ExportModal = ({ state, onClose }: { state: TableState; onClose: () => void }) => {
    const { t } = useTranslation();
    const {
        data: { table, schema, tags },
        shown,
    } = state;
    const sColumns = shownColumns(state);
    const [sPicked, setPicked] = useState<readonly string[]>(sColumns);
    const [sZone, setZone] = useState(localZone);
    const sHasTime = schema?.columns.some(({ name, type }) => type === 'DATETIME' && sPicked.includes(name));

    const handleExport = () => {
        const sUrl = sqlCsvDownloadUrl({
            aUrl: `${window.location.origin}/web/api/tql-exec`,
            aSql: rowsSql({ table, schema: schema!, columns: sColumns.filter((aName) => sPicked.includes(aName)), tags, range: shown }),
            aTimeFormat: '2006-01-02 15:04:05.999999999',
            aTimeZone: sZone,
            aToken: localStorage.getItem('accessToken'),
        });
        sqlOriginDataDownloader(sUrl, DOWNLOADER_EXTENSION.CSV, table.name);
        onClose();
    };
    return (
        <Modal.Root isOpen onClose={onClose} className={`${styles.dialog} ${dialog.typeface}`} data-testid="catalog-export-modal">
            <Modal.Header>
                <Modal.Title>{t('workspace.catalog.export.title')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <p className={styles.lead}>
                    {schema?.axis && shown
                        ? t('workspace.catalog.export-range.body', {
                              name: schema.tag ? tags.join(', ') : table.name,
                              range: formatRange(schema.axis.kind, shown),
                          })
                        : t('workspace.catalog.export.body', { name: table.name })}
                </p>
                <fieldset className={styles.columns}>
                    <legend>{t('workspace.catalog.columns.label')}</legend>
                    {sColumns.map((aName) => (
                        <label key={aName} title={aName}>
                            <Checkbox
                                size="sm"
                                checked={sPicked.includes(aName)}
                                onChange={() => setPicked(sPicked.includes(aName) ? sPicked.filter((aPicked) => aPicked !== aName) : [...sPicked, aName])}
                                aria-label={aName}
                            />
                            <span>{aName}</span>
                        </label>
                    ))}
                </fieldset>
                {sPicked.length ? null : (
                    <p className={styles.problem} role="alert">
                        {t('workspace.catalog.export-columns.error')}
                    </p>
                )}
                {sHasTime ? (
                    <Dropdown.Root
                        fullWidth
                        label={t('workspace.catalog.time-zone.label')}
                        options={[...new Set([localZone(), 'UTC'])].map((aZone) => ({ value: aZone, label: aZone }))}
                        value={sZone}
                        onChange={setZone}
                    >
                        <Dropdown.Trigger data-testid="catalog-export-zone" />
                        <Dropdown.Menu>
                            <Dropdown.List />
                        </Dropdown.Menu>
                    </Dropdown.Root>
                ) : null}
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel className={dialog.plain}>{t('common.cancel.label')}</Modal.Cancel>
                <Modal.Confirm disabled={!sPicked.length} onClick={handleExport} data-testid="catalog-export-confirm">
                    {t('workspace.catalog.export.label')}
                </Modal.Confirm>
            </Modal.Footer>
        </Modal.Root>
    );
};
