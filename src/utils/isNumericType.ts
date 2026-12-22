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
export const isNumericType = (t: unknown): boolean => {
    if (typeof t === 'number') return NUMERIC_TYPE_CODES.has(t);
    if (typeof t === 'string') {
        const normalized = t.trim().toLowerCase().split('(')[0];
        return NUMERIC_TYPE_NAMES.has(normalized);
    }
    return false;
};
