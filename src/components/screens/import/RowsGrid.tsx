import { useMemo } from 'react';
import { TableVirtuoso } from 'react-virtuoso';
import { isNumericType } from '@/design-system/components/Table/CommonTable';
import { columnWidth, gridShare, gridWidths } from '../shared/gridWidths';
import { cellText, isEmptyCell } from '../shared/rowFilter';
import { useMoreBelow } from '../shared/useMoreBelow';
import styles from './Import.module.scss';

export interface RowsGridProps {
    columns: readonly string[];
    types: readonly string[];
    rows: readonly (readonly unknown[])[];
    /** The columns that are shown; all of them when absent. */
    shown?: readonly number[];
    'data-testid': string;
}

/** Rows of a file (#1610), with the type of each column under its name. */
export const RowsGrid = ({ columns, types, rows, shown = columns.map((_, i) => i), 'data-testid': testId }: RowsGridProps) => {
    const { setScroller, hasMore } = useMoreBelow();
    const sClass = (aColumn: number) => (isNumericType(types[aColumn]) ? styles.number : undefined);
    const sHeads = JSON.stringify(columns.map((aName, i) => [aName, types[i]]));
    const sWidths = useMemo(() => gridWidths(JSON.parse(sHeads), rows, 20), [sHeads, rows]);
    return (
        <TableVirtuoso
            className={hasMore ? `${styles.grid} ${styles.gridMore}` : styles.grid}
            scrollerRef={setScroller}
            data={rows as unknown[][]}
            fixedItemHeight={28}
            data-testid={testId}
            fixedHeaderContent={() => (
                <tr style={gridShare(shown.map((i) => sWidths[i]))}>
                    <th className={styles.number}>#</th>
                    {shown.map((i) => (
                        <th key={i} className={sClass(i)} style={columnWidth(sWidths[i])}>
                            {columns[i]}
                            <small>{types[i]}</small>
                        </th>
                    ))}
                </tr>
            )}
            itemContent={(aIndex, aRow) => (
                <>
                    <td className={styles.number}>{aIndex + 1}</td>
                    {shown.map((i) => {
                        const sText = cellText(aRow[i]);
                        return (
                            <td key={i} className={sClass(i)} title={sText.length > 33 ? sText : undefined}>
                                {isEmptyCell(aRow[i]) ? <span className={styles.quiet}>–</span> : sText}
                            </td>
                        );
                    })}
                </>
            )}
        />
    );
};
