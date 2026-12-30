import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { postSplitter } from '@/api/repository/api';
import { ensureCurrentDatabase } from '@/api/repository/currentDatabase';
import { getTqlChart, type ResponseTimes } from '@/api/repository/machiot';
import { PHASES, recordQueryRun, type RunPhases } from '@/api/repository/queryHistory';
import type { ChartRun } from '@/components/chart';
import { formatElapse, isMessageOnly, runOutcome } from '@/components/sql/runOutcome';
import type { SqlDiagnostic } from '@/components/sql/sqlDiagnostic';
import { getCurrentDatabaseName } from '@/utils/currentDatabaseState';
import { getChartRequestFailureDetails } from '@/utils/fileRequestResult';
import { envDirectiveReasons, resolveOutputOptions, SQL_EDITOR_PAGE_SIZE, sqlBasicFormatter, type STATEMENT_TYPE } from '@/utils/sqlFormatter';
import { nothingRunNotice, SqlSplitHelper, type LocationType, type NothingRunNotice, type SplitItemType } from '@/utils/TQL/SqlSplitHelper';
import { withTime, type TimeSetting } from './tqlTime';
import { tqlOutput, type TableData, type TqlOutput } from './tqlOutput';

/** A statement's times to the last digit there is, on the server's clock. */
export const TIME_FORMAT = '2006-01-02 15:04:05.999999999';
export const TIME_ZONE = 'LOCAL';
export const SQL_TIME: TimeSetting = { format: TIME_FORMAT, zone: TIME_ZONE };
/** A script says itself how it writes times, until it is told. */
export const TQL_TIME: TimeSetting = { format: '', zone: '' };
/** A script answers with all it made: past this the page would be out of memory before it is drawn. */
export const MAX_OUTPUT_BYTES = 50 * 1024 * 1024;

/** What one statement of a run answered. */
export interface SqlPart {
    statement: STATEMENT_TYPE;
    failure?: SqlDiagnostic;
    table: TableData;
    /** INSERT, CREATE …: the words it answered are all there is. */
    isMessage: boolean;
    elapsed: string;
    /** How its times are written: the rows after these are, too. */
    time: TimeSetting;
    /** No more rows to read. */
    isEnd: boolean;
    /** The rows after these could not be read: they are asked for again with a button. */
    isMoreFailed?: boolean;
    pages: number;
    chart?: ChartRun;
}

/** A document's last run: it is there while the document is not, until the next one. */
export interface DocRun {
    /** While it runs: when it was started, in milliseconds. */
    since?: number;
    /** The statement that runs now, of how many. */
    step?: { at: number; of: number };
    /** It found nothing to run: what the run before it left stays. */
    notice?: NothingRunNotice;
    isStopped?: true;
    /** It was stopped by the page: the answer is larger than it can hold. */
    isTooLarge?: true;
    /** The script could not be cut into statements. */
    failure?: SqlDiagnostic;
    /** `-- env:` lines that were not followed. */
    ignored?: string | null;
    parts: readonly SqlPart[];
    picked: number;
    output?: TqlOutput;
    /** What it was run with. */
    time?: TimeSetting;
    /** Its output takes no word on times: what was set is not in it. */
    isTimeUnused?: boolean;
    elapsed?: string;
}

const BLANK: DocRun = { parts: [], picked: 0 };
const NO_TABLE: TableData = { columns: [], types: [], rows: [] };

const reasonOf = (aAnswer: unknown): SqlDiagnostic => {
    const sFailure = getChartRequestFailureDetails(aAnswer);
    return sFailure && !sFailure.fallbackUsed ? sFailure.reason : { kind: 'request-failed' };
};

/** Runs what is in the documents of My workspace (#1610), each on its own: another may be looked at meanwhile. */
export const useDocRuns = () => {
    const [sRuns, setRuns] = useState<Readonly<Record<string, DocRun>>>({});
    const sNow = useRef(sRuns);
    sNow.current = sRuns;
    const [sTimes, setTimes] = useState<Readonly<Record<string, TimeSetting>>>({});
    const sTimesNow = useRef(sTimes);
    sTimesNow.current = sTimes;
    const sLive = useRef(new Map<string, AbortController>());
    const sReading = useRef(new Set<string>());
    useEffect(() => {
        const sAll = sLive.current;
        return () => {
            for (const aControl of sAll.values()) aControl.abort();
            sAll.clear();
        };
    }, []);

    const change = useCallback((aId: string, aHow: (aRun: DocRun) => DocRun) => setRuns((aRuns) => ({ ...aRuns, [aId]: aHow(aRuns[aId] ?? BLANK) })), []);

    /** Does the work as the document's only run. What it has to say after it was stopped is not heard. */
    const start = useCallback(
        async (aId: string, aWork: (aSignal: AbortSignal, aSay: (aHow: (aRun: DocRun) => DocRun) => void, aControl: AbortController) => Promise<void>) => {
            if (sLive.current.has(aId)) return;
            const sControl = new AbortController();
            sLive.current.set(aId, sControl);
            const say = (aHow: (aRun: DocRun) => DocRun) => {
                if (sLive.current.get(aId) === sControl) change(aId, aHow);
            };
            say((aRun) => ({ ...aRun, since: Date.now(), step: undefined, notice: undefined }));
            try {
                await aWork(sControl.signal, say, sControl);
            } catch {
                // cancelled with its session
                say((aRun) => ({ ...aRun, isStopped: true }));
            }
            say((aRun) => ({ ...aRun, since: undefined, step: undefined }));
            if (sLive.current.get(aId) === sControl) sLive.current.delete(aId);
        },
        [change],
    );

    const stop = useCallback(
        (aId: string) => {
            const sControl = sLive.current.get(aId);
            if (!sControl) return;
            sLive.current.delete(aId);
            sControl.abort();
            // before there was a statement to run, what the last run left is still there
            change(aId, (aRun) => ({ ...aRun, since: undefined, step: undefined, ...(aRun.step || !aRun.parts.length ? { isStopped: true } : {}) }));
        },
        [change],
    );

    /** The statement at `aAt`, or those in its selection; the first one when it is not known, and `aIsAll` every one. The first that fails is the last. */
    const runSql = useCallback(
        (aId: string, aText: string, aAt: LocationType | undefined, aIsAll: boolean) =>
            start(aId, async (aSignal, aSay) => {
                const time = sTimesNow.current[aId] ?? SQL_TIME;
                const sPressed = { at: Date.now(), start: performance.now() };
                const sCut: any = await postSplitter(aText, aSignal);
                if (aSignal.aborted) return;
                if (!sCut?.success)
                    return aSay(() => ({ ...BLANK, failure: sCut?.reason && !sCut.fallbackUsed ? sCut.reason : { kind: 'request-failed' } }));
                const sSplit = performance.now();
                const sAll: SplitItemType[] = sCut.data.statements;
                const sLine = sAll.find(({ isComment }) => !isComment)?.beginLine ?? 1;
                const sAt = aAt ?? ({ selection: { startLineNumber: sLine, endLineNumber: sLine, startColumn: 1, endColumn: 1 } } as LocationType);
                const sStatements = SqlSplitHelper(sAt, sAll, aIsAll) as STATEMENT_TYPE[];
                if (!sStatements.length) return aSay((aRun) => ({ ...aRun, notice: nothingRunNotice(sAt, sAll) }));

                aSay((aRun) => ({ ...BLANK, since: aRun.since, time, step: { at: 1, of: sStatements.length }, ignored: envDirectiveReasons(sStatements) }));
                await ensureCurrentDatabase().catch(() => undefined);
                for (const [i, statement] of sStatements.entries()) {
                    aSay((aRun) => ({ ...aRun, step: { at: i + 1, of: sStatements.length } }));
                    const sSent = performance.now();
                    const sTimes: ResponseTimes = {};
                    const sOutput = resolveOutputOptions(statement.env, time.format, time.zone);
                    // Not awaited: the history never holds up or fails the run.
                    const record = (aOutcome: ReturnType<typeof runOutcome> | { status: 'cancelled' }, aPhases: RunPhases) => {
                        const phases: RunPhases = { parse: i ? undefined : sSplit - sPressed.start, ...aPhases };
                        void recordQueryRun({
                            sql: statement.text,
                            stmtType: statement.stmtType,
                            at: i ? Date.now() - Math.round(performance.now() - sSent) : sPressed.at,
                            elapsedMs: PHASES.reduce((aSum, aPhase) => aSum + (phases[aPhase] ?? 0), 0),
                            phases,
                            file: '',
                            database: statement.env?.bridge ? 'Bridge' : statement.env?.use || getCurrentDatabaseName() || '',
                            zone: sOutput.tz,
                            timeFormat: sOutput.timeformat,
                            ...aOutcome,
                        });
                    };
                    let sAnswer: any;
                    try {
                        sAnswer = await getTqlChart(sqlBasicFormatter(statement.text, 1, time.format, time.zone, SQL_EDITOR_PAGE_SIZE, statement.env), undefined, aSignal, undefined, sTimes);
                    } catch (aError) {
                        if (aSignal.aborted) record({ status: 'cancelled' }, { execute: (sTimes.begun ?? performance.now()) - sSent });
                        throw aError;
                    }
                    const sDone = sTimes.done ?? performance.now();
                    const sBegun = Math.min(sTimes.begun ?? sDone, sDone);
                    const sBody = sAnswer?.data;
                    if (!sBody?.success) {
                        record(runOutcome(statement.text, sAnswer), { execute: sDone - sSent });
                        const sPart: SqlPart = { statement, failure: reasonOf(sAnswer), table: NO_TABLE, isMessage: false, elapsed: '', time, isEnd: true, pages: 1 };
                        return aSay((aRun) => ({ ...aRun, parts: [...aRun.parts, sPart], picked: i }));
                    }
                    record(runOutcome(statement.text, sAnswer), { execute: sBegun - sSent, receive: sDone - sBegun });
                    const sData = sBody.data ?? {};
                    const table: TableData = { columns: sData.columns ?? [], types: sData.types ?? [], rows: sData.rows ?? [] };
                    const sPart: SqlPart = {
                        statement,
                        table,
                        isMessage: isMessageOnly(statement.text, sData),
                        elapsed: formatElapse(sBody.elapse),
                        time,
                        isEnd: table.rows.length < SQL_EDITOR_PAGE_SIZE,
                        pages: 1,
                        chart: { statement, timeZone: time.zone, ...table },
                    };
                    aSay((aRun) => ({ ...aRun, parts: [...aRun.parts, sPart], picked: i }));
                }
            }),
        [start],
    );

    const runTql = useCallback(
        (aId: string, aText: string) =>
            start(aId, async (aSignal, aSay, aControl) => {
                const time = sTimesNow.current[aId] ?? TQL_TIME;
                const sIsSet = !!time.format || !!time.zone;
                const sTold = sIsSet ? withTime(aText, time) : undefined;
                aSay((aRun) => ({ ...BLANK, since: aRun.since, time, isTimeUnused: sIsSet && sTold === undefined, step: { at: 1, of: 1 } }));
                const sSent = performance.now();
                let sIsTooLarge = false;
                const onProgress = (aBytes: number) => {
                    if (aBytes <= MAX_OUTPUT_BYTES || aSignal.aborted) return;
                    sIsTooLarge = true;
                    aControl.abort();
                };
                try {
                    const sAnswer = await getTqlChart(sTold ?? aText, undefined, aSignal, undefined, { onProgress });
                    const elapsed = `${(performance.now() - sSent).toFixed(1)} ms`;
                    aSay((aRun) => ({ ...aRun, output: tqlOutput(aText, sAnswer), elapsed }));
                } catch (aError) {
                    if (!sIsTooLarge) throw aError;
                    aSay((aRun) => ({ ...aRun, isTooLarge: true }));
                }
            }),
        [start],
    );

    const pick = useCallback((aId: string, aPart: number) => change(aId, (aRun) => ({ ...aRun, picked: aPart })), [change]);
    /** From the next run on. */
    const setTime = useCallback((aId: string, aTime: TimeSetting) => setTimes((aTimes) => ({ ...aTimes, [aId]: aTime })), []);
    const headCsv = useCallback(
        (aId: string, aIsHeaded: boolean) => change(aId, (aRun) => (aRun.output?.kind === 'csv' ? { ...aRun, output: { ...aRun.output, isHeaded: aIsHeaded } } : aRun)),
        [change],
    );

    /** Reads the rows after those that are here, once the last of them is in sight. */
    const readMore = useCallback(
        async (aId: string) => {
            const sRun = sNow.current[aId];
            const sPart = sRun?.parts[sRun.picked];
            if (!sPart || sPart.isEnd || sReading.current.has(aId)) return;
            sReading.current.add(aId);
            const { statement, table, time } = sPart;
            /** Another run may have taken its place by now. */
            const put = (aNew: Partial<SqlPart>) => change(aId, (aRun) => ({ ...aRun, parts: aRun.parts.map((aPart) => (aPart.table === table ? { ...aPart, ...aNew } : aPart)) }));
            if (sPart.isMoreFailed) put({ isMoreFailed: false });
            const sAnswer: any = await getTqlChart(sqlBasicFormatter(statement.text, sPart.pages + 1, time.format, time.zone, SQL_EDITOR_PAGE_SIZE, statement.env)).catch(() => undefined);
            sReading.current.delete(aId);
            const sRows = sAnswer?.data?.success ? sAnswer.data.data?.rows : undefined;
            if (!sRows) return put({ isMoreFailed: true });
            put({ table: { ...table, rows: [...table.rows, ...sRows] }, pages: sPart.pages + 1, isEnd: sRows.length < SQL_EDITOR_PAGE_SIZE });
        },
        [change],
    );

    return useMemo(() => ({ runs: sRuns, times: sTimes, runSql, runTql, stop, pick, setTime, headCsv, readMore }), [sRuns, sTimes, runSql, runTql, stop, pick, setTime, headCsv, readMore]);
};
