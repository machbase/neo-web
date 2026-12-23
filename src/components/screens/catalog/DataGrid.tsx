import { useCallback, useEffect, useMemo, useState } from 'react';
import { TableVirtuoso, type TableComponents } from 'react-virtuoso';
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
    onRowClick?: (aIndex: number) => void;
    selectedIndex?: number;
    /** Said under the head when no row is left. */
    empty?: string;
}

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

/** Whether a scrolled list has more under what is in sight: the list's own word for it comes once, before its rows have their height. */
const useMoreBelow = () => {
    const [sScroller, setElement] = useState<HTMLElement | null>(null);
    const [hasMore, setHasMore] = useState(false);
    const setScroller = useCallback((aElement: HTMLElement | Window | null) => setElement(aElement instanceof HTMLElement ? aElement : null), []);
    useEffect(() => {
        if (!sScroller) return;
        const measure = () => setHasMore(sScroller.scrollHeight - sScroller.scrollTop - sScroller.clientHeight > 1);
        const sObserver = new ResizeObserver(measure);
        sObserver.observe(sScroller);
        // what it scrolls grows and shrinks with the rows
        for (const aChild of sScroller.querySelectorAll('table, [data-viewport-type]')) sObserver.observe(aChild);
        sScroller.addEventListener('scroll', measure, { passive: true });
        return () => {
            sObserver.disconnect();
            sScroller.removeEventListener('scroll', measure);
        };
    }, [sScroller]);
    return { setScroller, hasMore };
};

/** The rows as they are (#1610), with each column's type under its name. */
export const DataGrid = ({ columns, types, rows, schema, onRowClick, selectedIndex, empty }: DataGridProps) => {
    const { setScroller, hasMore } = useMoreBelow();
    const sNumeric = columns.map((_, i) => isNumericType(types[i]));
    const sTypes = columns.map((aName) => schema.find(({ name }) => name === aName)?.type);
    const sHeads = JSON.stringify(columns.map((aName, i) => [aName, sTypes[i]]));
    const sWidths = useMemo(() => gridWidths(JSON.parse(sHeads), rows, 20), [sHeads, rows]);
    const head = () => (
        <tr>
            <th className={styles.number}>#</th>
            {columns.map((aName, i) => (
                <th key={aName} className={sNumeric[i] ? styles.number : undefined} style={{ minWidth: sWidths[i] }}>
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
            data-testid="catalog-grid"
            fixedHeaderContent={head}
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
