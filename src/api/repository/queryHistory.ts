import { toEpochMs } from '@/components/newBoard/serverMetrics';
import { getUserName, isCurUserEqualAdmin } from '@/utils';
import { sqlString } from '@/utils/queryText';
import { clipBytes, historyErrorText, sqlHistoryText } from '@/utils/sqlHistoryText';
import { findSysTable, hasSysTable, readRows, runStatement, NoAnswerError, StatementError } from './sysTable';
import { addOptionalColumns, optionalColumns, SetupError, setUpSysTable, type SetupReport, type SysTableSpec } from './sysTableSetup';

// The account's own SQL runs (#1610), kept with SQL in the SYS table `_NEO_QUERY_HISTORY` (design 2.3).
// Only the SQL editor records (`recordQueryRun`), and only for SYS: another account may neither write nor read a SYS table.
// The table is made when recording is started from the screen (`startRecording`), and by nothing else; without it no run is kept.

export type QueryRunStatus = 'completed' | 'failed' | 'cancelled';

/** What a run's time went to, as this browser measured it (ms), in order. One that was not reached or not measured is absent. */
export interface RunPhases {
    /** The script cut into statements: once a press, so only on its first statement. */
    parse?: number;
    /** From sending the statement until its response begins. */
    execute?: number;
    /** Until all of the response is here. */
    receive?: number;
    /** Reading it, until the table is on the screen. */
    render?: number;
}
export const PHASES = ['parse', 'execute', 'receive', 'render'] as const satisfies readonly (keyof RunPhases)[];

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
    /** Absent when the run was kept without them; `elapsedMs` is their sum otherwise. */
    phases?: RunPhases;
}

// Server text is opaque. Keep locally generated errors separate so a language change
// can update the message without repeating a query or a delete.
export type QueryHistoryReason = string | { code: 'account-missing'; account: string } | { code: 'no-response' } | { code: 'table-missing' };

export type QueryHistoryRead =
    | { status: 'ok'; runs: QueryRun[] }
    /** The server has no table: recording has not been started. */
    | { status: 'off' }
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
/** Added to the table after its first version: one that is there may not have them. */
const PHASE_COLUMNS = { parse: 'PARSE_MS', execute: 'EXECUTE_MS', receive: 'RECEIVE_MS', render: 'RENDER_MS' } as const satisfies Record<keyof RunPhases, string>;

class MissingAccount extends StatementError {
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
    if (error instanceof NoAnswerError || (error instanceof StatementError && !error.reason)) return { code: 'no-response' };
    return error instanceof Error ? error.message : String(error);
};

const STATUSES: Readonly<Record<string, QueryRunStatus>> = { Completed: 'completed', Failed: 'failed', Cancelled: 'cancelled' };
const text = (aValue: unknown) => (typeof aValue === 'string' ? aValue : '');
const number = (aValue: unknown) => (aValue === null || aValue === undefined || aValue === '' || !Number.isFinite(Number(aValue)) ? undefined : Number(aValue));

/** One row of the table (COLUMNS' order, then the phase columns that were read), or null when it is not a run. */
export const toQueryRun = (aRow: readonly unknown[], aPhaseColumns: readonly string[] = []): QueryRun | null => {
    const sRow = Object.fromEntries([...COLUMNS, ...aPhaseColumns].map((aColumn, i) => [aColumn, aRow[i]])) as Record<string, unknown>;
    const sPhases = PHASES.flatMap((aPhase) => {
        const sMs = number(sRow[PHASE_COLUMNS[aPhase]]);
        return sMs === undefined ? [] : [[aPhase, sMs]];
    });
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
        phases: sPhases.length ? Object.fromEntries(sPhases) : undefined,
    };
};

/** The account's runs since a time (epoch ms), newest first. */
export const getQueryHistory = async (aFrom: number): Promise<QueryHistoryRead> => {
    try {
        const sTable = await findSysTable(TABLE_NAME);
        if (!sTable) return { status: 'off' };
        const sPhaseColumns = await optionalColumns(HISTORY_TABLE, sTable);
        const sRows = await readRows(
            `SELECT ${[...COLUMNS, ...sPhaseColumns].join(', ')} FROM ${QUERY_HISTORY_TABLE} WHERE ACCOUNT_ID = ${await accountId()}` +
                ` AND STARTED_AT >= FROM_TIMESTAMP(${aFrom}000000) ORDER BY STARTED_AT DESC LIMIT ${MAX_RUNS}`,
        );
        return { status: 'ok', runs: sRows.map((aRow) => toQueryRun(aRow, sPhaseColumns)).filter((aRun): aRun is QueryRun => aRun !== null) };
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
    phases?: RunPhases;
}

export const HISTORY_TABLE: SysTableSpec = {
    name: TABLE_NAME,
    columns: [
        { name: 'ID', type: 'VARCHAR(36)', rule: 'PRIMARY KEY' },
        { name: 'ACCOUNT_ID', type: 'INTEGER', rule: 'NOT NULL' },
        { name: 'STARTED_AT', type: 'DATETIME', rule: 'NOT NULL' },
        { name: 'STATUS', type: 'VARCHAR(16)', rule: 'NOT NULL' },
        { name: 'MODE', type: 'VARCHAR(8)', rule: 'NOT NULL' },
        { name: 'SQL_TEXT', type: 'VARCHAR(8200)' },
        { name: 'MASKED', type: 'SHORT', rule: 'NOT NULL' },
        { name: 'ERROR_TEXT', type: 'VARCHAR(1100)' },
        { name: 'DB_NAME', type: 'VARCHAR(256)' },
        { name: 'FILE_NAME', type: 'VARCHAR(512)' },
        { name: 'TIME_ZONE', type: 'VARCHAR(80)' },
        { name: 'TIME_FORMAT', type: 'VARCHAR(128)' },
        { name: 'ELAPSED_MS', type: 'DOUBLE', rule: 'NOT NULL' },
        { name: 'ROW_COUNT', type: 'LONG' },
        { name: 'PARTIAL', type: 'SHORT', rule: 'NOT NULL' },
        { name: 'RESPONSE_BYTES', type: 'LONG' },
        ...PHASES.map((aPhase) => ({ name: PHASE_COLUMNS[aPhase], type: 'DOUBLE', optional: true })),
    ],
    indexes: [
        { name: `${TABLE_NAME}_IX1`, columns: ['ACCOUNT_ID', 'STARTED_AT'] },
        { name: `${TABLE_NAME}_IX2`, columns: ['STARTED_AT'] },
    ],
};

let sCleanedAt = 0;

const newId = () => {
    const sHex = [...crypto.getRandomValues(new Uint8Array(16))].map((aByte) => aByte.toString(16).padStart(2, '0')).join('');
    return sHex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
};

const STATUS_TEXTS: Readonly<Record<QueryRunStatus, string>> = { completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled' };
const textValue = (aText: string, aBytes: number) => (aText ? sqlString(clipBytes(aText, aBytes)) : 'NULL');
const numberValue = (aNumber: number | undefined) => (aNumber === undefined ? 'NULL' : String(aNumber));

const insertRun = (aRun: EditorRun, aId: string, aAccount: number, aPhaseColumns: readonly string[]) => {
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
        ...PHASES.filter((aPhase) => aPhaseColumns.includes(PHASE_COLUMNS[aPhase])).map((aPhase): [string, string] => [PHASE_COLUMNS[aPhase], numberValue(aRun.phases?.[aPhase])]),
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

/** Runs are not being kept: since when, and why the last one was not. */
export interface RecordFailure {
    since: number;
    reason: QueryHistoryReason;
    /** The table was there and is not any more. */
    gone: boolean;
}
/** The history screen says it: the editor does not. */
let sRecordFailure: RecordFailure | null = null;
export const getRecordFailure = () => sRecordFailure;

/** The account's number and the phase columns there are, once the table was seen to be there. */
let sTarget: { account: number; phaseColumns: readonly string[] } | null = null;

/** Keeps a run of the SQL editor, when the table is there. Never rejects: the statement has run, whether it could be recorded or not. */
export const recordQueryRun = async (aRun: EditorRun): Promise<void> => {
    if (!isCurUserEqualAdmin()) return;
    const sKnown = sTarget !== null;
    try {
        if (sTarget === null) {
            // asked before each run until it is there: it may be made from another window
            const sTable = await findSysTable(TABLE_NAME);
            if (!sTable) {
                if (sRecordFailure) sRecordFailure = { ...sRecordFailure, gone: true };
                return;
            }
            const account = await accountId();
            // a table made before the phases were kept gets their columns; without them the run is kept all the same
            const phaseColumns = await addOptionalColumns(HISTORY_TABLE, sTable).catch((aError): string[] => {
                if (aError instanceof StatementError) return [];
                throw aError;
            });
            sTarget = { account, phaseColumns };
        }
        const { account: sMine, phaseColumns } = sTarget;
        await runStatement(insertRun(aRun, newId(), sMine, phaseColumns));
        sRecordFailure = null;
        await cleanRuns(sMine).catch(() => undefined);
    } catch (aError) {
        sTarget = null;
        // a request cancelled with its session says nothing of the recording
        if (!(aError instanceof StatementError)) return;
        // dropped since it was last seen, or refused for another reason: the catalog tells
        const sGone = sKnown && !(await hasSysTable(TABLE_NAME).catch(() => true));
        sRecordFailure = { since: sRecordFailure?.since ?? Date.now(), reason: reasonOf(aError), gone: sGone };
    }
};

/** No account has this number, so a test record left behind is in nobody's history; the days that are kept take it away. */
const TEST_ACCOUNT = -1;

/** Writes a record, reads it back and takes it away. */
const tryRecord = async () => {
    const sId = newId();
    const sWhere = `FROM ${QUERY_HISTORY_TABLE} WHERE ID = ${sqlString(sId)}`;
    const sTest: EditorRun = { sql: 'SELECT 1', status: 'completed', at: Date.now(), elapsedMs: 0, file: '', database: '', zone: '', timeFormat: '', rows: 0, bytes: 0 };
    let sTaken = false;
    try {
        await runStatement(insertRun(sTest, sId, TEST_ACCOUNT, []));
        if ((await readRows(`SELECT ID ${sWhere}`)).length !== 1) throw new SetupError('not-read', 'The test record was written but could not be read back.');
        sTaken = true;
        await runStatement(`DELETE ${sWhere}`);
        if ((await readRows(`SELECT ID ${sWhere}`)).length) throw new SetupError('not-removed', 'The test record could not be taken away.');
    } catch (aError) {
        if (!sTaken) await runStatement(`DELETE ${sWhere}`).catch(() => undefined);
        throw aError;
    }
    return { data: undefined, note: { found: 'works' as const } };
};

/** Makes the table, or checks the one that is there, and records from then on. */
export const startRecording = async (aReport?: SetupReport) => {
    const sResult = await setUpSysTable(HISTORY_TABLE, tryRecord, aReport);
    if (sResult.ok) {
        sTarget = null;
        sRecordFailure = null;
    }
    return sResult;
};
