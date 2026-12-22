import { getChartRequestFailureDetails, getChartRequestFailureReason } from '@/utils/fileRequestResult';
import type { TFunction } from 'i18next';
import type { OpenInToolSource } from '@/components/screens/shared/OpenInToolModal';
import type { STATEMENT_TYPE } from '@/utils/sqlFormatter';
import type { SqlDiagnostic } from './sqlDiagnostic';

// What a statement run in the SQL editor left behind (#1610), and what is read out of the server's answer.

export interface SqlResultData {
    columns: string[];
    types: string[];
    rows: unknown[][];
}

export interface SqlResult {
    key: string;
    /** Its place among the run's results, or among the pinned ones. */
    number: number;
    /** As it was sent: with the tab's database in `env.use`. */
    statement: STATEMENT_TYPE;
    status: 'done' | 'failed' | 'cancelled';
    /** Kept by the user: another run leaves it. */
    pinned: boolean;
    at: number;
    /** The server's own time, as it wrote it: `4.100208ms`. */
    elapse: string;
    /** Rows asked for at a time, and how many times. */
    limit: number;
    pages: number;
    /** No more rows on the server. */
    ended: boolean;
    timeFormat: string;
    timeZone: string;
    data?: SqlResultData;
    error?: SqlDiagnostic;
}

const LITERAL_OR_COMMENT = /'(?:[^'\\]|\\.|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g;
const LEADING_COMMENTS = /^(?:\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/;
export const withoutLeadingComments = (aSql: string) => aSql.replace(LEADING_COMMENTS, '');

/** The splitter's word for the statement; its first word where the splitter could not tell, as after a leading comment. */
const kindOf = ({ stmtType, text }: STATEMENT_TYPE) => (stmtType || /^\w*/.exec(withoutLeadingComments(text))![0]).toLowerCase();
export const isSelect = (aStatement: STATEMENT_TYPE) => ['select', 'with'].includes(kindOf(aStatement));
/** Running it again changes nothing on the server. */
export const isRead = (aStatement: STATEMENT_TYPE) => ['select', 'with', 'show', 'desc', 'describe', 'explain'].includes(kindOf(aStatement));

/** `1m2.5s` or `984.25µs` from the TQL sink, in milliseconds. `undefined` for any other shape. */
const ELAPSE_UNITS: Readonly<Record<string, number>> = { ns: 1e-6, us: 1e-3, µs: 1e-3, ms: 1, s: 1e3, m: 6e4, h: 3.6e6 };
export const elapseMs = (aElapse: unknown): number | undefined => {
    const sText = String(aElapse ?? '')
        .trim()
        .replace(/μ/g, 'µ');
    if (!/^(?:\d*\.?\d+(?:ns|us|µs|ms|s|m|h))+$/.test(sText)) return undefined;
    return [...sText.matchAll(/(\d*\.?\d+)(ns|us|µs|ms|s|m|h)/g)].reduce((aSum, [, aNumber, aUnit]) => aSum + Number(aNumber) * ELAPSE_UNITS[aUnit], 0);
};

/** `4.1 ms`, `1.25 s`. An unfamiliar shape is passed through: a number we cannot read is still information. */
export const elapseText = (aElapse: unknown): string => {
    const sMs = elapseMs(aElapse);
    if (sMs === undefined) return String(aElapse ?? '').trim();
    return sMs >= 1000 ? `${(sMs / 1000).toFixed(2)} s` : `${sMs.toFixed(sMs < 1 ? 2 : 1)} ms`;
};

export const count = (aNumber: number) => aNumber.toLocaleString('en-US');
export const rowsText = (aCount: number, t: TFunction) => t('workspace.controls.table-rows.label', { count: aCount, countText: count(aCount) });
export const resultName = ({ pinned, number }: SqlResult, t: TFunction) => t(pinned ? 'workspace.sql.pinned-name.label' : 'workspace.sql.result-name.label', { number });

type Answer = { data?: any; request?: { response?: unknown } } | undefined;

export const readAnswer = (aAnswer: Answer): { data?: SqlResultData; error?: SqlDiagnostic } => {
    if (!aAnswer?.data?.success) {
        const sFailure = getChartRequestFailureDetails(aAnswer);
        if (!sFailure) return { error: { kind: 'request-failed' } };
        return { error: sFailure.fallbackUsed ? { kind: 'load-failed' } : sFailure.reason };
    }
    const sData = aAnswer.data.data;
    return sData?.columns ? { data: { columns: sData.columns, types: sData.types ?? [], rows: sData.rows ?? [] } } : {};
};

/** What the server answered, for the query history (#1610). `INSERT`, `CREATE` … answer one MESSAGE cell, which is not a result set. */
export const runOutcome = (aSql: string, aAnswer: Answer, aLimit: number) => {
    if (!aAnswer?.data?.success) return { status: 'failed' as const, error: getChartRequestFailureReason(aAnswer) ?? 'Request failed.' };
    const sData = aAnswer.data.data;
    const sIsMessage = sData?.columns?.length === 1 && sData.columns[0] === 'MESSAGE' && !/^\s*(select|with)\b/i.test(aSql);
    const sRows: number | undefined = sIsMessage ? undefined : sData?.rows?.length;
    const sResponse = aAnswer.request?.response;
    return {
        status: 'completed' as const,
        rows: sRows,
        partial: sRows !== undefined && sRows >= aLimit,
        bytes: typeof sResponse === 'string' ? new TextEncoder().encode(sResponse).length : undefined,
    };
};

/** One line of the statement, for the log. */
export const statementLine = (aSql: string) =>
    aSql
        .replace(/^\s*--.*$/gm, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 200);

// ---------- EXPLAIN ----------

export interface PlanStep {
    text: string;
    depth: number;
}

/** `EXPLAIN` answers a line for each step, set in by a space for each level. */
export const planSteps = (aRows: readonly (readonly unknown[])[]): PlanStep[] => {
    const sLines = aRows.map(([aCell]) => String(aCell ?? '')).filter((aLine) => aLine.trim());
    const sIndents = sLines.map((aLine) => aLine.length - aLine.trimStart().length);
    const sLeast = Math.min(...sIndents);
    return sLines.map((aLine, i) => ({ text: aLine.trim(), depth: sIndents[i] - sLeast }));
};

export interface EngineTime {
    name: string;
    count: number;
    ms: number;
}

/** The second table of `EXPLAIN FULL` (`NAME COUNT ACCUM(ms) AVG(ms)`): what took time, the longest first. */
export const engineTimes = (aRows: readonly (readonly unknown[])[]): EngineTime[] => {
    const sLines = aRows.map(([aCell]) => String(aCell ?? '').trim());
    const sHead = sLines.findIndex((aLine) => /^NAME\s+COUNT\s+ACCUM/i.test(aLine));
    if (sHead < 0) return [];
    return sLines
        .slice(sHead + 1)
        .map((aLine) => /^(\S.*?)\s+(\d+)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)$/.exec(aLine))
        .filter((aMatch): aMatch is RegExpExecArray => aMatch !== null)
        .map(([, name, aCount, aMs]) => ({ name, count: Number(aCount), ms: Number(aMs) }))
        .filter(({ ms }) => ms > 0)
        .sort((a, b) => b.ms - a.ms);
};

// ---------- a table name that is not there ----------

/** The tables a statement names, each split at its dots. Not the names it gives its own `WITH` queries, nor the engine's own tables. */
const pathsNamed = (aSql: string): string[][] => {
    const sSql = aSql.replace(LITERAL_OR_COMMENT, ' ');
    const sOwn = new Set([...sSql.matchAll(/\b(\w+)\s+as\s*\(/gi)].map(([, aName]) => aName.toUpperCase()));
    return [...sSql.matchAll(/\b(?:from|join|into|update|desc|describe)\s+((?:\w+\.){0,2}\w+)(?![\w$])/gi)]
        .map(([, aPath]) => aPath.split('.'))
        .filter((aPath) => !sOwn.has(aPath.at(-1)!.toUpperCase()) && !aPath.at(-1)!.startsWith('_') && !/^(set|select)$/i.test(aPath.at(-1)!));
};

/** Their own names, as written. */
export const tablesNamed = (aSql: string): string[] => [...new Set(pathsNamed(aSql).map((aPath) => aPath.at(-1)!))];

/** What a SELECT reads, to open it in another tool: its first table, the texts in it that may be tags, and the period when it is written in numbers. */
export const readSource = (aSql: string, aDatabase: string, aUser: string): OpenInToolSource | undefined => {
    const [sPath] = pathsNamed(aSql);
    if (!sPath) return undefined;
    const [table, user = aUser, database = aDatabase] = sPath.map((aPart) => aPart.toUpperCase()).reverse();
    const sLiterals = [...aSql.matchAll(LITERAL_OR_COMMENT)]
        .filter(([aText]) => aText.startsWith("'"))
        .map(([aText]) => aText.slice(1, -1).replace(/''/g, "'"));
    const sTimes = [...aSql.replace(LITERAL_OR_COMMENT, ' ').matchAll(/\bfrom_timestamp\s*\(\s*(\d+)\s*\)/gi)].map(([, aNs]) => Number(aNs) / 1e6);
    const [from, to] = [Math.min(...sTimes), Math.max(...sTimes)];
    return { database, user, table, tags: [...new Set(sLiterals)].slice(0, 50), ...(sTimes.length > 1 && from < to ? { from, to } : { noPeriod: true }) };
};

const distance = (aLeft: string, aRight: string): number => {
    let sRow = Array.from({ length: aRight.length + 1 }, (_, i) => i);
    for (let i = 1; i <= aLeft.length; i++) {
        const sNext = [i];
        for (let j = 1; j <= aRight.length; j++) sNext[j] = Math.min(sRow[j] + 1, sNext[j - 1] + 1, sRow[j - 1] + (aLeft[i - 1] === aRight[j - 1] ? 0 : 1));
        sRow = sNext;
    }
    return sRow[aRight.length];
};

/** The three names closest to one that is not there. */
export const similarNames = (aName: string, aNames: readonly string[]): string[] => {
    const sName = aName.toUpperCase();
    return [...new Set(aNames.map((aOther) => aOther.toUpperCase()))]
        .map((aOther) => ({ aOther, away: sName.length > 2 && (aOther.startsWith(sName) || sName.startsWith(aOther)) ? 1 : distance(sName, aOther) }))
        .filter(({ away }) => away <= Math.max(1, Math.min(3, Math.floor(sName.length / 3))))
        .sort((a, b) => a.away - b.away || a.aOther.localeCompare(b.aOther))
        .slice(0, 3)
        .map(({ aOther }) => aOther);
};

/** The document with a table's name put right, in the statement's own lines. */
export const renameTable = (aCode: string, aStatement: Pick<STATEMENT_TYPE, 'beginLine' | 'endLine'>, aFrom: string, aTo: string): string => {
    const sLines = aCode.split('\n');
    const sBegin = aStatement.beginLine - 1;
    const sText = sLines.slice(sBegin, aStatement.endLine).join('\n');
    // a literal is matched whole, so a name inside one stays
    const sFixed = sText.replace(new RegExp(`${LITERAL_OR_COMMENT.source}|\\b${aFrom}\\b`, 'gi'), (aMatch) =>
        aMatch.toUpperCase() === aFrom.toUpperCase() ? aTo : aMatch,
    );
    return [...sLines.slice(0, sBegin), sFixed, ...sLines.slice(aStatement.endLine)].join('\n');
};
