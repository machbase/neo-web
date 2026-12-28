import { toEpochMs } from '@/components/newBoard/serverMetrics';
import { sqlString } from '@/utils/queryText';
import { clipBytes } from '@/utils/sqlHistoryText';
import { hasOwnTable, ownTable, readRows, runStatement, NoAnswerError, StatementError } from './sysTable';
import { setUpOwnTable, type OwnTableSpec } from './ownTableSetup';

// The files Import data loaded (#1610), a row a load, in the account's own table `_NEO_IMPORT_JOB` (design 3.2). The page that
// loads writes its row as it goes: the row of a page that went away stays `running`, and is told by when it last changed.
// What other accounts loaded is not known here. The table is made with the first load. Keeping the record never holds up or fails the load: `save` answers why it was not kept.

export type ImportJobStatus = 'running' | 'stopping' | 'completed' | 'partial' | 'review' | 'failed' | 'cancelled';

export interface ImportJobFile {
    name: string;
    size: number;
    /** From the stage's folder; absent for a file of a computer. */
    path?: string;
    /** When the file had last changed, in epoch ms. */
    modified?: number;
    rows: number;
    saved: number;
    /** Left out by the check. */
    left: number;
    refused: number;
    /** Not known whether they were saved. */
    unknown: number;
}

export interface ImportJob {
    id: string;
    status: ImportJobStatus;
    /** OWNER.NAME of the stage the files were read from; absent for files of a computer. */
    stage?: string;
    database: string;
    user: string;
    table: string;
    files: readonly ImportJobFile[];
    /** How the files were read and where each column went, as Import data needs it to do the same again. */
    spec: unknown;
    bytes: number;
    rows: number;
    left: number;
    saved: number;
    refused: number;
    unknown: number;
    /** Why it did not end well. */
    message?: string;
    /** Epoch ms. */
    createdAt: number;
    updatedAt: number;
    finishedAt?: number;
}

export type ImportJobsRead =
    | { status: 'ok'; jobs: ImportJob[] }
    /** No load has been recorded: the server has no table. */
    | { status: 'off' }
    | { status: 'error'; reason: string };

const TABLE_NAME = '_NEO_IMPORT_JOB';
const table = () => ownTable(TABLE_NAME);
export const KEPT_DAYS = 14;
/** A load tells of itself more often than this; one that has not is no longer going on. */
export const SILENT_MS = 60_000;

export const IMPORT_JOB_TABLE: OwnTableSpec = {
    name: TABLE_NAME,
    columns: [
        { name: 'ID', type: 'VARCHAR(36)', rule: 'PRIMARY KEY' },
        { name: 'STATUS', type: 'VARCHAR(16)', rule: 'NOT NULL' },
        { name: 'SOURCE_TYPE', type: 'VARCHAR(8)', rule: 'NOT NULL' },
        { name: 'SOURCE_STAGE', type: 'VARCHAR(256)' },
        { name: 'TARGET_DB', type: 'VARCHAR(256)', rule: 'NOT NULL' },
        { name: 'TARGET_OWNER', type: 'VARCHAR(80)', rule: 'NOT NULL' },
        { name: 'TARGET_TABLE', type: 'VARCHAR(256)', rule: 'NOT NULL' },
        { name: 'TARGET_ID', type: 'LONG' },
        { name: 'FILE_NAMES', type: 'VARCHAR(4096)', rule: 'NOT NULL' },
        { name: 'FILES', type: 'TEXT', rule: 'NOT NULL' },
        { name: 'SPEC', type: 'TEXT', rule: 'NOT NULL' },
        { name: 'INPUT_BYTES', type: 'LONG', rule: 'NOT NULL' },
        { name: 'TOTAL_ROWS', type: 'LONG', rule: 'NOT NULL' },
        { name: 'EXCLUDED_ROWS', type: 'LONG', rule: 'NOT NULL' },
        { name: 'WRITTEN_ROWS', type: 'LONG', rule: 'NOT NULL' },
        { name: 'REJECTED_ROWS', type: 'LONG', rule: 'NOT NULL' },
        { name: 'UNKNOWN_ROWS', type: 'LONG', rule: 'NOT NULL' },
        { name: 'MESSAGE', type: 'VARCHAR(1024)' },
        { name: 'CREATED_AT', type: 'DATETIME', rule: 'NOT NULL' },
        { name: 'UPDATED_AT', type: 'DATETIME', rule: 'NOT NULL' },
        { name: 'FINISHED_AT', type: 'DATETIME' },
    ],
    indexes: [
        { name: `${TABLE_NAME}_IX1`, columns: ['CREATED_AT'] },
        { name: `${TABLE_NAME}_IX2`, columns: ['TARGET_DB', 'TARGET_OWNER', 'TARGET_TABLE'] },
        { name: `${TABLE_NAME}_IX3`, columns: ['SOURCE_STAGE'] },
    ],
};

const LISTED = [
    'ID',
    'STATUS',
    'SOURCE_STAGE',
    'TARGET_DB',
    'TARGET_OWNER',
    'TARGET_TABLE',
    'FILES',
    'SPEC',
    'INPUT_BYTES',
    'TOTAL_ROWS',
    'EXCLUDED_ROWS',
    'WRITTEN_ROWS',
    'REJECTED_ROWS',
    'UNKNOWN_ROWS',
    'MESSAGE',
    'CREATED_AT',
    'UPDATED_AT',
    'FINISHED_AT',
] as const;

const parsed = (aText: unknown) => {
    try {
        return JSON.parse(String(aText));
    } catch {
        return undefined;
    }
};
const toJob = (aRow: readonly any[]): ImportJob => {
    const sRow = Object.fromEntries(LISTED.map((aName, i) => [aName, aRow[i]])) as Record<(typeof LISTED)[number], any>;
    const sFiles = parsed(sRow.FILES);
    return {
        id: sRow.ID,
        status: sRow.STATUS,
        stage: sRow.SOURCE_STAGE || undefined,
        database: sRow.TARGET_DB,
        user: sRow.TARGET_OWNER,
        table: sRow.TARGET_TABLE,
        files: Array.isArray(sFiles) ? sFiles : [],
        spec: parsed(sRow.SPEC),
        bytes: Number(sRow.INPUT_BYTES),
        rows: Number(sRow.TOTAL_ROWS),
        left: Number(sRow.EXCLUDED_ROWS),
        saved: Number(sRow.WRITTEN_ROWS),
        refused: Number(sRow.REJECTED_ROWS),
        unknown: Number(sRow.UNKNOWN_ROWS),
        message: sRow.MESSAGE || undefined,
        createdAt: toEpochMs(sRow.CREATED_AT),
        updatedAt: toEpochMs(sRow.UPDATED_AT),
        finishedAt: sRow.FINISHED_AT ? toEpochMs(sRow.FINISHED_AT) : undefined,
    };
};

export interface ImportJobFilter {
    /** OWNER.NAME */
    stage?: string;
    table?: Pick<ImportJob, 'database' | 'user' | 'table'>;
}

/** The account's loads of the days that are kept, newest first. */
export const listImportJobs = async ({ stage, table: sInto }: ImportJobFilter = {}): Promise<ImportJobsRead> => {
    try {
        if (!(await hasOwnTable(TABLE_NAME))) return { status: 'off' };
        const sWhere = [
            `CREATED_AT >= FROM_TIMESTAMP(${Date.now() - KEPT_DAYS * 86_400_000}000000)`,
            ...(stage ? [`SOURCE_STAGE = ${sqlString(stage)}`] : []),
            ...(sInto
                ? [`TARGET_DB = ${sqlString(sInto.database)}`, `TARGET_OWNER = ${sqlString(sInto.user)}`, `TARGET_TABLE = ${sqlString(sInto.table)}`]
                : []),
        ];
        const sRows = await readRows(`SELECT ${LISTED.join(', ')} FROM ${table()} WHERE ${sWhere.join(' AND ')} ORDER BY CREATED_AT DESC LIMIT 1000`);
        return { status: 'ok', jobs: sRows.map(toJob) };
    } catch (aError) {
        // a request cancelled with its session is the caller's to drop
        if (!(aError instanceof StatementError)) throw aError;
        // empty: no answer came, and the screen says so in its own words
        return { status: 'error', reason: aError instanceof NoAnswerError ? '' : (aError.reason ?? '') };
    }
};

/** The latest of the jobs that saved rows of that file. `aJobs` is newest first. */
export const lastLoadOf = (aJobs: readonly ImportJob[], aStage: string, aPath: string) =>
    aJobs.find(({ stage, files }) => stage === aStage && files.some(({ path, saved }) => path === aPath && saved > 0));

const timeSql = (aMs: number) => `FROM_TIMESTAMP(${Math.round(aMs)}000000)`;
const changing = (aJob: ImportJob): [string, string][] => [
    ['STATUS', sqlString(aJob.status)],
    ['FILES', sqlString(JSON.stringify(aJob.files))],
    ['SPEC', sqlString(JSON.stringify(aJob.spec ?? {}))],
    ['TOTAL_ROWS', String(aJob.rows)],
    ['EXCLUDED_ROWS', String(aJob.left)],
    ['WRITTEN_ROWS', String(aJob.saved)],
    ['REJECTED_ROWS', String(aJob.refused)],
    ['UNKNOWN_ROWS', String(aJob.unknown)],
    ['MESSAGE', aJob.message ? sqlString(clipBytes(aJob.message, 1021)) : 'NULL'],
    ['UPDATED_AT', timeSql(aJob.updatedAt)],
    ['FINISHED_AT', aJob.finishedAt ? timeSql(aJob.finishedAt) : 'NULL'],
];

/** randomUUID is there only over HTTPS. */
export const newJobId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((aByte) => aByte.toString(16).padStart(2, '0')).join('');

/** Puts a new job in, making the table when there is none. Answers why it was not kept, or nothing. */
export const addImportJob = async (aJob: ImportJob): Promise<string | undefined> => {
    try {
        const sSetup = await setUpOwnTable(IMPORT_JOB_TABLE, async () => {
            const sValues: [string, string][] = [
                ['ID', sqlString(aJob.id)],
                ['SOURCE_TYPE', aJob.stage ? "'stage'" : "'upload'"],
                ['SOURCE_STAGE', aJob.stage ? sqlString(aJob.stage) : 'NULL'],
                ['TARGET_DB', sqlString(aJob.database)],
                ['TARGET_OWNER', sqlString(aJob.user)],
                ['TARGET_TABLE', sqlString(aJob.table)],
                ['FILE_NAMES', sqlString(clipBytes(aJob.files.map(({ name }) => name).join(', '), 4093))],
                ['INPUT_BYTES', String(aJob.bytes)],
                ['CREATED_AT', timeSql(aJob.createdAt)],
                ...changing(aJob),
            ];
            await runStatement(
                `INSERT INTO ${table()} (${sValues.map(([aName]) => aName).join(', ')}) VALUES (${sValues.map(([, aValue]) => aValue).join(', ')})`,
            );
            return { data: undefined, note: 'recorded' };
        });
        if (!sSetup.ok) return sSetup.failure.reason;
        // it is in: what is past its days goes with it, and the next one tries again when it does not
        await runStatement(`DELETE FROM ${table()} WHERE CREATED_AT < ${timeSql(Date.now() - KEPT_DAYS * 86_400_000)}`).catch(() => undefined);
    } catch (aError) {
        return aError instanceof Error ? aError.message : String(aError);
    }
};

/** Writes how a job goes. Answers why it was not kept, or nothing. */
export const updateImportJob = async (aJob: ImportJob): Promise<string | undefined> => {
    try {
        await runStatement(
            `UPDATE ${table()} SET ${changing(aJob)
                .map(([aName, aValue]) => `${aName} = ${aValue}`)
                .join(', ')} WHERE ID = ${sqlString(aJob.id)}`,
        );
    } catch (aError) {
        return aError instanceof Error ? aError.message : String(aError);
    }
};
