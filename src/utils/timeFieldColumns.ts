// A fixed Explorer range ends just before exclusiveEndMs. For an inclusive
// BETWEEN use the last ns inside that range. Zoomed or legacy ranges keep
// their own endpoints, including fractional milliseconds in Tag Analyzer.
export const explorerEndNs = (end: number | string, exclusiveEndMs?: number) =>
    exclusiveEndMs === Number(end) && Number.isSafeInteger(exclusiveEndMs)
        ? String(BigInt(exclusiveEndMs) * 1000000n - 1n)
        : undefined;

export const DATETIME_COLUMN_TYPE = 6;
export const BASETIME_COLUMN_FLAG = 0x01000000;

const columnName = (aColumn: any) => String(aColumn?.name ?? aColumn?.[0] ?? '');
const columnType = (aColumn: any) => Number(aColumn?.type ?? aColumn?.[1]);
const columnFlag = (aColumn: any, aFlagIndex = 4) => Number(aColumn?.flag ?? aColumn?.[aFlagIndex] ?? 0);

export const getColumnType = (aColumn: any) => columnType(aColumn);

export const isBaseTimeColumn = (aColumn: any, aFlagIndex = 4) => {
    const sFlag = columnFlag(aColumn, aFlagIndex);
    return Number.isFinite(sFlag) && (sFlag & BASETIME_COLUMN_FLAG) > 0;
};

export const isDateTimeColumn = (aColumn: any) => {
    return columnType(aColumn) === DATETIME_COLUMN_TYPE;
};

export const isTimeFieldColumn = (aColumn: any, aFlagIndex = 4) => {
    return isDateTimeColumn(aColumn) || isBaseTimeColumn(aColumn, aFlagIndex);
};

export const findColumnByName = (aColumns: any[] = [], aColumnName: string) => {
    return aColumns.find((aColumn) => columnName(aColumn).toUpperCase() === String(aColumnName ?? '').toUpperCase());
};

export const isNonDateTimeBaseTimeColumn = (aColumns: any[] = [], aColumnName: string, aFlagIndex = 4) => {
    const sColumn = findColumnByName(aColumns, aColumnName);
    return Boolean(sColumn) && isBaseTimeColumn(sColumn, aFlagIndex) && !isDateTimeColumn(sColumn);
};

/**
 * Whether a dashboard block's base axis is distance (non-datetime BASETIME) rather than time.
 * Checks the live tableInfo first, then falls back to the block's persisted timeType/timeBaseTime
 * (stored by repairDashboardBlockForTableColumns) so the kind resolves even without tableInfo on reload.
 *
 * A typed block declares its own base column in the SQL, so the table picked in selecting mode says
 * nothing about it — but switching to typing leaves those fields behind on the block, and reading
 * them made a typed query inherit a distance axis it never asked for (labelled with the leftover
 * base column, e.g. 'ODOMETER_M'). Until the panel can name its own axis kind, typing is time.
 * `customFullTyping` is the panel block, `useFullTyping` the parsed query block.
 */
export const isNumericBaseTimeBlock = (aBlock: any): boolean => {
    if (aBlock?.customFullTyping?.use || aBlock?.useFullTyping) return false;
    return (
        isNonDateTimeBaseTimeColumn(aBlock?.tableInfo, aBlock?.time) ||
        (Boolean(aBlock?.timeBaseTime) && Number(aBlock?.timeType) !== DATETIME_COLUMN_TYPE)
    );
};

export const getTimeFieldColumns = (aColumns: any[] = [], aFlagIndex = 4): [string, number][] => {
    return aColumns.filter((aColumn) => isTimeFieldColumn(aColumn, aFlagIndex)).map((aColumn) => [columnName(aColumn), columnType(aColumn)]);
};

export const getDefaultTimeFieldColumn = (aColumns: any[] = [], aFlagIndex = 4) => {
    const sBaseTimeColumn = aColumns.find((aColumn) => isBaseTimeColumn(aColumn, aFlagIndex));
    const sDateTimeColumn = aColumns.find((aColumn) => columnType(aColumn) === DATETIME_COLUMN_TYPE);
    return columnName(sBaseTimeColumn ?? sDateTimeColumn);
};
