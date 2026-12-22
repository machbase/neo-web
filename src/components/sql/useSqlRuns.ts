import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { postSplitter } from '@/api/repository/api';
import { getTqlChart } from '@/api/repository/machiot';
import { recordQueryRun } from '@/api/repository/queryHistory';
import { isKnownDatabase } from '@/components/database/targetDatabase';
import type { EditorHandle } from '@/components/monaco/MonacoEditor';
import { isTimeType } from '@/components/screens/shared/cellTime';
import type { GBoardListType, useTabOwner } from '@/features/tabs/runtime';
import { useAbortController } from '@/hooks/useAbortController';
import { envDirectiveReasons, resolveOutputOptions, SQL_EDITOR_PAGE_SIZE, sqlBasicFormatter, type STATEMENT_TYPE } from '@/utils/sqlFormatter';
import { applyTargetDatabase } from '@/utils/sqlTargetDatabase';
import { nothingRunNotice, SqlSplitHelper, type LocationType, type NothingRunNotice, type SplitItemType } from '@/utils/TQL/SqlSplitHelper';
import type { SqlDiagnostic } from './sqlDiagnostic';
import { elapseMs, isRead, readAnswer, runOutcome, type SqlResult } from './sqlResult';

// Runs the editor's statements and keeps a result for each (#1610).

export const ROW_LIMITS = [SQL_EDITOR_PAGE_SIZE, 1000, 5000] as const;
export const LIVE_SECONDS = 5;
const DEFAULT_TIME_FORMAT = '2006-01-02 15:04:05.000';

export interface RunFailure {
    reason: SqlDiagnostic;
    /** The tab points at a database that is no longer there: nothing was sent. */
    noDatabase?: boolean;
}

/** `at` 0 until the first statement is sent: the script is being split, and the results on screen stay. */
export interface Running {
    at: number;
    statement: number;
    statements: number;
}

interface Args {
    owner: ReturnType<typeof useTabOwner>;
    board: GBoardListType;
    editorRef: MutableRefObject<EditorHandle | null>;
    cursorRef: MutableRefObject<LocationType | undefined>;
    targetDatabase: string | null;
    sessionDatabase?: string;
}

const topOf = (aLine: number): LocationType => ({
    position: { column: 1, lineNumber: aLine },
    selection: {
        startColumn: 1,
        endColumn: 1,
        startLineNumber: aLine,
        endLineNumber: aLine,
        positionColumn: 1,
        positionLineNumber: aLine,
        selectionStartColumn: 1,
        selectionStartLineNumber: aLine,
    },
});

export const useSqlRuns = ({ owner, board, editorRef, cursorRef, targetDatabase, sessionDatabase }: Args) => {
    const [sResults, setResults] = useState<readonly SqlResult[]>([]);
    const [sPicked, setPicked] = useState<string | null>(null);
    const [sRunning, setRunning] = useState<Running | null>(null);
    const [sFailure, setFailure] = useState<RunFailure | null>(null);
    // Why the splitter could not apply `-- env:` directives. Shown next to the result, never instead of it.
    const [sWarning, setWarning] = useState<string | null>(null);
    // The last run found no statement to run. Shown above whatever the previous run left on screen (#1606).
    const [sNotice, setNotice] = useState<NothingRunNotice | 'empty' | null>(null);
    const [sLimit, setLimit] = useState<number>(SQL_EDITOR_PAGE_SIZE);
    const [sTime, setTime] = useState({ timeFormat: DEFAULT_TIME_FORMAT, timeZone: 'LOCAL' });
    const [sLive, setLive] = useState<string | null>(null);
    const [sReading, setReading] = useState<string | null>(null);
    const { createSignal, abort } = useAbortController();
    const sSerial = useRef(0);
    const sPins = useRef(0);
    const sLoading = useRef(new Set<SqlResult>());

    const runs = useMemo(() => sResults.filter(({ pinned }) => !pinned), [sResults]);
    const current = sResults.find(({ key }) => key === sPicked) ?? runs.at(-1) ?? sResults.at(-1);

    /** Everything the previous run left, except what the user pinned. */
    const clear = useCallback(() => {
        setResults((aResults) => aResults.filter(({ pinned }) => pinned));
        setPicked(null);
        setFailure(null);
        setWarning(null);
        setNotice(null);
        setLive(null);
    }, []);

    const record = (
        aStatement: STATEMENT_TYPE,
        aAt: number,
        aMs: number,
        aTime: typeof sTime,
        aOutcome: ReturnType<typeof runOutcome> | { status: 'cancelled' },
    ) => {
        const sBoard = owner.read() ?? board;
        const sOutput = resolveOutputOptions(aStatement.env, aTime.timeFormat, aTime.timeZone);
        // Not awaited: the history never holds up or fails the run.
        void recordQueryRun({
            sql: aStatement.text,
            stmtType: aStatement.stmtType,
            at: aAt,
            elapsedMs: aMs,
            file: sBoard.path ? `${sBoard.path}/${sBoard.name}`.replace(/\/+/g, '/').replace(/^\//, '') : '',
            database: aStatement.env?.bridge ? 'Bridge' : aStatement.env?.use || sessionDatabase || '',
            zone: sOutput.tz,
            timeFormat: sOutput.timeformat,
            ...aOutcome,
        });
    };

    /** Sends one statement; one history row for it. Rejects only when it was stopped or could not be sent. */
    const send = async (aStatement: STATEMENT_TYPE, aTake: number, aTime: typeof sTime, aSignal: AbortSignal, aIsRecorded: boolean) => {
        const at = Date.now();
        const sClock = performance.now();
        try {
            const sAnswer = await getTqlChart(
                sqlBasicFormatter(aStatement.text, 1, aTime.timeFormat, aTime.timeZone, aTake, aStatement.env),
                undefined,
                aSignal,
            );
            const elapse = String(sAnswer?.data?.elapse ?? '');
            if (aIsRecorded) record(aStatement, at, elapseMs(elapse) ?? performance.now() - sClock, aTime, runOutcome(aStatement.text, sAnswer, aTake));
            const { data, error } = readAnswer(sAnswer);
            return { at, elapse, data, error, status: error === undefined ? ('done' as const) : ('failed' as const), ended: (data?.rows.length ?? 0) < aTake };
        } catch (e) {
            if (aSignal.aborted && aIsRecorded) record(aStatement, at, performance.now() - sClock, aTime, { status: 'cancelled' });
            throw e;
        }
    };

    const run = async (aIsAll = false, aLocation?: LocationType) => {
        const editor = editorRef.current;
        const text = editor?.getValue() ?? owner.read()?.code ?? board.code;
        const position = editor?.getPosition(),
            selection = editor?.getSelection();
        const location = position && selection ? { position, selection } : (aLocation ?? cursorRef.current);
        cursorRef.current = location;
        // Another session may have dropped the tab's database. Answered here, word for word as the server does for
        // `use()` on a name it does not have (measured on v8.7), rather than sending a query it will refuse.
        if (targetDatabase && !isKnownDatabase(targetDatabase)) {
            clear();
            setFailure({ reason: { kind: 'missing-database', name: targetDatabase }, noDatabase: true });
            return;
        }

        // The previous results stay until there is a statement to replace them with (#1606).
        const signal = createSignal();
        setRunning({ at: 0, statement: 0, statements: 0 });
        setLive(null);
        try {
            const sSplit = await postSplitter(text, signal);
            if (signal.aborted) return setNotice(null);
            // A split that did not reach the server (offline) ran nothing — say so instead of an empty result (F-102).
            if (!sSplit?.success || !sSplit.data.statements) {
                clear();
                setFailure({ reason: sSplit?.reason && !sSplit.fallbackUsed ? sSplit.reason : { kind: 'request-failed' } });
                return;
            }
            const sItems = sSplit.data.statements as SplitItemType[];
            const sIsValid = location && location.selection.startLineNumber > 0 && location.selection.endLineNumber <= text.split('\n').length;
            const sCursor = sIsValid ? location : topOf(sItems.find((aItem) => !aItem.isComment)?.beginLine ?? 1);
            // The tab's database joins `env` here, once: the grid, the next rows and the download all read this statement.
            const sStatements = applyTargetDatabase<SplitItemType>(SqlSplitHelper(sCursor, sItems, aIsAll), targetDatabase) as STATEMENT_TYPE[];
            if (!sStatements.length) {
                setNotice(aIsAll ? 'empty' : nothingRunNotice(sCursor, sItems));
                return;
            }

            clear();
            setWarning(envDirectiveReasons(sStatements));
            for (const [i, statement] of sStatements.entries()) {
                setRunning({ at: Date.now(), statement: i + 1, statements: sStatements.length });
                const sBase = { key: `run-${++sSerial.current}`, number: i + 1, statement, pinned: false, limit: sLimit, pages: 1, ...sTime };
                let sResult: SqlResult;
                try {
                    sResult = { ...sBase, ...(await send(statement, sLimit, sTime, signal, true)) };
                } catch (e: any) {
                    sResult = signal.aborted
                        ? { ...sBase, status: 'cancelled', at: Date.now(), elapse: '', ended: true }
                        : { ...sBase, status: 'failed', at: Date.now(), elapse: '', ended: true, error: e?.message || { kind: 'request-failed' } };
                }
                setResults((aResults) => [...aResults, sResult]);
                if (sResult.status !== 'done') return;
            }
        } finally {
            // a run started since has its own signal
            if (!signal.aborted) setRunning(null);
        }
    };

    const stop = () => {
        abort();
        setRunning(null);
        setLive(null);
        setReading(null);
    };

    const replace = (aIs: (aResult: SqlResult) => boolean, aAfter: Partial<SqlResult>) =>
        setResults((aResults) => aResults.map((aResult) => (aIs(aResult) ? { ...aResult, ...aAfter } : aResult)));

    /** The same statement again, in place of its result. */
    const read = async (aResult: SqlResult, aHow: Partial<Pick<SqlResult, 'limit' | 'pages' | 'timeFormat' | 'timeZone'>> = {}, aIsRecorded = false) => {
        if (!isRead(aResult.statement)) return;
        const sNext = { limit: aResult.limit, pages: aResult.pages, timeFormat: aResult.timeFormat, timeZone: aResult.timeZone, ...aHow };
        const signal = createSignal(aResult.key);
        const isSame = ({ key }: SqlResult) => key === aResult.key;
        setReading(aResult.key);
        try {
            const sAnswer = await send(aResult.statement, sNext.limit * sNext.pages, sNext, signal, aIsRecorded);
            replace(isSame, { ...sNext, ...sAnswer });
        } catch (e: any) {
            if (!signal.aborted) replace(isSame, { status: 'failed', error: e?.message || { kind: 'request-failed' } });
        } finally {
            if (!signal.aborted) setReading(null);
        }
    };

    /** The next rows, when the grid reaches its end. */
    const more = async (aResult: SqlResult) => {
        if (aResult.ended || !aResult.data || sLoading.current.has(aResult)) return;
        const { statement, limit, pages, data } = aResult;
        sLoading.current.add(aResult);
        try {
            const sAnswer = readAnswer(
                await getTqlChart(
                    sqlBasicFormatter(statement.text, pages + 1, aResult.timeFormat, aResult.timeZone, limit, statement.env),
                    undefined,
                    createSignal(`${aResult.key}-more`),
                ),
            );
            const sRows = sAnswer.data?.rows;
            // Rows for a result that was read again or replaced since are dropped with it.
            if (sRows)
                replace((aOther) => aOther === aResult, { data: { ...data, rows: [...data.rows, ...sRows] }, pages: pages + 1, ended: sRows.length < limit });
        } catch {
            // the rows already here stay, and reaching the end asks again
        } finally {
            sLoading.current.delete(aResult);
        }
    };

    const changeTime = (aTime: typeof sTime) => {
        setTime(aTime);
        for (const aResult of runs) {
            const sIsChanged = aResult.timeFormat !== aTime.timeFormat || aResult.timeZone !== aTime.timeZone;
            if (sIsChanged && aResult.data?.types.some(isTimeType)) void read(aResult, aTime);
        }
    };

    const pin = (aResult: SqlResult) => {
        const sNumber = ++sPins.current;
        setResults((aResults) => [
            ...aResults.filter(({ pinned }) => pinned),
            { ...aResult, key: `pin-${sNumber}`, number: sNumber, pinned: true },
            ...aResults.filter(({ pinned }) => !pinned),
        ]);
    };
    const unpin = (aResult: SqlResult) => {
        setResults((aResults) => aResults.filter((aOther) => aOther !== aResult));
        setPicked(null);
    };

    // One read at a time: the next is set when the last has come back (`at` changes).
    const sLiveResult = sResults.find(({ key }) => key === sLive);
    const sReadRef = useRef(read);
    sReadRef.current = read;
    useEffect(() => {
        if (!sLive) return;
        if (sLiveResult?.status !== 'done') return setLive(null);
        const sTimer = setTimeout(() => void sReadRef.current(sLiveResult), LIVE_SECONDS * 1000);
        return () => clearTimeout(sTimer);
        // the rows grow while scrolling: only a new read sets the next one
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sLive, sLiveResult?.at, sLiveResult?.status]);

    return {
        results: sResults,
        runs,
        current,
        running: sRunning,
        failure: sFailure,
        warning: sWarning,
        notice: sNotice,
        limit: sLimit,
        time: sTime,
        /** The result read every few seconds. */
        live: sLive,
        /** The result being read again. */
        reading: sReading,
        run,
        stop,
        read,
        more,
        pin,
        unpin,
        setLimit,
        changeTime,
        setLive,
        pick: (aKey: string) => {
            setPicked(aKey);
            if (sLive !== aKey) setLive(null);
        },
        /** The database picked for the tab changed: an answer about the old one is no longer true. */
        forgetDatabase: () => setFailure((aFailure) => (aFailure?.noDatabase ? null : aFailure)),
    };
};

export type SqlRuns = ReturnType<typeof useSqlRuns>;
