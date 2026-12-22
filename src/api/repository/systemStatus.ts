import { buildPulseSeriesQuery, parsePulseRows, STATZ_TABLE, toEpochMs, type MetricPoint } from '@/components/newBoard/serverMetrics';
import { isCurUserEqualAdmin } from '@/utils';
import { sqlString } from '@/utils/queryText';
import { findSysTable, NoAnswerError, readRows } from './sysTable';

// What the system status and collection health screens read of the server itself (#1610): the metrics it writes into
// `_NEO_STATZ` once a minute, its storage, its sessions and its version.

/** Written every minute the server runs, so it tells which minutes were recorded at all. */
export const RECORDED = 'ps:cpu_percent';

/** The rows of one metric that fall in one step. */
export interface MetricBucket {
    at: number;
    sum: number;
    min: number;
    max: number;
    count: number;
}

export interface MetricWindow {
    /** Epoch ms, both ends included. */
    from: number;
    to: number;
    stepMinutes: number;
}

export interface Storage {
    /** GiB. */
    total: number;
    free: number;
    /** Percent. */
    used: number;
}

export type MetricsRead =
    | {
          status: 'ok';
          window: MetricWindow;
          buckets: Record<string, MetricBucket[]>;
          /** The last few minutes, minute by minute. */
          recent: Record<string, MetricPoint[]>;
          /** When the server last wrote its metrics; undefined when it has not yet. */
          recordedAt?: number;
          storage?: Storage;
      }
    /** The server has no table of metrics. */
    | { status: 'missing' }
    | { status: 'denied' };

const MB_PER_GIB = 1024;

export const readStorage = async (): Promise<Storage | undefined> => {
    const [sTotal, sUsed, sRatio] = ((await readRows('SELECT TOTAL_SPACE, USED_SPACE, USED_RATIO FROM V$STORAGE_USAGE LIMIT 1'))[0] ?? []).map(Number);
    return Number.isFinite(sRatio) ? { total: sTotal / MB_PER_GIB, free: (sTotal - sUsed) / MB_PER_GIB, used: sRatio } : undefined;
};

/** The metrics of a period, in steps. Rejects when they could not be read for a reason other than the two it returns. */
export const readMetrics = async (aNames: readonly string[], aWindow: MetricWindow): Promise<MetricsRead> => {
    const sNames = [...new Set([RECORDED, ...aNames])];
    const sMetrics = sNames.map((name) => ({ name }));
    try {
        const [sRows, sRecentRows, sStorage] = await Promise.all([
            readRows(
                `SELECT NAME, DATE_BIN('minute', ${aWindow.stepMinutes}, TIME, 0) AT_TIME, SUM(VALUE), MIN(VALUE), MAX(VALUE), COUNT(*) FROM ${STATZ_TABLE}` +
                    ` WHERE NAME IN (${sNames.map(sqlString).join(', ')}) AND TIME BETWEEN FROM_TIMESTAMP(${aWindow.from}000000) AND FROM_TIMESTAMP(${aWindow.to}000000)` +
                    ' GROUP BY NAME, AT_TIME ORDER BY AT_TIME',
            ),
            readRows(buildPulseSeriesQuery(sMetrics, '5m')),
            readStorage().catch(() => undefined),
        ]);
        const sBuckets: Record<string, MetricBucket[]> = Object.fromEntries(sNames.map((aName) => [aName, []]));
        for (const [sName, sAt, sum, min, max, count] of sRows) sBuckets[sName]?.push({ at: toEpochMs(sAt), sum, min, max, count });
        const sRecent = parsePulseRows(sRecentRows, sMetrics);
        // nothing lately: when was the last time?
        const sLast =
            sRecent[RECORDED].at(-1)?.time ?? toEpochMs((await readRows(`SELECT MAX(TIME) FROM ${STATZ_TABLE} WHERE NAME = ${sqlString(RECORDED)}`))[0]?.[0]);
        return { status: 'ok', window: aWindow, buckets: sBuckets, recent: sRecent, recordedAt: Number.isFinite(sLast) ? sLast : undefined, storage: sStorage };
    } catch (aError) {
        if (aError instanceof NoAnswerError) throw aError;
        // the catalog shows an account only the tables it may read
        const sName = STATZ_TABLE.split('.').at(-1)!;
        if (await findSysTable(sName)) throw aError;
        return { status: isCurUserEqualAdmin() ? 'missing' : 'denied' };
    }
};

export interface ServerSession {
    id: number;
    user: string;
    client: string;
    address: string;
    database: string;
    loginAt: number;
    zone: string;
}

export interface SessionsRead {
    sessions: ServerSession[];
    /** The engine's own version string. */
    engine: string;
}

export const readSessions = async (): Promise<SessionsRead> => {
    const [sRows, sEngine] = await Promise.all([
        readRows('SELECT ID, USER_NAME, CLIENT_TYPE, USER_IP, CURRENT_DB_NAME, LOGIN_TIME, TIMEZONE FROM V$SESSION WHERE CLOSED = 0 ORDER BY LOGIN_TIME DESC'),
        readRows('SELECT BINARY_SIGNATURE FROM V$VERSION').catch(() => []),
    ]);
    return {
        sessions: sRows.map(([id, user, client, address, database, sLogin, zone]) => ({
            id,
            user,
            client,
            address,
            database,
            loginAt: toEpochMs(sLogin),
            zone,
        })),
        engine: String(sEngine[0]?.[0] ?? ''),
    };
};
