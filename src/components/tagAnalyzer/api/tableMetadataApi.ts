import { isArrayTypeColumn, type ArrayColumnMetadata } from '@/utils/arrayValue';
import { fetchArrayColumnMetadata } from '@/api/repository/arrayMetadata';
import { isNeoInternalTable } from '@/utils/internalTable';
import { getRequestSession } from '@/api/core/requestSession';
import { ensureCurrentDatabase } from '@/api/repository/currentDatabase';
import { getTableList } from '@/api/repository/api';
import {
    getCurrentDatabaseId,
    getCurrentDatabaseName,
    hasLogicalDatabases,
    isMountedDatabaseName,
} from '@/utils/currentDatabaseState';
import { fetchDashboardJsonColumnSamples } from '@/api/repository/machiot';
import { parseDashboardTables } from '@/utils';
import { ADMIN_ID } from '@/utils/constants';
import { extractJsonPathsFromSamples } from '@/utils/dashboardJsonValue';
import { isPlainObject, parseFiniteNumber } from '../objectGuards';
import { sqlContains, sqlIdentifier, sqlIdentifierPath, sqlString } from '@/utils/queryText';
import type { RollupDefinition, RollupTableMap } from './rollupMetadata';
import {
    LocalQueryError,
    parseQueryResponse,
    requestSqlQuery,
    type QueryResponse,
} from './machbaseClient';
import { joinSqlLines } from './sql';

type MetadataTarget = 'columns' | 'tag-search' | 'json-path' | 'rollup';
export type TableMetadataErrorKey = 'request-http' | `${MetadataTarget}-${'failed' | 'malformed'}`;

export class TableMetadataLocalError extends Error {
    constructor(message: string, readonly key: TableMetadataErrorKey, readonly status?: number) { super(message); }
}

function parseMetadataResponse(response: unknown, requestMessage: string, malformedMessage: string, prefix: MetadataTarget): QueryResponse {
    try { return parseQueryResponse(response, requestMessage, malformedMessage); }
    catch (error) {
        if (!(error instanceof LocalQueryError)) throw error;
        throw new TableMetadataLocalError(error.message, error.kind === 'http' ? 'request-http' : `${prefix}-${error.kind === 'request' ? 'failed' : 'malformed'}`, error.status);
    }
}

export class TableListLocalError extends Error {
    constructor(message: string, readonly key: 'table-list-failed' | 'table-list-malformed') {
        super(message);
    }
}

export type TableColumn = {
    arrayMetadata?: ArrayColumnMetadata;
    name: string;
    type: number;
    flag: number;
};

export const tableMetadataApi = {
    fetchRollupMetadata,
    fetchTableNames,
    fetchTableColumns,
    fetchTags,
    fetchJsonColumnPaths,
};

// -------------------- Local --------------------

const ROLLUP_METADATA_REQUEST_FAILED_MESSAGE = 'Rollup metadata request failed.';
const MALFORMED_ROLLUP_METADATA_MESSAGE =
    'Rollup metadata response contained malformed rows.';
const ROLLUP_VERSION_STORAGE_KEY = 'V$ROLLUP_VER';
const TABLE_LIST_REQUEST_FAILED_MESSAGE = 'Failed to fetch table names.';

/** `M$SYS_TABLES.TYPE` for a tag table. Verified against a v8.7 catalogue. */
const TAG_TABLE_TYPE = 6;
const MALFORMED_TABLE_LIST_MESSAGE =
    'Table list response contained malformed rows.';
const TABLE_COLUMNS_REQUEST_FAILED_MESSAGE = 'Table columns request failed.';
const MALFORMED_TABLE_COLUMNS_MESSAGE =
    'Table columns response contained malformed rows.';
const TAG_SEARCH_REQUEST_FAILED_MESSAGE =
    'Tag search response was unsuccessful.';
const MALFORMED_TAG_SEARCH_MESSAGE =
    'Tag search response contained malformed rows.';
const JSON_PATH_REQUEST_FAILED_MESSAGE =
    'Failed to fetch JSON column paths.';
const MALFORMED_JSON_PATH_MESSAGE =
    'JSON column response contained malformed rows.';

type RollupMetadataRow = [
    userName: string,
    tableName: string,
    intervalMs: number,
    columnName: string,
    supportsFirstLast: boolean,
];

type RollupMetadataRequest = {
    session: number;
    rollupVersion: string | null;
    promise: Promise<RollupTableMap>;
};

type TableColumnsTarget = {
    databaseIdQuery: string;
    tableName: string;
    userName: string;
};

let rollupMetadataRequest: RollupMetadataRequest | undefined;
let tableNamesRequest: { session: number; promise: Promise<string[]> } | undefined;

async function fetchRollupMetadata(): Promise<RollupTableMap> {
    const rollupVersion: string | null = getConfiguredRollupVersion();
    const session = getRequestSession();
    if (rollupMetadataRequest?.session === session && rollupMetadataRequest.rollupVersion === rollupVersion) {
        return rollupMetadataRequest.promise;
    }

    const requestPromise: Promise<RollupTableMap> =
        fetchRollupMetadataUncached(rollupVersion, session).catch((error) => {
            if (rollupMetadataRequest?.promise === requestPromise) {
                rollupMetadataRequest = undefined;
            }
            throw error;
        });
    rollupMetadataRequest = {
        session,
        rollupVersion,
        promise: requestPromise,
    };

    return requestPromise;
}

/**
 * Every tag table this user can read, on every database, as `database.owner.table`.
 *
 * The list used to come from `GET /api/tables`, which is the one source in the app that the front
 * end does not build. Measured against a v8.7 server holding four active databases and one mounted
 * backup, that endpoint answers **only the session database**: 15 rows, every `DB` column
 * `MACHBASEDB`, and 76 with `showall=true` — still all `MACHBASEDB`. The same server answers 139
 * rows across three databases through `getTableList()`, the query the dashboard and the explorer
 * already use. So the tables of another database were not merely under-qualified in the Tag
 * Analyzer's picker; their rows were never in it, and no amount of front-end repair could put them
 * there. Mounted backups are missing for the same reason, which is why they never appeared either.
 *
 * `parseDashboardTables` then qualifies each row in place, so the names that come out are the same
 * strings the dashboard stores — which is the point: a board handed from one to the other now
 * compares equal.
 *
 * Filtering on `TYPE` alone is deliberate. An earlier draft also required `FLAG === 1` on the
 * reading that 1 meant "Data"; measured, a tag table is `TYPE=6, FLAG=0` and `FLAG=1` belongs to
 * its `_X_DATA_n` partitions (`TYPE=5`), so that condition would have emptied the list. `TYPE=6`
 * already excludes the partitions, the `_X_META` lookup (`TYPE=4`) and the rollup tables, which is
 * what `/api/tables` had been doing for us through its `showall=false` underscore filter.
 */
async function fetchTableNames(): Promise<string[]> {
    // One round trip per burst of callers. The query itself measured 2-3 ms, so the result is not
    // cached beyond the request in flight: a database can be mounted while the editor is open, and
    // a stale list would hide it exactly like the endpoint this replaces did.
    const session = getRequestSession();
    if (tableNamesRequest?.session === session) return tableNamesRequest.promise;
    const promise = fetchTableNamesUncached(session);
    tableNamesRequest = { session, promise };
    try {
        return await promise;
    } finally {
        if (tableNamesRequest?.promise === promise) tableNamesRequest = undefined;
    }
}

async function fetchTableNamesUncached(session: number): Promise<string[]> {
    // getTableList settles the catalogue before selecting the SQL and ordering the result.
    const response: unknown = await getTableList(session);
    if (session !== getRequestSession()) return [];
    if (!isPlainObject(response) || response.success !== true) {
        const reason = isPlainObject(response) && typeof response.reason === 'string' && response.reason
            ? response.reason
            : isPlainObject(response) && isPlainObject(response.data) && typeof response.data.reason === 'string' && response.data.reason
                ? response.data.reason : undefined;
        if (reason) throw new Error(reason);
        throw new TableListLocalError(TABLE_LIST_REQUEST_FAILED_MESSAGE, 'table-list-failed');
    }
    const data: unknown = response.data;
    if (
        !isPlainObject(data) ||
        !Array.isArray(data.columns) ||
        !Array.isArray(data.rows)
    ) {
        throw new TableListLocalError(MALFORMED_TABLE_LIST_MESSAGE, 'table-list-malformed');
    }

    const columns: unknown[] = data.columns;
    const typeIndex: number = columns.indexOf('TABLE_TYPE');
    const nameIndex: number = columns.indexOf('TABLE_NAME');
    if (typeIndex < 0 || nameIndex < 0) {
        throw new TableListLocalError(MALFORMED_TABLE_LIST_MESSAGE, 'table-list-malformed');
    }

    const rows: unknown[] = parseDashboardTables({
        columns,
        rows: data.rows,
    });
    const names: string[] = [];
    for (const row of rows) {
        if (!Array.isArray(row)) continue;
        if (Number(row[typeIndex]) !== TAG_TABLE_TYPE) continue;
        const name: string = String(row[nameIndex] ?? '').trim();
        // Belt and braces. Today every `_NEO_*` table is TYPE 8, so the check above already
        // excludes them and this line changes nothing — which is the point: the picker must not
        // start listing neo's bookkeeping the day one of them is created as a tag table, or the
        // day the type filter is relaxed.
        if (isNeoInternalTable(name)) continue;
        if (name) names.push(name);
    }

    return sortTableNames(Array.from(new Set(names)));
}

/**
 * The session's own database first, then the other active ones, then the mounted backups.
 *
 * Ordering is not decoration here: the series editor falls back to `[0]` when a new series has no
 * table yet, so whatever leads this list becomes the default a user sees. `/api/tables` could only
 * ever return the session database, so its plain name ordering was already session-first by
 * accident; listing every database without this would hand a new panel a table from a mounted
 * backup because its name happens to sort first.
 */
function sortTableNames(names: string[]): string[] {
    const currentDatabase: string = getCurrentDatabaseName().trim().toUpperCase();
    const rank = (name: string): number => {
        const parts: string[] = name.split('.');
        const database: string = parts.length >= 3
            ? parts[0].trim().toUpperCase()
            : currentDatabase;
        if (database === currentDatabase) return 0;
        return isMountedDatabaseName(database) ? 2 : 1;
    };

    // Within a database, by the table's own name — not by the qualified string, which sorts on the
    // owner first and would have led the picker with `MACHBASEDB.KEV.KEV_TAG` where `/api/tables`
    // used to lead with `ATABLE`. The owner still breaks ties between two tables of the same name.
    const bareName = (name: string): string => name.split('.').at(-1) ?? name;

    return names.sort(
        (left, right) => rank(left) - rank(right) ||
            bareName(left).localeCompare(bareName(right)) ||
            left.localeCompare(right),
    );
}

async function fetchTableColumns(tableName: string): Promise<TableColumn[]> {
    if (!tableName) return [];

    // resolveTableColumnsTarget reads the current database synchronously, so the probe has to
    // have settled before it runs — otherwise a short table name is scoped to the pre-v8.7 -1.
    const session = getRequestSession();
    await ensureCurrentDatabase();
    if (session !== getRequestSession()) return [];
    const target = resolveTableColumnsTarget(tableName);
    const sql = buildTableColumnsSql(target);
    const result = await requestSqlQuery(sql, undefined, session);
    if (session !== getRequestSession()) return [];
    const response: QueryResponse = parseMetadataResponse(
        result,
        TABLE_COLUMNS_REQUEST_FAILED_MESSAGE,
        MALFORMED_TABLE_COLUMNS_MESSAGE,
        'columns',
    );

    const columns = parseTableColumns(response.rows);
    const parts = tableName.split('.');
    const dbName = parts.length >= 3 ? parts[0] : getCurrentDatabaseName();
    await Promise.all(columns.filter((column) => isArrayTypeColumn(column.type)).map(async (column) => {
        try {
            column.arrayMetadata = await fetchArrayColumnMetadata({ dbName, userName: target.userName, tableName: target.tableName, valueColumn: column.name });
        } catch {
            // Preserve NAME/TYPE/FLAG and scalar functionality when ARRAY extensions are unavailable.
            // The ARRAY editor/query guard reports the missing metadata and offers a retry.
        }
    }));
    return session === getRequestSession() ? columns : [];
}

async function fetchTags(
    tableName: string,
    tagColumnName: string,
    searchText: string,
    page: number,
    pageSize: number,
): Promise<{ tags: string[]; total: number }> {
    if (!tableName || !tagColumnName) {
        return { tags: [], total: 0 };
    }

    const metaTableNameParts: string[] = tableName.split('.');
    const metaTableBaseName: string = `_${metaTableNameParts.at(-1)}_META`;
    metaTableNameParts.pop();
    metaTableNameParts.push(metaTableBaseName);

    const qualifiedMetaTableName: string = sqlIdentifierPath(...metaTableNameParts);
    const tagColumn: string = sqlIdentifier(tagColumnName);
    const whereSql: string = searchText
        ? `WHERE ${tagColumn} LIKE ${sqlContains(searchText)}`
        : '';
    const safePageSize: number = Math.max(1, Math.floor(pageSize));
    const offset: number =
        (Math.max(1, Math.floor(page)) - 1) * safePageSize;
    const listSql: string = joinSqlLines([
        `SELECT ${tagColumn}`,
        `FROM ${qualifiedMetaTableName}`,
        whereSql,
        `ORDER BY ${tagColumn}`,
        `LIMIT ${offset}, ${safePageSize}`,
    ]);
    const totalSql: string = joinSqlLines([
        'SELECT COUNT(*)',
        `FROM ${qualifiedMetaTableName}`,
        whereSql,
    ]);
    const [response, totalResponse]: QueryResponse[] = await Promise.all(
        [listSql, totalSql].map(async (sql): Promise<QueryResponse> =>
            parseMetadataResponse(
                await requestSqlQuery(sql),
                TAG_SEARCH_REQUEST_FAILED_MESSAGE,
                MALFORMED_TAG_SEARCH_MESSAGE,
                'tag-search',
            ),
        ),
    );

    return {
        tags: parseTagNames(response.rows),
        total: parseTagTotal(totalResponse.rows),
    };
}

async function fetchJsonColumnPaths(
    tableName: string,
    valueColumnName: string,
): Promise<string[]> {
    const response: QueryResponse = parseMetadataResponse(
        await fetchDashboardJsonColumnSamples(tableName, valueColumnName),
        JSON_PATH_REQUEST_FAILED_MESSAGE,
        MALFORMED_JSON_PATH_MESSAGE,
        'json-path',
    );

    return extractJsonPathsFromSamples(
        response.rows.map((row) =>
            Array.isArray(row) ? row[0] : undefined,
        ),
    );
}

function getConfiguredRollupVersion(): string | null {
    return typeof localStorage === 'undefined'
        ? null
        : localStorage.getItem(ROLLUP_VERSION_STORAGE_KEY);
}

async function fetchRollupMetadataUncached(
    rollupVersion: string | null,
    session: number,
): Promise<RollupTableMap> {
    // v8.7 gave `v$rollup` a DATABASE_NAME column, so the database a rollup belongs to can be
    // read straight off the row. The older shape had to reach into V$STORAGE_MOUNT_DATABASES,
    // which only ever names *mounted backups* — on v8.7 that join matches nothing for ordinary
    // tables and every root_table came back NULL, taking the whole rollup map with it.
    await ensureCurrentDatabase();
    if (session !== getRequestSession()) return {};
    let sql: string = hasLogicalDatabases()
        ? `SELECT t1.user_name AS user_name,
  t1.database_name || '.' || t1.root_table AS root_table,
  t1.interval_time AS interval_time, t1.column_name AS column_name, t1.ext_type AS ext_type
FROM (
  SELECT v.database_name, u.name AS user_name, root_table, interval_time, column_name, ext_type
  FROM v$rollup AS v, m$sys_users AS u
  WHERE v.user_id = u.user_id
  GROUP BY v.database_name, root_table, interval_time, user_name, column_name, ext_type
) AS t1
ORDER BY user_name, root_table ASC, interval_time DESC`
        : `SELECT t1.user_name AS user_name,
  CASE WHEN t1.database_id = -1 THEN 'MACHBASEDB' ELSE t2.MOUNTDB END || '.' || t1.root_table AS root_table,
  t1.interval_time AS interval_time, t1.column_name AS column_name, t1.ext_type AS ext_type
FROM (
  SELECT v.database_id, u.name AS user_name, root_table, interval_time, column_name, ext_type
  FROM v$rollup AS v, m$sys_users AS u
  WHERE v.user_id = u.user_id
  GROUP BY v.database_id, root_table, interval_time, user_name, column_name, ext_type
) AS t1 LEFT OUTER JOIN V$STORAGE_MOUNT_DATABASES AS t2 ON (t1.database_id = t2.BACKUP_TBSID)
ORDER BY user_name, root_table ASC, interval_time DESC`;

    if (rollupVersion === 'OLD') {
        sql = `SELECT u.name AS user_name, root_table, interval_time, column_name, ext_type
FROM v$rollup AS v, m$sys_users AS u
WHERE v.user_id = u.user_id
GROUP BY root_table, interval_time, user_name, column_name, ext_type
ORDER BY user_name, root_table ASC, interval_time DESC`;
    }

    const result = await requestSqlQuery(sql, undefined, session);
    if (session !== getRequestSession()) return {};
    const response = parseMetadataResponse(
        result,
        ROLLUP_METADATA_REQUEST_FAILED_MESSAGE,
        MALFORMED_ROLLUP_METADATA_MESSAGE,
        'rollup',
    );

    const rollupMap: RollupTableMap = {};
    for (const row of response.rows) {
        const rollupRow: RollupMetadataRow | undefined =
            parseRollupMetadataRow(row);
        if (!rollupRow) {
            throw new TableMetadataLocalError(MALFORMED_ROLLUP_METADATA_MESSAGE, 'rollup-malformed');
        }

        const [
            userName,
            tableName,
            intervalMs,
            columnName,
            supportsFirstLast,
        ]: RollupMetadataRow = rollupRow;
        rollupMap[userName] ??= {};
        rollupMap[userName][tableName] ??= {};
        const definitions: RollupDefinition[] =
            (rollupMap[userName][tableName][columnName] ??= []);
        const existingDefinition: RollupDefinition | undefined =
            definitions.find(
                (definition) => definition.intervalMs === intervalMs,
            );
        if (existingDefinition) {
            existingDefinition.supportsFirstLast ||= supportsFirstLast;
        } else {
            definitions.push({ intervalMs, supportsFirstLast });
        }
    }

    return rollupMap;
}

function parseRollupMetadataRow(
    row: unknown,
): RollupMetadataRow | undefined {
    if (!Array.isArray(row) || row.length < 5) return undefined;

    const [
        userName,
        tableName,
        interval,
        columnName,
        extType,
    ]: unknown[] = row;
    const intervalMs: number | undefined = parseFiniteNumber(interval);
    const parsedExtType: number | undefined = parseFiniteNumber(extType);
    if (
        typeof userName !== 'string' ||
        typeof tableName !== 'string' ||
        typeof columnName !== 'string' ||
        intervalMs === undefined ||
        intervalMs <= 0 ||
        parsedExtType === undefined
    ) {
        return undefined;
    }

    return [
        userName,
        tableName,
        intervalMs,
        columnName,
        parsedExtType !== 0,
    ];
}

function resolveTableColumnsTarget(tableName: string): TableColumnsTarget {
    const tableParts: string[] = tableName.split('.');
    const isCurrentDatabase = tableParts.length < 3 ||
        tableParts[0].trim().toUpperCase() === getCurrentDatabaseName().trim().toUpperCase();
    const hasUserName: boolean = tableParts.length >= 2;
    const userName: string = tableParts.length >= 3
        ? tableParts[1]
        : tableParts[0];
    return {
        // A qualified local table still uses this session's database id (-1 on legacy servers).
        // Only another database needs a catalogue lookup: logical database or mounted backup.
        databaseIdQuery: isCurrentDatabase
            ? String(getCurrentDatabaseId())
            : hasLogicalDatabases()
                ? `(SELECT DATABASE_ID FROM V$DATABASES WHERE NAME = ${sqlString(tableParts[0])})`
                : `(SELECT BACKUP_TBSID FROM V$STORAGE_MOUNT_DATABASES WHERE MOUNTDB = ${sqlString(tableParts[0])})`,
        tableName: tableParts.at(-1) ?? '',
        userName: hasUserName ? userName : ADMIN_ID.toUpperCase(),
    };
}

function buildTableColumnsSql(target: TableColumnsTarget): string {
    return joinSqlLines([
        'SELECT SYSTEM_COLUMNS.NAME,',
        '       SYSTEM_COLUMNS.TYPE,',
        '       SYSTEM_COLUMNS.FLAG',
        'FROM M$SYS_TABLES SYSTEM_TABLES,',
        '     M$SYS_COLUMNS SYSTEM_COLUMNS,',
        '     M$SYS_USERS SYSTEM_USERS',
        'WHERE SYSTEM_TABLES.DATABASE_ID = SYSTEM_COLUMNS.DATABASE_ID',
        '  AND SYSTEM_TABLES.ID = SYSTEM_COLUMNS.TABLE_ID',
        '  AND SYSTEM_TABLES.USER_ID = SYSTEM_USERS.USER_ID',
        `  AND SYSTEM_USERS.NAME = UPPER(${sqlString(target.userName)})`,
        `  AND SYSTEM_COLUMNS.DATABASE_ID = ${target.databaseIdQuery}`,
        `  AND SYSTEM_TABLES.NAME = ${sqlString(target.tableName)}`,
        "  AND SYSTEM_COLUMNS.NAME <> '_RID'",
        'ORDER BY SYSTEM_COLUMNS.ID',
    ]);
}

function parseTableColumns(rows: unknown[]): TableColumn[] {
    const columns: TableColumn[] = [];

    for (const row of rows) {
        if (
            Array.isArray(row) &&
            typeof row[0] === 'string' &&
            Number.isFinite(Number(row[1]))
        ) {
            columns.push({
                name: row[0],
                type: Number(row[1]),
                flag: Number(row[2] ?? 0),
            });
        }
    }

    return columns;
}

function parseTagNames(rows: unknown[]): string[] {
    const tags: string[] = [];

    for (const row of rows) {
        if (
            Array.isArray(row) &&
            (typeof row[0] === 'string' || typeof row[0] === 'number')
        ) {
            tags.push(String(row[0]));
        }
    }

    return tags;
}

function parseTagTotal(rows: unknown[]): number {
    const firstRow: unknown = rows[0];
    if (!Array.isArray(firstRow)) return 0;

    const total: number = Number(firstRow[0]);
    return Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0;
}
