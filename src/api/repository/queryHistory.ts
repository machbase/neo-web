import { toEpochMs } from '@/components/newBoard/serverMetrics';
import { getUserName, isCurUserEqualAdmin } from '@/utils';
import { sqlString } from '@/utils/queryText';
import { clipBytes, historyErrorText, sqlHistoryText } from '@/utils/sqlHistoryText';
import { hasSysTable, readRows, runStatement, StatementError } from './sysTable';

// The account's own SQL runs (#1610), kept with SQL in the SYS table `_NEO_QUERY_HISTORY` (design 2.3).
// Only the SQL editor records (`recordQueryRun`), and only for SYS: another account may neither write nor read a SYS table.

export type QueryRunStatus = 'completed' | 'failed' | 'cancelled';

export interface QueryRun {
    id: string;
    /** Literals and numbers are saved as `?`, comments are dropped. Empty when no text was kept. */
    sql: string;
    /** Something in `sql` was taken out before it was saved. */
    masked: boolean;
    status: QueryRunStatus;
    error: string;
    /** Run to see its query plan. */
    plan: boolean;
    /** When it started (epoch ms). */
    at: number;
    elapsedMs: number;
    file: string;
    database: string;
    zone: string;
    /** Absent when it returned no result set. */
    rows?: number;
    /** Cut at the row limit. */
    partial: boolean;
    /** The size of the response, when it was recorded. */
    bytes?: number;
}

// Server text is opaque. Keep locally generated errors separate so a language change
// can update the message without repeating a query or a delete.
export type QueryHistoryReason = string | { code: 'account-missing'; account: string } | { code: 'no-response' };

export type QueryHistoryRead =
    /** A server without the table has no runs yet: the first one recorded makes it. */
    | { status: 'ok'; runs: QueryRun[] }
    | { status: 'error'; reason: QueryHistoryReason };

const TABLE_NAME = '_NEO_QUERY_HISTORY';
export const QUERY_HISTORY_TABLE = `MACHBASEDB.SYS.${TABLE_NAME}`;
/** As many as are kept for one account (design 2.3). */
const MAX_RUNS = 1000;
const MAX_DAYS = 14;
const CLEAN_EVERY = 60_000;

const COLUMNS = [
    'ID',
    'STARTED_AT',
    'STATUS',
    'MODE',
    'SQL_TEXT',
    'MASKED',
    'ERROR_TEXT',
    'DB_NAME',
    'FILE_NAME',
    'TIME_ZONE',
    'ELAPSED_MS',
    'ROW_COUNT',
    'PARTIAL',
    'RESPONSE_BYTES',
] as const;

class MissingAccount extends Error {
    constructor(readonly account: string) {
        super(`The account ${account} was not found.`);
    }
}

/** Runs belong to an account by its number, not its name: an account made again under the same name is another one. */
const accountId = async (): Promise<number> => {
    const sName = (getUserName() || 'SYS').toUpperCase();
    const sId = (await readRows(`SELECT USER_ID FROM M$SYS_USERS WHERE NAME = ${sqlString(sName)}`))[0]?.[0];
    if (sId === undefined || sId === null || !Number.isInteger(Number(sId))) throw new MissingAccount(sName);
    return Number(sId);
};

const reasonOf = (error: unknown): QueryHistoryReason => {
    if (error instanceof MissingAccount) return { code: 'account-missing', account: error.account };
    if (error instanceof StatementError && !error.reason) return { code: 'no-response' };
    return error instanceof Error ? error.message : String(error);
};

const STATUSES: Readonly<Record<string, QueryRunStatus>> = { Completed: 'completed', Failed: 'failed', Cancelled: 'cancelled' };
const text = (aValue: unknown) => (typeof aValue === 'string' ? aValue : '');
const number = (aValue: unknown) => (aValue === null || aValue === undefined || aValue === '' || !Number.isFinite(Number(aValue)) ? undefined : Number(aValue));

/** One row of the table (COLUMNS' order), or null when it is not a run. */
export const toQueryRun = (aRow: readonly unknown[]): QueryRun | null => {
    const sRow = Object.fromEntries(COLUMNS.map((aColumn, i) => [aColumn, aRow[i]])) as Record<(typeof COLUMNS)[number], unknown>;
    const sStatus = STATUSES[text(sRow.STATUS)];
    const sAt = toEpochMs(sRow.STARTED_AT);
    if (!sStatus || !Number.isFinite(sAt) || !text(sRow.ID)) return null;
    return {
        id: text(sRow.ID),
        sql: text(sRow.SQL_TEXT),
        masked: number(sRow.MASKED) === 1,
        status: sStatus,
        error: text(sRow.ERROR_TEXT),
        plan: sRow.MODE === 'plan',
        at: sAt,
        elapsedMs: number(sRow.ELAPSED_MS) ?? 0,
        file: text(sRow.FILE_NAME),
        database: text(sRow.DB_NAME),
        zone: text(sRow.TIME_ZONE),
        rows: number(sRow.ROW_COUNT),
        partial: number(sRow.PARTIAL) === 1,
        bytes: number(sRow.RESPONSE_BYTES),
    };
};

/** The account's runs since a time (epoch ms), newest first. */
export const getQueryHistory = async (aFrom: number): Promise<QueryHistoryRead> => {
    try {
        if (!(await hasSysTable(TABLE_NAME))) return { status: 'ok', runs: [] };
        const sRows = await readRows(
            `SELECT ${COLUMNS.join(', ')} FROM ${QUERY_HISTORY_TABLE} WHERE ACCOUNT_ID = ${await accountId()}` +
                ` AND STARTED_AT >= FROM_TIMESTAMP(${aFrom}000000) ORDER BY STARTED_AT DESC LIMIT ${MAX_RUNS}`,
        );
        return { status: 'ok', runs: sRows.map(toQueryRun).filter((aRun): aRun is QueryRun => aRun !== null) };
    } catch (aError) {
        return { status: 'error', reason: reasonOf(aError) };
    }
};

/** Deletes every run of the account. Resolves to why it failed, or null. */
export const clearQueryHistory = async (): Promise<QueryHistoryReason | null> => {
    try {
        await runStatement(`DELETE FROM ${QUERY_HISTORY_TABLE} WHERE ACCOUNT_ID = ${await accountId()}`);
        return null;
    } catch (aError) {
        return reasonOf(aError);
    }
};

/** One statement the SQL editor sent, as it ended. */
export interface EditorRun {
    sql: string;
    /** What the server's splitter calls it (`select`, `explain` …), when it does. */
    stmtType?: string;
    status: QueryRunStatus;
    /** Why it failed. */
    error?: string;
    at: number;
    elapsedMs: number;
    file: string;
    database: string;
    zone: string;
    timeFormat: string;
    /** Absent when it returned no result set. */
    rows?: number;
    partial?: boolean;
    bytes?: number;
}

const CREATE = [
    `CREATE TABLE IF NOT EXISTS ${QUERY_HISTORY_TABLE} (` +
        'ID VARCHAR(36) PRIMARY KEY, ACCOUNT_ID INTEGER NOT NULL, STARTED_AT DATETIME NOT NULL, STATUS VARCHAR(16) NOT NULL,' +
        ' MODE VARCHAR(8) NOT NULL, SQL_TEXT VARCHAR(8200), MASKED SHORT NOT NULL, ERROR_TEXT VARCHAR(1100), DB_NAME VARCHAR(256),' +
        ' FILE_NAME VARCHAR(512), TIME_ZONE VARCHAR(80), TIME_FORMAT VARCHAR(128), ELAPSED_MS DOUBLE NOT NULL,' +
        ' ROW_COUNT LONG, PARTIAL SHORT NOT NULL, RESPONSE_BYTES LONG)',
    `CREATE INDEX IF NOT EXISTS ${TABLE_NAME}_IX1 ON ${QUERY_HISTORY_TABLE} (ACCOUNT_ID, STARTED_AT)`,
    `CREATE INDEX IF NOT EXISTS ${TABLE_NAME}_IX2 ON ${QUERY_HISTORY_TABLE} (STARTED_AT)`,
];

/** The account's number once the table is there. Asked once a page, and again after a write that failed. */
let sReady: Promise<number> | null = null;
let sCleanedAt = 0;

const prepare = async (): Promise<number> => {
    if (!(await hasSysTable(TABLE_NAME))) for (const sStatement of CREATE) await runStatement(sStatement);
    return accountId();
};

const newId = () => {
    const sHex = [...crypto.getRandomValues(new Uint8Array(16))].map((aByte) => aByte.toString(16).padStart(2, '0')).join('');
    return sHex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
};

const STATUS_TEXTS: Readonly<Record<QueryRunStatus, string>> = { completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled' };
const textValue = (aText: string, aBytes: number) => (aText ? sqlString(clipBytes(aText, aBytes)) : 'NULL');
const numberValue = (aNumber: number | undefined) => (aNumber === undefined ? 'NULL' : String(aNumber));

const insertRun = (aRun: EditorRun, aId: string, aAccount: number) => {
    const sSql = sqlHistoryText(aRun.sql);
    // 8192 and an ellipsis fit the column
    const sText = clipBytes(sSql.text, 8192);
    const sError = !aRun.error ? '' : sSql.text ? historyErrorText(aRun.error) : 'Statement details not retained.';
    const sValues: [string, string][] = [
        ['ID', sqlString(aId)],
        ['ACCOUNT_ID', String(aAccount)],
        ['STARTED_AT', `FROM_TIMESTAMP(${Math.round(aRun.at)}000000)`],
        ['STATUS', sqlString(STATUS_TEXTS[aRun.status])],
        ['MODE', (aRun.stmtType ? aRun.stmtType === 'explain' : /^explain\b/i.test(sSql.text)) ? "'plan'" : "'sql'"],
        ['SQL_TEXT', textValue(sText, 8200)],
        ['MASKED', sSql.masked || sText !== sSql.text ? '1' : '0'],
        ['ERROR_TEXT', textValue(sError, 1097)],
        ['DB_NAME', textValue(aRun.database, 253)],
        ['FILE_NAME', textValue(aRun.file, 509)],
        ['TIME_ZONE', textValue(aRun.zone, 77)],
        ['TIME_FORMAT', textValue(aRun.timeFormat, 125)],
        ['ELAPSED_MS', String(aRun.elapsedMs)],
        ['ROW_COUNT', numberValue(aRun.rows)],
        ['PARTIAL', aRun.partial ? '1' : '0'],
        ['RESPONSE_BYTES', numberValue(aRun.bytes)],
    ];
    return `INSERT INTO ${QUERY_HISTORY_TABLE} (${sValues.map(([aColumn]) => aColumn).join(', ')}) VALUES (${sValues.map(([, aValue]) => aValue).join(', ')})`;
};

/** Runs past the days or the number that are kept. */
const cleanRuns = async (aAccount: number) => {
    if (Date.now() - sCleanedAt < CLEAN_EVERY) return;
    sCleanedAt = Date.now();
    await runStatement(`DELETE FROM ${QUERY_HISTORY_TABLE} WHERE STARTED_AT < FROM_TIMESTAMP(${sCleanedAt - MAX_DAYS * 86_400_000}000000)`);
    const sPast = (await readRows(`SELECT STARTED_AT FROM ${QUERY_HISTORY_TABLE} WHERE ACCOUNT_ID = ${aAccount} ORDER BY STARTED_AT DESC LIMIT ${MAX_RUNS}, 1`))[0]?.[0];
    const sPastMs = toEpochMs(sPast);
    // up to the end of that millisecond: the number read here has lost its last digits
    if (sPast && Number.isFinite(sPastMs))
        await runStatement(`DELETE FROM ${QUERY_HISTORY_TABLE} WHERE ACCOUNT_ID = ${aAccount} AND STARTED_AT < FROM_TIMESTAMP(${Math.floor(sPastMs) + 1}000000)`);
};

/** Why the last run could not be recorded; empty once one could. The history screen says it: the editor does not. */
let sRecordFailure: QueryHistoryReason = '';
export const getRecordFailure = () => sRecordFailure;

/** Keeps a run of the SQL editor. Never rejects: the statement has run, whether it could be recorded or not. */
export const recordQueryRun = async (aRun: EditorRun): Promise<void> => {
    if (!isCurUserEqualAdmin()) return;
    const sId = newId();
    // twice: the table may have been dropped since it was made
    for (let i = 0; i < 2; i++) {
        try {
            const sAccount = await (sReady ??= prepare());
            await runStatement(insertRun(aRun, sId, sAccount));
            sRecordFailure = '';
            await cleanRuns(sAccount).catch(() => undefined);
            return;
        } catch (aError) {
            sReady = null;
            sRecordFailure = reasonOf(aError);
        }
    }
};
