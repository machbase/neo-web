import { useMemo } from 'react';
import { TableVirtuoso } from 'react-virtuoso';
import type { CatalogColumn } from '@/api/repository/catalog';
import { isNumericType } from '@/utils/isNumericType';
import { gridWidths } from '../shared/gridWidths';
import { cellText, isEmptyCell } from '../shared/rowFilter';
import styles from './Catalog.module.scss';

export interface DataGridProps {
    columns: readonly string[];
    types: readonly string[];
    rows: readonly (readonly unknown[])[];
    schema: readonly Pick<CatalogColumn, 'name' | 'type'>[];
}

/** The rows as they are (#1610), with each column's type under its name. */
export const DataGrid = ({ columns, types, rows, schema }: DataGridProps) => {
    const sNumeric = columns.map((_, i) => isNumericType(types[i]));
    const sTypes = columns.map((aName) => schema.find(({ name }) => name === aName)?.type);
    const sHeads = JSON.stringify(columns.map((aName, i) => [aName, sTypes[i]]));
    const sWidths = useMemo(() => gridWidths(JSON.parse(sHeads), rows, 32), [sHeads, rows]);
    return (
        <TableVirtuoso
            className={styles.grid}
            data={rows as unknown[][]}
            fixedItemHeight={28}
            data-testid="catalog-grid"
            fixedHeaderContent={() => (
                <tr>
                    <th className={styles.number}>#</th>
                    {columns.map((aName, i) => (
                        <th key={aName} className={sNumeric[i] ? styles.number : undefined} style={{ minWidth: sWidths[i] }}>
                            {aName}
                            <small>{sTypes[i]}</small>
                        </th>
                    ))}
                </tr>
            )}
            itemContent={(aIndex, aRow) => (
                <>
                    <td className={styles.number}>{aIndex + 1}</td>
                    {aRow.map((aCell, i) => {
                        const sText = cellText(aCell);
                        return (
                            <td key={columns[i]} className={sNumeric[i] ? styles.number : undefined} title={sText.length > 40 ? sText : undefined}>
                                {isEmptyCell(aCell) ? <span className={styles.quiet}>–</span> : sText}
                            </td>
                        );
                    })}
                </>
            )}
        />
    );
};
