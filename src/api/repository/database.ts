import { checkRollupSession, createVersionProbe } from '@/dashboardRuntime/boardStartup';
import { getRequestSession } from '../core/requestSession';
import { SQL_BASE_LIMIT } from '@/utils/sqlFormatter';
import request from '../core';
import { tqlString } from '@/utils/queryText';
import { queryFailureMessage } from '@/utils/resMessage';

const parseTqlResponse = (data: any) => {
    if (typeof data === 'string') {
        try {
            return JSON.parse(data);
        } catch {
            return data;
        }
    }
    return data;
};

const getReasonText = (data: any) => {
    const parsedData = parseTqlResponse(data?.data ?? data);
    const reason = parsedData?.reason ?? data?.reason;
    if (typeof reason === 'string') return reason;
    if (reason === null || reason === undefined) return data?.toString?.() ?? '';
    try {
        return JSON.stringify(reason);
    } catch {
        return String(reason);
    }
};

/**
 * The `use(...)` directive for a database, or nothing when there is none to name.
 *
 * (Named `build…` rather than `use…` so the react-hooks lint rule does not read it as a hook.)
 */
const buildUseDirective = (aDatabase?: string) => {
    const sName = String(aDatabase ?? '').trim();
    return sName ? `use(${tqlString(sName)})` : '';
};

/**
 * `use` runs the statement against a named database instead of the session's own.
 *
 * It exists for catalogue views that are scoped to the session's database and carry no column
 * saying so, which a statement cannot filter. `V$RETENTION_JOB` was the view that forced it in,
 * and is no longer one: measured on engine dev-4158 it now carries `DATABASE_ID`/`DATABASE_NAME`
 * and answers with every database's jobs whatever the session — the same two rows under
 * `use('FACTORY_A')`, under `use('MACHBASEDB')` and with no directive at all. Its caller filters
 * on `DATABASE_ID` instead (see `buildRetentionQuery`), so nothing passes a database today. The
 * directive is kept because the shape of the next such view is not known in advance; before
 * reaching for it, measure that `use()` actually narrows the view in question.
 *
 * Servers older than v8.7 do not know the directive and answer `unknown env: use`, so a caller
 * passes a database only when `hasLogicalDatabases()` says the server has them.
 */
const wrapSqlForTql = (sql: string, database?: string) => {
    const sUse = buildUseDirective(database);
    return `SQL(${sUse ? sUse + ', ' : ''}${tqlString(sql)})\nJSON()`;
};

const requestQuery = (query: string, preserveArrayNumbers = false): Promise<any> =>
    request({
        method: 'GET',
        url: `/api/query?q=` + encodeURIComponent(query),
        ...(preserveArrayNumbers ? { preserveArrayNumbers: true } : {}),
    } as any);
export const fetchQuery = async (query: string, preserveArrayNumbers = false) => {
    const sData = await requestQuery(query, preserveArrayNumbers);
    // a refusal is the server's own answer; a failed request, or a page put up by something in front of the server, has none
    const sIsAnswer = typeof (sData?.success ?? sData?.data?.success) === 'boolean';
    return {
        ...(sData?.status != null ? { status: sData.status } : {}),
        svrState: sData?.success === true && !(sData?.status >= 400),
        svrData: sData?.data,
        svrReason: getReasonText(sData),
        ...(sIsAnswer ? {} : { svrUnanswered: true }),
    };
};

/** An empty error message lets the view supply a localized explanation. */
export const fetchQueryRows = async (query: string): Promise<unknown[][]> => {
    const response = await requestQuery(query);
    if (response?.success !== true || response?.status >= 400) throw new Error(queryFailureMessage(response));
    return response.data?.rows ?? [];
};

/**
 * Run SQL through TQL over POST.
 *
 * The body carries the statement, so nothing about its length reaches a URL — which is what makes
 * this the transport for queries whose size is driven by user selection (a JSON key projection adds
 * one `->` expression per selected key, and `fetchQuery` would percent-encode all of it into
 * `?q=`). `signal` abandons a read the caller has already moved on from. `aDatabase` keeps logical
 * database routing identical to the other TQL callers.
 */
export const fetchTqlWithoutConsole = async (aSql: string, aDatabase?: string, signal?: AbortSignal, preserveArrayNumbers = false) => {
    const query = wrapSqlForTql(aSql, aDatabase);
    const consoleId = localStorage.getItem('consoleId');

    const requestConfig: any = {
        method: 'POST',
        url: `/api/tql`,
        data: query,
        signal,
        ...(preserveArrayNumbers ? { preserveArrayNumbers: true } : {}),
    };

    // `consoleId + '…' || ''` never reached its `|| ''` (`+` binds first), so before the console connected this sent
    // "null, console-log-level=NONE". With no console id there is nothing to name: leave the header out (F-49).
    requestConfig.headers = {
        ...(consoleId ? { 'X-Console-Id': consoleId + ', console-log-level=NONE' } : {}),
        'X-Console-Log-Level': 'NONE',
    };

    const sData: any = await request(requestConfig);
    const parsedData = parseTqlResponse(sData?.data);

    return { svrState: parsedData?.success ?? false, svrData: parsedData?.data, svrReason: getReasonText(sData) };
};

export const fetchTqlQuery = async (aSql: string, aPage: number, aTake: number | undefined = SQL_BASE_LIMIT) => {
    const query = `SQL(${tqlString(aSql)})\nDROP(${aPage * SQL_BASE_LIMIT})\nTAKE(${aTake})\nJSON()`;
    const sData: any = await request({
        method: 'POST',
        url: `/api/tql/dsh`,
        data: query,
    });

    return { svrState: sData?.data?.success ?? false, svrData: sData?.data?.data, svrReason: getReasonText(sData) };
};

const probeRollupVersion = createVersionProbe(() => fetchQuery('SELECT count(DATABASE_ID) FROM V$ROLLUP'), getRequestSession);

export async function fetchRollupVersion() {
    const session = getRequestSession();
    const version = await probeRollupVersion();
    checkRollupSession(session, getRequestSession());
    // Home calls this again after logout has cleared DB Explorer's compatibility hint.
    try {
        localStorage.setItem('V$ROLLUP_VER', version);
    } catch {
        // Dashboard queries still have the proven version when storage is unavailable.
    }
    return version;
}
