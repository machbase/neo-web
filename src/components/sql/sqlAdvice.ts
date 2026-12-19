export const SERVER_VERSION_SQL = 'SELECT EDITION, BINARY_SIGNATURE FROM V$VERSION';

type Advice = { message: string; example?: string; review?: string };
// Explain known 9.0 syntax failures. No input statement is rewritten or
// submitted again. Only a read-only example can be opened in a new editor.
export function sqlAdvice(sql: string, reason: string): Advice | undefined {
    if (/\bV\$VERSION\b/i.test(sql) && /\bVERSION\b/i.test(sql) && /ERR-2056\b|column name .*not found/i.test(reason)) {
        return {
            message: 'V$VERSION exposes the engine build in BINARY_SIGNATURE. EDITION identifies the server edition.',
            review: SERVER_VERSION_SQL + ';',
        };
    }
    if (
        /^\s*INSERT\s+INTO\b/i.test(sql) &&
        /\bVALUES\s*\([\s\S]*\)\s*SELECT\b/i.test(sql) &&
        /ERR-2010\b|syntax error/i.test(reason)
    ) {
        return {
            message:
                'VALUES and SELECT are separate forms of INSERT. Put computed expressions after SELECT and list the target columns after the table name. Check for duplicate keys before writing.',
            example: 'INSERT INTO target_table (id, name, dt)\nSELECT id + 1, name, dt FROM source_table;',
        };
    }
    if (/ERR-2852\b|invalid row count in FETCH or LIMIT/i.test(reason)) {
        return {
            message:
                'LIMIT, OFFSET and FETCH need non-negative integer counts. Use a whole number for the row count and bind it as LONG when a type is required.',
            example: 'SELECT * FROM source_table ORDER BY id\nOFFSET 10 ROWS FETCH NEXT 20 ROWS ONLY;',
        };
    }
}
