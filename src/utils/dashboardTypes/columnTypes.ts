export const VECTOR_COLUMN_TYPE = 173;
export const VECTOR_ELEMENT_BYTES = 4;

export const TABLE_COLUMN_TYPE = [
    { key: 4, value: 'SHORT' },
    { key: 5, value: 'VARCHAR' },
    { key: 6, value: 'DATETIME' },
    { key: 8, value: 'INTEGER' },
    { key: 12, value: 'LONG' },
    { key: 16, value: 'FLOAT' },
    { key: 20, value: 'DOUBLE' },
    { key: 32, value: 'IPV4' },
    { key: 36, value: 'IPV6' },
    { key: 49, value: 'TEXT' },
    { key: 53, value: 'CLOB' },
    { key: 57, value: 'BLOB' },
    { key: 61, value: 'JSON' },
    { key: 97, value: 'BINARY' },
    { key: 104, value: 'USHORT' },
    { key: 108, value: 'UINTEGER' },
    { key: 112, value: 'ULONG' },
    { key: 132, value: 'DECIMAL' },
    // Array columns (`double[4]`, `int[4]`, …). The codes are what M$SYS_COLUMNS.TYPE
    // reports for them; LENGTH beside the type already carries the element count, so
    // the label stays unsized. Deliberately out of DB_NUMBER_TYPE / DB_STRING_TYPE:
    // a list is not a value a chart axis or a tag analyzer field can be built from.
    { key: 137, value: 'SHORT[]' },
    { key: 141, value: 'USHORT[]' },
    { key: 145, value: 'INTEGER[]' },
    { key: 149, value: 'UINTEGER[]' },
    { key: 153, value: 'LONG[]' },
    { key: 157, value: 'ULONG[]' },
    { key: 161, value: 'FLOAT[]' },
    { key: 165, value: 'DOUBLE[]' },
    { key: 169, value: 'DECIMAL[]' },
    { key: VECTOR_COLUMN_TYPE, value: 'VECTOR' },
];
export const DB_NUMBER_TYPE = ['SHORT', 'INTEGER', 'LONG', 'FLOAT', 'DOUBLE', 'USHORT', 'UINTEGER', 'ULONG'];
export const DB_STRING_TYPE = ['VARCHAR', 'DATETIME', 'IPV4', 'IPV6', 'TEXT', 'CLOB', 'JSON'];

export const isNumberTypeColumn = (aType: number) => {
    const colType = TABLE_COLUMN_TYPE.find((item) => item.key === aType);
    if (colType && DB_NUMBER_TYPE.some((item) => item === colType.value)) {
        return true;
    } else {
        return false;
    }
};
