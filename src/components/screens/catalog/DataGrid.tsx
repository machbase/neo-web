import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { TableVirtuoso, type TableComponents } from 'react-virtuoso';
import type { CatalogColumn } from '@/api/repository/catalog';
import { Button } from '@/design-system/components';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { isNumericType } from '@/utils/isNumericType';
import { columnWidth, gridShare, gridWidths } from '../shared/gridWidths';
import { cellText, isEmptyCell } from '../shared/rowFilter';
import { useMoreBelow } from '../shared/useMoreBelow';
import styles from './Catalog.module.scss';

export interface DataGridProps {
    columns: readonly string[];
    types: readonly string[];
    rows: readonly (readonly unknown[])[];
    /** What a cell is told as under the pointer, where it is not told in full. */
    titles?: readonly (readonly (string | undefined)[])[];
    schema: readonly Pick<CatalogColumn, 'name' | 'type'>[];
    onRowClick?: (aIndex: number) => void;
    selectedIndex?: number;
    /** Said under the head when no row is left. */
    empty?: string;
    /** The last row came near: there may be more to read. */
    onEndReached?: () => void;
    /** A button in each cell under the pointer copies its whole value. */
    isCopyable?: boolean;
}

/** What a cell keeps free on its sides, and for the button that copies it. */
const PADDING = 20;
const COPY_ROOM = 22;

type RowSelection = Pick<DataGridProps, 'onRowClick' | 'selectedIndex'>;
const SELECTABLE: TableComponents<unknown[], RowSelection> = {
    TableRow: ({ item, context, ...props }) => {
        // Virtuoso's item is not a DOM attribute.
        void item;
        const sIndex = props['data-item-index'];
        const select = () => context.onRowClick?.(sIndex);
        return (
            <tr
                {...props}
                tabIndex={0}
                aria-selected={context.selectedIndex === sIndex}
                onClick={select}
                onKeyDown={(aEvent) => {
                    if (aEvent.key === 'Enter' || aEvent.key === ' ') {
                        aEvent.preventDefault();
                        select();
                    }
                }}
            />
        );
    },
};

/** The rows as they are (#1610), with each column's type under its name. */
export const DataGrid = ({ columns, types, rows, titles, schema, onRowClick, selectedIndex, empty, onEndReached, isCopyable }: DataGridProps) => {
    const { t } = useTranslation();
    const { setScroller, hasMore } = useMoreBelow();
    const sNumeric = columns.map((_, i) => isNumericType(types[i]));
    const sTypes = columns.map((aName, i) => (schema[i]?.name === aName ? schema[i] : schema.find(({ name }) => name === aName))?.type);
    const sHeads = JSON.stringify(columns.map((aName, i) => [aName, sTypes[i]]));
    const sWidths = useMemo(() => gridWidths(JSON.parse(sHeads), rows, PADDING + (isCopyable ? COPY_ROOM : 0)), [sHeads, rows, isCopyable]);
    const head = () => (
        <tr style={gridShare(sWidths)}>
            <th className={styles.number}>#</th>
            {columns.map((aName, i) => (
                <th key={i} title={aName} className={sNumeric[i] ? styles.number : undefined} style={columnWidth(sWidths[i])}>
                    {aName}
                    <small>{sTypes[i]}</small>
                </th>
            ))}
        </tr>
    );
    if (!rows.length && empty)
        return (
            <div className={`${styles.grid} ${styles.gridEmpty}`} data-testid="catalog-grid">
                <table>
                    <thead>{head()}</thead>
                </table>
                <p role="status">{empty}</p>
            </div>
        );
    return (
        <TableVirtuoso
            // the last row in sight fades while there are more under it
            className={hasMore ? `${styles.grid} ${styles.gridMore}` : styles.grid}
            scrollerRef={setScroller}
            data={rows as unknown[][]}
            {...(onRowClick ? { components: SELECTABLE, context: { onRowClick, selectedIndex } } : {})}
            fixedItemHeight={28}
            endReached={onEndReached}
            data-testid="catalog-grid"
            fixedHeaderContent={head}
            itemContent={(aIndex, aRow) => (
                <>
                    <td className={styles.number}>{aIndex + 1}</td>
                    {aRow.map((aCell, i) => {
                        const sText = cellText(aCell);
                        return (
                            <td key={i} className={sNumeric[i] ? styles.number : undefined} title={titles?.[aIndex]?.[i] ?? (sText.length > 33 ? sText : undefined)}>
                                {isEmptyCell(aCell) ? (
                                    <span className={styles.quiet}>–</span>
                                ) : isCopyable ? (
                                    <div className={styles.copied}>
                                        <span>{sText}</span>
                                        <span className={styles.copy}>
                                            <Button.Copy size="side" variant="ghost" onClick={() => ClipboardCopy(sText)} title={t('common.copy.label')} aria-label={t('common.copy.label')} data-testid="grid-copy" />
                                        </span>
                                    </div>
                                ) : (
                                    sText
                                )}
                            </td>
                        );
                    })}
                </>
            )}
        />
    );
};
