import { fetchTqlWithoutConsole } from './database';
import { ArrayValueError, createArrayColumnMetadata, type ArrayColumnMetadata } from '@/utils/arrayValue';
import { sqlString } from '@/utils/queryText';

export type ArrayMetadataErrorKey = 'array-metadata-failed' | 'array-metadata-missing' | 'array-metadata-invalid' | 'array-metadata-decimal';
export class ArrayMetadataLocalError extends Error {
    constructor(message: string, readonly localKey: ArrayMetadataErrorKey) { super(message); }
}

export type ArrayMetadataParams = { dbName: string; userName: string; tableName: string; valueColumn: string; signal?: AbortSignal };

/** M$SYS_COLUMNS.LENGTH is ARRAY cardinality (verified on dev-4158).
 * Keep this optional enrichment separate from NAME/TYPE/FLAG so old schemas still work.
 */
export async function fetchArrayColumnMetadata({ dbName, userName, tableName, valueColumn, signal }: ArrayMetadataParams): Promise<ArrayColumnMetadata> {
    const sql = `SELECT MC.TYPE, MC.LENGTH, MC.PRECISION, MC.SCALE FROM M$SYS_COLUMNS MC, M$SYS_TABLES MT, M$SYS_USERS MU WHERE MC.TABLE_ID = MT.ID AND MC.DATABASE_ID = MT.DATABASE_ID AND MT.USER_ID = MU.USER_ID AND MT.DATABASE_NAME = UPPER(${sqlString(dbName)}) AND MU.NAME = UPPER(${sqlString(userName)}) AND MT.NAME = UPPER(${sqlString(tableName)}) AND MC.NAME = UPPER(${sqlString(valueColumn)})`;
    const { svrState, svrData, svrReason } = await fetchTqlWithoutConsole(sql, undefined, signal);
    if (!svrState) throw svrReason ? new Error(svrReason) : new ArrayMetadataLocalError('Unable to read ARRAY metadata.', 'array-metadata-failed');
    const row = svrData?.rows?.[0];
    if (!Array.isArray(row)) throw new ArrayMetadataLocalError('ARRAY column metadata was not found.', 'array-metadata-missing');
    try { return createArrayColumnMetadata(row[0], row[1], row[2], row[3]); }
    catch (error) {
        if (error instanceof ArrayValueError && (error.code === 'metadata-invalid' || error.code === 'metadata-decimal')) {
            throw new ArrayMetadataLocalError(error.message, `array-${error.code}`);
        }
        throw error;
    }
}
