import styles from './Table.module.scss';
import React, { useRef } from 'react';
import { TableVirtuoso, type TableVirtuosoHandle } from 'react-virtuoso';
import { VscCircleFilled } from 'react-icons/vsc';
import { MdDelete } from 'react-icons/md';
import { BiEdit, BiInfoCircle } from 'react-icons/bi';
import { GiCancel } from 'react-icons/gi';
import { PiFileSqlThin } from 'react-icons/pi';
import { Play, Save } from '@/assets/icons/Icon';
import { MuiTagAnalyzer } from '@/assets/icons/Mui';
import { isObject } from '@/utils';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { IconButton } from '@/components/buttons/IconButton';
import { Button } from '../Button';
import { Page } from '../Page/index';
import { CopyCell } from './features/CopyCell';
import { useCellWidthFix } from './hooks/useCellWidthFix';
import { useInfiniteScroll } from './hooks/useInfiniteScroll';
import { useRowSelection } from './hooks/useRowSelection';
import { useInlineEdit } from './hooks/useInlineEdit';
import { CommonTableProps } from './types';

const EMPTY_DATA = { columns: [] as string[], rows: [] as any[][] };

// Check if a value is a displayable number (not undefined, null, empty string, or NaN)
// Also handles locale-formatted numbers with commas (e.g. "5,295")
export const isNumericValue = (value: any): boolean => {
    if (value === undefined || value === null || value === '') return false;
    if (typeof value === 'number') return isFinite(value);
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed === '') return false;
        // Strip commas for locale-formatted numbers (e.g. "1,234,567.89")
        const stripped = trimmed.replace(/,/g, '');
        return stripped !== '' && isFinite(Number(stripped));
    }
    return false;
};

// Right-align is reserved for true numeric columns. Match against the backend's
// declared column type so functions that emit string output (e.g. TO_HEX(BIN))
// stay left-aligned even when their value would parse as a number.
// Accepts either the textual type name (case-insensitive, size suffix tolerated)
// or the numeric type code from TABLE_COLUMN_TYPE.
// The `types` a query response carries are the API's own names (`int32`, `int64`,
// `decimal`), not the M$SYS_COLUMNS spellings, so both sets have to be here or a
// LONG column left-aligns while the DOUBLE beside it right-aligns.
// `*_array` names are deliberately absent: an array prints as JSON text and reads
// left-aligned like any other list. DECIMAL is a fixed-point number that arrives
// as a string to keep its precision — it still belongs in a numeric column.
const NUMERIC_TYPE_NAMES = new Set([
    'short',
    'int',
    'int16',
    'int32',
    'int64',
    'integer',
    'long',
    'float',
    'double',
    'decimal',
    'ushort',
    'uint16',
    'uint32',
    'uint64',
    'uinteger',
    'ulong',
    'number',
]);
const NUMERIC_TYPE_CODES = new Set([4, 8, 12, 16, 20, 104, 108, 112, 132]);
const isNumericType = (t: unknown): boolean => {
    if (typeof t === 'number') return NUMERIC_TYPE_CODES.has(t);
    if (typeof t === 'string') {
        const normalized = t.trim().toLowerCase().split('(')[0];
        return NUMERIC_TYPE_NAMES.has(normalized);
    }
    return false;
};

// Returns true when the cell should be rendered as numeric (right-aligned).
// Prefer the declared column type; fall back to value sniffing when types
// are not provided (legacy callers, columnDefs mode, etc.).
const shouldAlignNumeric = (declaredType: unknown, cellValue: any): boolean => {
    if (declaredType !== undefined && declaredType !== null) return isNumericType(declaredType);
    return isNumericValue(cellValue);
};

// A SQL NULL arrives as `null` in the query response. `''` is a real empty
// value, so the two must not collapse together.
const isNullish = (value: any): boolean => value === null || value === undefined;

// A NULL cell prints the word, the way the shell does. An empty cell is
// indistinguishable from an empty string otherwise, which is the whole problem.
const NULL_TEXT = 'NULL';

// An array column (`double[4]`, `int[4]`, …) arrives as a JS array, and TQL can put
// a whole object in a cell. Both have to become text somewhere, and it has to be
// the same text the copy button and "Show full contents" work from.
//
// Compact JSON, not `toString()`: `[10, 20, 30, null]` stringifies to
// "10,20,30," under `toString`, which silently drops the NULL element. JSON also
// makes the cell text parse back, so the context menu's JSON view lights up for
// free.
const formatCellValue = (cellData: any): string => {
    if (typeof cellData === 'object') {
        try {
            return JSON.stringify(cellData);
        } catch {
            return String(cellData);
        }
    }
    return cellData.toString();
};

// The dimmed style is what tells an actual NULL apart from a VARCHAR whose value
// is literally the text "NULL".
const renderCellText = (cellData: any) =>
    isNullish(cellData) ? <span className={styles['null-cell']}>{NULL_TEXT}</span> : <span>{formatCellValue(cellData)}</span>;

// Nothing to put on the clipboard for a NULL or an empty cell.
const hasCopyableValue = (cellData: any) => !isNullish(cellData) && formatCellValue(cellData).trim() !== '';

const CommonTable = (props: CommonTableProps) => {
    const {
        showRowNumber = false,
        showCopyButton = false,
        copyableColumns,
        maxRows,
        stickyHeader = false,
        cellWidthFix = false,
        stripeRows = true,
        dotted = false,
        scrollX = true,
        textWrap = false,
        virtualize,
        infiniteScroll,
        activeRow = false,
        onRowSelect,
        onRowDelete,
        getRowTestId,
        getCellTestId,
        onRowAction,
        hideRowAction = false,
        editable = false,
        onSave,
        v$Callback,
        cellRenderers,
        helpText,
        helpMaxWidth = 500,
        excludeRowNumberFromSelection = false,
        emptyMessage,
        onEndReached,
        onRowClick,
        highlightedIndex,
        renderColumnSummary,
        className,
        style,
    } = props;

    // Determine mode
    const isColumnDefsMode = 'items' in props && !!props.items && 'columnDefs' in props && !!props.columnDefs;
    const data = isColumnDefsMode ? EMPTY_DATA : (props as any).data;
    const items = isColumnDefsMode ? (props as any).items : undefined;
    const columnDefs = isColumnDefsMode ? (props as any).columnDefs : undefined;
    const rowKey = isColumnDefsMode ? (props as any).rowKey : undefined;

    const isScrollMode = !isColumnDefsMode && (editable || !!infiniteScroll);
    const shouldShowRowAction = Boolean(onRowAction && !hideRowAction);

    // Determine virtualization threshold
    const virtualizeThreshold = typeof virtualize === 'number' ? virtualize : virtualize === true ? 50 : virtualize === false ? Infinity : 50;
    const useVirtualization = !isScrollMode && data?.rows && data.rows.length >= virtualizeThreshold;

    // Detect numeric columns. When the backend supplies `types`, trust the
    // declared column type so functions returning string output (e.g.
    // TO_HEX(BIN), TO_BASE64) stay left-aligned. Otherwise fall back to
    // value sniffing on the first row for legacy callers.
    const numericColumns = React.useMemo(() => {
        if (!data?.rows || data.rows.length === 0) return new Set<number>();
        const firstRow = data.rows[0];
        const set = new Set<number>();
        firstRow.forEach((cell: any, idx: number) => {
            if (shouldAlignNumeric(data?.types?.[idx], cell)) set.add(idx);
        });
        return set;
    }, [data?.rows, data?.types]);

    // Hooks
    const skipColumns = (showRowNumber ? 1 : 0) + (dotted ? 1 : 0);
    const { tableRef: cellWidthRef, columnWidths, widthsCaptured } = useCellWidthFix(cellWidthFix, data, skipColumns);
    const { containerRef: selectionRef, handleRowClick, checkActiveRow } = useRowSelection(activeRow, onRowSelect);
    const { modInfo, handleMod, handleUpdateModInfo, handleSave, handleCancel, handleEdit } = useInlineEdit(editable, data, onSave);

    // Use a shared ref
    const wrapperRef = useRef<HTMLDivElement>(null);
    const virtualRows = useRef<TableVirtuosoHandle>(null);
    React.useEffect(() => {
        if (highlightedIndex === undefined) return;
        if (useVirtualization) {
            virtualRows.current?.scrollIntoView({ index: highlightedIndex, align: 'center' });
        } else {
            wrapperRef.current?.querySelector('tr[aria-selected]')?.scrollIntoView?.({ block: 'nearest' });
        }
    }, [highlightedIndex, useVirtualization]);
    const { observeRef } = useInfiniteScroll(wrapperRef, infiniteScroll?.onLoadMore, infiniteScroll?.hasMore ?? false);

    const scrollXStyle: React.CSSProperties = scrollX ? {} : { overflowX: 'hidden' };
    const tableFixedStyle: React.CSSProperties = scrollX
        ? (!cellWidthFix || widthsCaptured) ? { width: 'auto', minWidth: '100%' } : { width: 'auto' }
        : { tableLayout: 'fixed', width: '100%' };

    // Merge refs
    const setRef = (el: HTMLDivElement | null) => {
        (wrapperRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
        (cellWidthRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
        (selectionRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
    };

    // Helper: get numeric header class (with copy button padding if needed)
    const getNumericHeaderClass = (idx: number): string | undefined => {
        if (!numericColumns.has(idx)) return undefined;
        return showCopyButton
            ? `${styles['numeric-header']} ${styles['numeric-header--with-copy']}`
            : styles['numeric-header'];
    };

    // Helper: get cell renderer
    const getCellRenderer = (columnName: string) => {
        if (!cellRenderers) return undefined;
        const config = cellRenderers.find((c) => c.column === columnName);
        return config?.render;
    };

    const getCellMaxWidth = (columnName: string) => {
        if (!cellRenderers) return undefined;
        const config = cellRenderers.find((c) => c.column === columnName);
        return config?.maxWidth;
    };

    // Cell copy button visibility: global showCopyButton, or opt-in per column
    // via copyableColumns. Collapses to showCopyButton when copyableColumns is
    // omitted (keeps existing consumers unchanged).
    const shouldShowCellCopy = (columnIndex: number) =>
        showCopyButton || (copyableColumns?.includes(data?.columns?.[columnIndex]) ?? false);

    // Trailing slot of a cell. A NULL cell has nothing to copy, but unlike a blank
    // cell it draws text — so the width the button would occupy inside
    // `.cell-content` has to stay held open, or NULL slides right and falls out of
    // line with every other row of a right-aligned numeric column.
    const renderCellCopy = (cellData: any, columnIndex: number) => {
        if (!shouldShowCellCopy(columnIndex)) return null;
        if (hasCopyableValue(cellData)) return <CopyCell value={formatCellValue(cellData)} />;
        if (isNullish(cellData)) return <span className={styles['copy-cell-spacer']} aria-hidden="true" />;
        return null;
    };

    // Row class computation for non-selection mode
    const getRowClass = (idx: number): string => {
        const classes = ['result-body-tr'];
        if (stripeRows && Number(idx) % 2 !== 0) classes.push('dark-odd');
        return classes.join(' ');
    };

    // Row class for result-style tables (TABLE replacement)
    const getResultRowClass = (idx: number): string => {
        if (stripeRows && Number(idx) % 2 !== 0) return 'result-body-tr dark-odd';
        return 'result-body-tr';
    };

    const rowNumberHeaderStyle = excludeRowNumberFromSelection ? { userSelect: 'none' as const } : undefined;
    const rowNumberBodyStyle = excludeRowNumberFromSelection ? { userSelect: 'none' as const, pointerEvents: 'none' as const } : undefined;

    // Handle help icon click
    const handleHelpIconClick = () => {
        if (!helpText) return;
        ClipboardCopy(helpText);
    };

    // Handle delete
    const handleDelete = (e: React.MouseEvent, row: string[]) => {
        e.stopPropagation();
        onRowDelete?.(row);
    };

    // Handle action
    const handleAction = (e: React.MouseEvent, row: string[]) => {
        e.stopPropagation();
        onRowAction?.(row);
    };

    // Scroll table callback handler (for editable mode)
    const handleScrollCallback = (e: React.MouseEvent | React.KeyboardEvent, item: string[], key: 'EDIT' | 'DELETE' | 'SAVE' | 'CANCEL' | 'TAZ' | 'V$', idx?: number) => {
        if (e.type === 'keydown') {
            if ((e as React.KeyboardEvent).keyCode !== 13) return;
            else e.stopPropagation();
        }
        if (e.type === 'click') e.stopPropagation();

        if (key === 'TAZ') onRowAction?.(item);
        if (key === 'V$' && editable) v$Callback?.(item[1]);
        if (key === 'EDIT' && editable) handleEdit(item, idx!);
        if (key === 'CANCEL') handleCancel(e);
        if (key === 'SAVE') handleSave(e, item);
        if (key === 'DELETE' && editable) onRowDelete?.(item);
    };

    // MaxRows truncation indicator
    const MaxLenRow = () => (
        <tr key="tbody-row-maxlen" className="result-body-tr">
            {showRowNumber && (
                <td style={rowNumberBodyStyle}>
                    <span style={{ marginLeft: '20px', cursor: 'default' }}>...</span>
                </td>
            )}
            {data.columns?.map((col: string) => (
                <td key={'maxlen-' + col} className="result-table-item">
                    <span>...</span>
                </td>
            ))}
        </tr>
    );

    // =========================================================================
    // SCROLL TABLE MODE (editable + infinite scroll)
    // =========================================================================
    if (isScrollMode) {
        return (
            <div ref={setRef} className={[styles['scroll-table-wrapper'], 'scrollbar-dark', className].filter(Boolean).join(' ')} style={{ ...scrollXStyle, ...style }}>
                <table className={styles['table']} style={tableFixedStyle}>
                    <thead className={styles['scroll-table-header']}>
                        {data?.columns ? (
                            <tr>
                                <th className={styles['row-num']}>#</th>
                                {data.columns.map((col: string, idx: number) => (
                                    <th key={col + '-' + idx} className={getNumericHeaderClass(idx)} style={{ cursor: 'default' }}>
                                        <span>{col}</span>
                                    </th>
                                ))}
                                {(shouldShowRowAction || editable) && (
                                    <>
                                        {editable && <th className={styles['scroll-table-header-action']} style={{ cursor: 'default' }} />}
                                        {shouldShowRowAction && <th className={styles['scroll-table-header-action']} style={{ cursor: 'default' }} />}
                                    </>
                                )}
                                {v$Callback && editable && <th className={styles['scroll-table-header-action']} style={{ cursor: 'default' }} />}
                                {onRowDelete && editable && <th className={styles['scroll-table-header-action']} style={{ cursor: 'default' }} />}
                            </tr>
                        ) : (
                            <></>
                        )}
                    </thead>
                    {data?.rows ? (
                        <tbody className={styles['scroll-table-body']}>
                            {data.rows.map((rowList: any, rowIdx: number) => (
                                <tr
                                    key={'tbody-row-' + rowList[0] + rowIdx}
                                    data-testid={getRowTestId?.(rowList)}
                                    className={getRowClass(rowIdx)}
                                    tabIndex={0}
                                    onDoubleClick={(e) => handleMod(e, rowList, rowIdx)}
                                    onKeyDown={(e) => handleMod(e, rowList, rowIdx)}
                                >
                                    <td>
                                        <span className={styles['row-num']}>{rowIdx + 1}</span>
                                    </td>
                                    {rowList.map((cellData: any, cellIdx: number) => {
                                        const numeric = shouldAlignNumeric(data?.types?.[cellIdx], cellData);
                                        // An array or object cell has no text form a single-line input could
                                        // round-trip — editing it would save the flattened string back.
                                        const editableCell = !isObject(cellData);
                                        return (
                                            <td key={`tbody-row-${rowList[0]}-cell-${cellIdx}`} className={numeric ? styles['numeric-cell'] : undefined} data-testid={getCellTestId?.(data?.columns?.[cellIdx])}>
                                                {data?.columns?.[cellIdx] !== '_ID' && modInfo.modBeforeInfo.rowIdx === rowIdx && editableCell ? (
                                                    <Page.Input
                                                        data-testid={`input-${encodeURIComponent(String(data?.columns?.[cellIdx] ?? ''))}`}
                                                        pAutoFocus={cellIdx === 1}
                                                        pValue={modInfo?.modAfterInfo?.row?.[cellIdx] ?? ''}
                                                        pWidth={'100%'}
                                                        pCallback={(e) => handleUpdateModInfo(e, cellIdx)}
                                                    />
                                                ) : (
                                                    <div className={styles['cell-content']}>
                                                        {renderCellText(cellData)}
                                                        {renderCellCopy(cellData, cellIdx)}
                                                    </div>
                                                )}
                                            </td>
                                        );
                                    })}
                                    {(shouldShowRowAction || editable) &&
                                        (modInfo.modBeforeInfo.rowIdx === rowIdx ? (
                                            <>
                                                {shouldShowRowAction && <td />}
                                                {v$Callback && <td />}
                                                <td>
                                                    <Button
                                                        data-testid="save"
                                                        tabIndex={0}
                                                        size="side"
                                                        variant="ghost"
                                                        icon={<Save width={16} height={16} />}
                                                        onClick={(e) => handleScrollCallback(e, rowList, 'SAVE')}
                                                        onKeyDown={(e) => handleScrollCallback(e, rowList, 'SAVE')}
                                                    />
                                                </td>
                                            </>
                                        ) : (
                                            <>
                                                {v$Callback && editable && (
                                                    <td>
                                                        <Button
                                                            size="side"
                                                            variant="ghost"
                                                            icon={<BiInfoCircle width={16} height={16} />}
                                                            onClick={(e) => handleScrollCallback(e, rowList, 'V$')}
                                                        />
                                                    </td>
                                                )}
                                                {shouldShowRowAction && (
                                                    <td>
                                                        <Button
                                                            size="side"
                                                            variant="ghost"
                                                            icon={<MuiTagAnalyzer width={16} height={16} />}
                                                            onClick={(e) => handleScrollCallback(e, rowList, 'TAZ')}
                                                        />
                                                    </td>
                                                )}
                                                {editable && (
                                                    <td>
                                                        <Button
                                                            data-testid="edit"
                                                            size="side"
                                                            variant="ghost"
                                                            icon={<BiEdit width={16} height={16} />}
                                                            onClick={(e) => handleScrollCallback(e, rowList, 'EDIT', rowIdx)}
                                                        />
                                                    </td>
                                                )}
                                            </>
                                        ))}
                                    {onRowDelete &&
                                        (modInfo.modBeforeInfo.rowIdx === rowIdx ? (
                                            <td>
                                                <Button
                                                    data-testid="cancel"
                                                    size="side"
                                                    variant="ghost"
                                                    icon={<GiCancel width={16} height={16} />}
                                                    tabIndex={0}
                                                    onClick={(e) => handleScrollCallback(e, rowList, 'CANCEL')}
                                                    onKeyDown={(e) => handleScrollCallback(e, rowList, 'CANCEL')}
                                                />
                                            </td>
                                        ) : (
                                            editable && (
                                                <td>
                                                    <Button
                                                        data-testid="delete"
                                                        size="side"
                                                        variant="ghost"
                                                        icon={<MdDelete width={16} height={16} />}
                                                        onClick={(e) => handleScrollCallback(e, rowList, 'DELETE')}
                                                    />
                                                </td>
                                            )
                                        ))}
                                </tr>
                            ))}
                        </tbody>
                    ) : null}
                </table>
                <div ref={observeRef} style={{ width: '100%', height: '1px' }} />
            </div>
        );
    }

    // =========================================================================
    // COLUMN DEFS MODE (object array + column definitions)
    // =========================================================================
    if (isColumnDefsMode && items && columnDefs) {
        const getItemKey = (item: any, idx: number) => (rowKey ? rowKey(item, idx) : idx);

        return (
            <div className={[styles['table-wrapper'], 'scrollbar-dark', className].filter(Boolean).join(' ')} style={{ ...scrollXStyle, ...style }}>
                <table className={styles['table']} style={{ ...tableFixedStyle, ...(stickyHeader ? {} : {}) }}>
                    <thead className={styles['table-header']} style={stickyHeader ? { position: 'sticky', top: 0, zIndex: 10 } : {}}>
                        <tr>
                            {showRowNumber && <th style={{ cursor: 'default', width: '50px' }}>#</th>}
                            {columnDefs.map((col: any) => (
                                <th key={col.key} style={{ cursor: 'default', ...col.headerStyle }}>
                                    <span>{col.header}</span>
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody className={styles['table-body']}>
                        {items.length > 0 ? (
                            items.map((item: any, idx: number) => (
                                <tr
                                    key={getItemKey(item, idx)}
                                    className={getRowClass(idx)}
                                    onClick={onRowClick ? () => onRowClick(item, idx) : undefined}
                                    style={onRowClick ? { cursor: 'pointer' } : undefined}
                                >
                                    {showRowNumber && (
                                        <td>
                                            <span className="row-num">{idx + 1}</span>
                                        </td>
                                    )}
                                    {columnDefs.map((col: any) => {
                                        const cellValue = item[col.key];
                                        const numeric = !col.render && isNumericValue(cellValue);
                                        return (
                                            <td key={col.key} className={['result-table-item', numeric ? styles['numeric-cell'] : ''].filter(Boolean).join(' ')} style={col.style}>
                                                {col.render ? col.render(item, idx) : <div className={styles['cell-content']}><span>{cellValue ?? ''}</span></div>}
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))
                        ) : emptyMessage ? (
                            <tr>
                                <td colSpan={columnDefs.length + (showRowNumber ? 1 : 0)} className="result-table-item" style={{ textAlign: 'center', padding: '20px' }}>
                                    {emptyMessage}
                                </td>
                            </tr>
                        ) : null}
                    </tbody>
                </table>
            </div>
        );
    }

    // =========================================================================
    // VIRTUALIZED TABLE MODE (Page.Table with >50 rows)
    // =========================================================================
    if (useVirtualization) {
        return (
            <div ref={setRef} className={[styles['table-wrapper'], 'scrollbar-dark', className].filter(Boolean).join(' ')} style={{ height: '40vh', ...scrollXStyle, ...style }}>
                <TableVirtuoso
                    ref={virtualRows}
                    className="scrollbar-dark"
                    style={{ height: '100%' }}
                    data={data.rows ?? []}
                    {...(onEndReached && { endReached: onEndReached })}
                    fixedHeaderContent={() => (
                        <tr>
                            {showRowNumber && (
                                <th style={{ ...rowNumberHeaderStyle, width: '40px', minWidth: '40px', maxWidth: '40px', overflow: 'hidden' }}>
                                    {helpText ? (
                                        <IconButton
                                            pWidth={20}
                                            pHeight={20}
                                            pIsActive={false}
                                            pIsActiveHover={false}
                                            pIsToopTip
                                            pToolTipMaxWidth={helpMaxWidth}
                                            pToolTipContent={helpText}
                                            pToolTipFooter="Click to copy query"
                                            pToolTipId="sql-result-tab"
                                            pIcon={
                                                <div style={{ width: '16px', height: '16px', cursor: 'pointer' }}>
                                                    <PiFileSqlThin />
                                                </div>
                                            }
                                            onClick={handleHelpIconClick}
                                        />
                                    ) : (
                                        <span style={{ cursor: 'default' }} />
                                    )}
                                </th>
                            )}
                            {dotted && <th style={{ cursor: 'default', maxWidth: '20px' }} />}
                            {data.columns?.map((col: string, idx: number) => {
                                const maxWidth = getCellMaxWidth(col);
                                const capturedMinWidth = widthsCaptured && columnWidths[idx] ? `${columnWidths[idx]}px` : undefined;
                                return (
                                    <th
                                        key={col + '-' + idx}
                                        className={getNumericHeaderClass(idx)}
                                        style={{
                                            cursor: 'default',
                                            ...(capturedMinWidth && { minWidth: capturedMinWidth }),
                                            ...(maxWidth && { maxWidth, width: maxWidth }),
                                        }}
                                    >
                                        <span>{col}</span>
                                        {renderColumnSummary?.(idx)}
                                    </th>
                                );
                            })}
                            {onRowDelete && <th className={styles['table-header-action']} style={{ cursor: 'default' }} />}
                            {shouldShowRowAction && <th className={styles['table-header-action']} style={{ cursor: 'default' }} />}
                        </tr>
                    )}
                    itemContent={(_idx, rowList) => (
                        <>
                            {showRowNumber && (
                                <td style={{ ...rowNumberBodyStyle, width: '40px', minWidth: '40px', maxWidth: '40px', overflow: 'hidden' }}>
                                    <span className="row-num">{_idx + 1}</span>
                                </td>
                            )}
                            {dotted && (
                                <td className="result-table-item" style={{ cursor: 'default', maxWidth: '20px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                        <VscCircleFilled />
                                    </div>
                                </td>
                            )}
                            {rowList.map((cellData: any, rIdx: number) => {
                                const renderer = getCellRenderer(data?.columns?.[rIdx]);
                                const numeric = shouldAlignNumeric(data?.types?.[rIdx], cellData);
                                // Keyed by column, not anew on every render: a scroll redraws the row and would
                                // otherwise rebuild every cell, dropping a copy check and the drag selection.
                                return (
                                    <td className={['result-table-item', numeric ? styles['numeric-cell'] : ''].filter(Boolean).join(' ')} key={'cell-' + rIdx} data-testid={getCellTestId?.(data?.columns?.[rIdx])}>
                                        {renderer ? (
                                            renderer(rowList)
                                        ) : (
                                            <div className={styles['cell-content']}>
                                                {renderCellText(cellData)}
                                                {renderCellCopy(cellData, rIdx)}
                                            </div>
                                        )}
                                    </td>
                                );
                            })}
                            {onRowDelete && (
                                <td className={['result-table-item', 'action'].filter(Boolean).join(' ')} data-testid="delete" onClick={(e) => handleDelete(e, rowList)}>
                                    <MdDelete />
                                </td>
                            )}
                            {shouldShowRowAction && (
                                <td className={['result-table-item', 'action'].filter(Boolean).join(' ')} onClick={(e) => handleAction(e, rowList)}>
                                    <Play />
                                </td>
                            )}
                        </>
                    )}
                    components={{
                        Table: ({ style: tStyle, ...props }) => (
                            <table
                                {...props}
                                className={styles['table']}
                                style={{ ...tStyle, ...tableFixedStyle }}
                            />
                        ),
                        TableHead: React.forwardRef(({ style: hStyle, ...props }, ref) => (
                            <thead {...props} ref={ref} className={styles['table-header']} style={hStyle} />
                        )),
                        TableBody: React.forwardRef(({ style: bStyle, ...props }, ref) => (
                            <tbody {...props} ref={ref} className={styles['table-body']} style={bStyle} />
                        )),
                        TableRow: ({ item, ...props }) => {
                            const rowList = item as any;
                            const rowIdx = data.rows.indexOf(rowList);
                            return (
                                <tr
                                    {...props}
                                    data-testid={getRowTestId?.(rowList)}
                                    aria-selected={highlightedIndex === rowIdx || undefined}
                                    className={activeRow ? checkActiveRow(rowList, rowIdx) : getRowClass(rowIdx)}
                                    onClick={activeRow ? (e) => handleRowClick(e, rowList) : onRowClick ? () => onRowClick(rowList, rowIdx) : undefined}
                                />
                            );
                        },
                    }}
                />
            </div>
        );
    }

    // =========================================================================
    // STANDARD TABLE MODE (Page.Table with <=50 rows OR TABLE replacement)
    // =========================================================================
    return (
        <div ref={setRef} className={[styles['table-wrapper'], 'scrollbar-dark', className].filter(Boolean).join(' ')} style={{ ...scrollXStyle, ...style }}>
            <table className={[styles['table'], textWrap ? styles['text-wrap'] : ''].filter(Boolean).join(' ')} style={tableFixedStyle}>
                <thead className={styles['table-header']} style={stickyHeader ? { position: 'sticky', top: 0, zIndex: 10 } : {}}>
                    {data?.columns ? (
                        <tr>
                            {/* Help icon / Row number header */}
                            {showRowNumber && (
                                <th style={{ ...rowNumberHeaderStyle, width: '40px', minWidth: '40px', maxWidth: '40px', overflow: 'hidden' }}>
                                    {helpText ? (
                                        <IconButton
                                            pWidth={20}
                                            pHeight={20}
                                            pIsActive={false}
                                            pIsActiveHover={false}
                                            pIsToopTip
                                            pToolTipMaxWidth={helpMaxWidth}
                                            pToolTipContent={helpText}
                                            pToolTipFooter="Click to copy query"
                                            pToolTipId="sql-result-tab"
                                            pIcon={
                                                <div style={{ width: '16px', height: '16px', cursor: 'pointer' }}>
                                                    <PiFileSqlThin />
                                                </div>
                                            }
                                            onClick={handleHelpIconClick}
                                        />
                                    ) : (
                                        <span style={{ cursor: 'default' }} />
                                    )}
                                </th>
                            )}
                            {/* Dotted column */}
                            {dotted && <th style={{ cursor: 'default', maxWidth: '20px' }} />}
                            {/* Data columns */}
                            {data.columns.map((col: string, idx: number) => {
                                const maxWidth = getCellMaxWidth(col);
                                const capturedMinWidth = widthsCaptured && columnWidths[idx] ? `${columnWidths[idx]}px` : undefined;
                                return (
                                    <th
                                        key={`${col}-${idx}`}
                                        className={getNumericHeaderClass(idx)}
                                        style={{
                                            cursor: 'default',
                                            ...(capturedMinWidth && { minWidth: capturedMinWidth }),
                                            ...(maxWidth && { maxWidth, width: maxWidth }),
                                        }}
                                    >
                                        <span>{col?.toString()}</span>
                                        {renderColumnSummary?.(idx)}
                                    </th>
                                );
                            })}
                            {/* Action columns */}
                            {onRowDelete && <th className={styles['table-header-action']} style={{ cursor: 'default' }} />}
                            {shouldShowRowAction && <th className={styles['table-header-action']} style={{ cursor: 'default' }} />}
                        </tr>
                    ) : (
                        <></>
                    )}
                </thead>
                <tbody className={styles['table-body']}>
                    {data?.rows
                        ? data.rows.map((rowList: any, rowIdx: number) => {
                              // MaxRows truncation
                              if (maxRows && rowIdx + 1 === maxRows) return <MaxLenRow key={'maxlen-' + rowIdx} />;
                              if (maxRows && rowIdx + 1 > maxRows) return <React.Fragment key={'hidden-' + rowIdx} />;
                              // Skip empty single-cell rows
                              if (rowList.length === 1 && rowList[0] === '') return null;

                              return (
                                  <tr
                                      key={'tbody-row' + rowIdx}
                                      data-testid={getRowTestId?.(rowList)}
                                      aria-selected={highlightedIndex === rowIdx || undefined}
                                      className={activeRow ? checkActiveRow(rowList, rowIdx) : getResultRowClass(rowIdx)}
                                      onClick={activeRow ? (e) => handleRowClick(e, rowList) : onRowClick ? () => onRowClick(rowList, rowIdx) : undefined}
                                  >
                                      {/* Row number */}
                                      {showRowNumber && (
                                          <td style={{ ...rowNumberBodyStyle, width: '40px', minWidth: '40px', maxWidth: '40px', overflow: 'hidden' }}>
                                              <span className="row-num">{rowIdx + 1}</span>
                                          </td>
                                      )}
                                      {/* Dotted indicator */}
                                      {dotted && (
                                          <td className="result-table-item" style={{ cursor: 'default', maxWidth: '20px' }}>
                                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                  <VscCircleFilled />
                                              </div>
                                          </td>
                                      )}
                                      {/* Data cells */}
                                      {rowList.map((cellData: any, cellIdx: number) => {
                                          const renderer = getCellRenderer(data?.columns?.[cellIdx]);

                                          const wrapStyle = textWrap ? { overflow: 'visible' as const, whiteSpace: 'pre-wrap' as const } : undefined;

                                          if (renderer) {
                                              const numericRenderer = shouldAlignNumeric(data?.types?.[cellIdx], cellData);
                                              return (
                                                  <td className={['result-table-item', numericRenderer ? styles['numeric-cell'] : ''].filter(Boolean).join(' ')} key={'table-' + rowIdx + '-' + cellIdx} style={wrapStyle} data-testid={getCellTestId?.(data?.columns?.[cellIdx])}>
                                                      {renderer(rowList)}
                                                  </td>
                                              );
                                          }

                                          const numeric = shouldAlignNumeric(data?.types?.[cellIdx], cellData);
                                          return (
                                              <td className={['result-table-item', numeric ? styles['numeric-cell'] : ''].filter(Boolean).join(' ')} key={'table-' + rowIdx + '-' + cellIdx} style={wrapStyle} data-testid={getCellTestId?.(data?.columns?.[cellIdx])}>
                                                  <div className={styles['cell-content']}>
                                                      {renderCellText(cellData)}
                                                      {renderCellCopy(cellData, cellIdx)}
                                                  </div>
                                              </td>
                                          );
                                      })}
                                      {/* Delete action */}
                                      {onRowDelete && (
                                          <td className={['result-table-item', 'action'].filter(Boolean).join(' ')} data-testid="delete" onClick={(e) => handleDelete(e, rowList)}>
                                              <MdDelete />
                                          </td>
                                      )}
                                      {/* Row action */}
                                      {shouldShowRowAction && (
                                          <td className={['result-table-item', 'action'].filter(Boolean).join(' ')} onClick={(e) => handleAction(e, rowList)}>
                                              <Play />
                                          </td>
                                      )}
                                  </tr>
                              );
                          })
                        : null}
                </tbody>
            </table>
        </div>
    );
};

export default CommonTable;
