import { useTranslation } from 'react-i18next';
import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { ErrorBoundary, SplitPane, Pane, Page, Tabs } from '@/design-system/components';
import RESULT from './result';
import { sqlDiagnosticText, type SqlDiagnostic } from './sqlDiagnostic';
import CHART, { type ChartRun } from '@/components/chart';
import { DocumentVersion } from '@/components/screens/library/DocumentTab';
import { useTabOwner, TabTargetDatabaseResolver, type TabTargetDatabaseValue, type GBoardListType } from '@/features/tabs/runtime';
import { getTqlChart, type ResponseTimes } from '@/api/repository/machiot';
import { PHASES, recordQueryRun, type RunPhases } from '@/api/repository/queryHistory';
import { envDirectiveReasons, resolveOutputOptions, SQL_EDITOR_PAGE_SIZE, sqlBasicFormatter, sqlCsvDownloadUrl, STATEMENT_TYPE } from '@/utils/sqlFormatter';
import { Button } from '@/design-system/components';
import './index.scss';
import { BarChart, AiOutlineFileDone, Save, LuFlipVertical, Play, SaveAs, Download, RowNumberOn, RowNumberOff } from '@/assets/icons/Icon';
import { FaStop } from 'react-icons/fa';
import { useAbortController } from '@/hooks/useAbortController';
import { isJsonString } from '@/utils/utils';
import { MonacoEditor, type EditorHandle } from '../monaco/MonacoEditor';
import { DOWNLOADER_EXTENSION, sqlOriginDataDownloader } from '@/utils/sqlOriginDataDownloader';
import { postSplitter } from '@/api/repository/api';
import { getChartRequestFailureDetails } from '@/utils/fileRequestResult';
import { Loader } from '../loader';
import { nothingRunNotice, type NothingRunNotice, SqlSplitHelper, SplitItemType, type LocationType } from '@/utils/TQL/SqlSplitHelper';
import { RiTimeZoneLine } from 'react-icons/ri';
import { TimeZoneModal } from '../modal/TimeZoneModal';
import { isKnownDatabase, TargetDatabaseChip } from '@/components/database/targetDatabase';
import { applyTargetDatabase } from '@/utils/sqlTargetDatabase';
import { touchRecentDatabase } from '@/utils/targetDatabaseStore';

/**
 * `4.100208ms` from the TQL sink, as `4.1 ms` for the result footer. An unfamiliar shape is passed
 * through untouched rather than dropped — a number we cannot parse is still information.
 */
const formatElapse = (aElapse: unknown): string => {
    const sText = String(aElapse ?? '').trim();
    const sMatch = /^([0-9]*\.?[0-9]+)\s*([a-zµ]+)$/i.exec(sText);
    if (!sMatch) return sText;
    return `${Number(sMatch[1]).toFixed(1)} ${sMatch[2]}`;
};

/** What the server answered, for the query history (#1610). `INSERT`, `CREATE` … answer one MESSAGE cell, which is not a result set. */
const runOutcome = (aSql: string, aResult: any) => {
    if (!aResult?.data?.success) return { status: 'failed' as const, error: getChartRequestFailureDetails(aResult)?.reason ?? 'Request failed.' };
    const sData = aResult.data.data;
    const sIsMessage = sData?.columns?.length === 1 && sData.columns[0] === 'MESSAGE' && !/^\s*(select|with)\b/i.test(aSql);
    const sRows: number | undefined = sIsMessage ? undefined : sData?.rows?.length;
    const sResponse = aResult.request?.response;
    return {
        status: 'completed' as const,
        rows: sRows,
        partial: sRows !== undefined && sRows >= SQL_EDITOR_PAGE_SIZE,
        bytes: typeof sResponse === 'string' ? new TextEncoder().encode(sResponse).length : undefined,
    };
};

/** The press of Run: when, and how long cutting the script into statements took. */
interface SplitTime {
    at: number;
    start: number;
    end: number;
}

/** Rows not drawn by then are not coming (their pane has no room for one). */
const PAINT_LIMIT = 3000;

interface SqlProps {
    pInfo: GBoardListType;
    externalSyncRevision?: number;
    pHandleSaveModalOpen: any;
    setIsSaveModal: (aValue: boolean) => void;
    pSetDragStat: any;
    pIsActiveTab: boolean;
}

const Sql = (props: SqlProps) => (
    <TabTargetDatabaseResolver>{database => <SqlEditor {...props} database={database} />}</TabTargetDatabaseResolver>
);

const SqlEditor = ({
    database,
    pInfo,
    externalSyncRevision = 0,
    pHandleSaveModalOpen,
    setIsSaveModal,
    pSetDragStat,
    pIsActiveTab,
}: SqlProps & { database: TabTargetDatabaseValue }) => {
    const { t } = useTranslation();
    const [isVertical, setIsVertical] = useState<boolean>(true);
    const owner = useTabOwner(pInfo.id);
    const editorRef = useRef<EditorHandle | null>(null);
    const [sizes, setSizes] = useState<string[] | number[]>(['50%', '50%']);
    const [sTimeRange, setTimeRange] = useState('2006-01-02 15:04:05');
    const [sTimeZone, setTimeZone] = useState('LOCAL');
    const [sIsTimeZoneModal, setIsTimeZoneModal] = useState<boolean>(false);
    const [sSelectedSubTab, setSelectedSubTab] = useState<'RESULT' | 'CHART'>('RESULT');
    // const [sLogList, setLogList] = useState<string[]>([]);
    const [sSqlResponseData, setSqlResponseData] = useState<any>();
    const [sResultLimit, setResultLimit] = useState<number>(1);
    const [sErrLog, setErrLog] = useState<SqlDiagnostic | null>(null);
    // The error is "the chip points at a database that no longer exists", which gets its own banner colour.
    const sDbNotFound = typeof sErrLog === 'object' && sErrLog?.kind === 'missing-database';
    // `-- env:` directives the splitter could not apply. Non-blocking: shown next to the result, never instead of it.
    const [sEnvReasons, setEnvReasons] = useState<string | null>(null);
    // The last run found no statement to run. Shown above whatever the previous run left on screen (#1606).
    const [sNotice, setNotice] = useState<NothingRunNotice | null>(null);
    // The toolbar's target database. Never written into the worksheet — only into `env.use` at TQL assembly time.
    const {
        targetDatabase: sTargetDb,
        setTargetDatabase: setTargetDb,
        databases: sDatabaseList,
        sessionDatabase: sSessionDb,
        reload: reloadDatabases,
    } = database;
    const [sElapse, setElapse] = useState<string>('');
    const [sTextField, setTextField] = useState<'' | 'processing' | 'cancelled'>('');
    const [sMoreResult, setMoreResult] = useState<boolean>(false);
    const [sShowRowNumber, setShowRowNumber] = useState<boolean>(true);
    // What the CHART tab draws from: the run whose rows the RESULT tab holds, in the database that run used.
    const [sChartRun, setChartRun] = useState<ChartRun | undefined>(undefined);
    const sSaveCommand = useRef<any>(null);
    const sNavi = useRef(null);
    const [sProcessing, setProcessing] = useState<boolean>(false);
    const { createSignal, abort } = useAbortController();
    const [sOldFetchTxt, setOldFetchTxt] = useState<STATEMENT_TYPE | undefined>(undefined);
    const [sEndRecord, setEndRecord] = useState<boolean>(false);
    // Changes each time the result is dropped, so rows still on their way for it are not put on the next one.
    const sResultGeneration = useRef<number>(0);
    const sSqlLocation = useRef<LocationType>();
    // The last statement's history row, which waits for its table to be on the screen. Told whether it got there.
    const sResultBody = useRef<HTMLDivElement>(null);
    const sIsActive = useRef(pIsActiveTab);
    sIsActive.current = pIsActiveTab;
    const sUnrecorded = useRef<((aShown: boolean) => void) | null>(null);
    const settleRecord = (aShown: boolean) => {
        const sRecord = sUnrecorded.current;
        sUnrecorded.current = null;
        sRecord?.(aShown);
    };
    useEffect(() => {
        // A replace can shorten the document without another mouse click.
        const editor = editorRef.current;
        const position = editor?.getPosition(), selection = editor?.getSelection();
        sSqlLocation.current = position && selection ? { position, selection } : undefined;
    }, [externalSyncRevision]);

    const handleMouseWheel = (e: any) => {
        const scrollable: any = sNavi.current;

        if (scrollable) {
            scrollable.scrollLeft += e.deltaY;
        }
    };
    enum SqlTabType {
        RESULT = 'RESULT',
        CHART = 'CHART',
    }
    const sSqlTabList: SqlTabType[] = [SqlTabType.RESULT, SqlTabType.CHART];

    const handleSplitVertical = () => {
        setIsVertical(true);
    };
    const handleSplitHorizontal = () => {
        setIsVertical(false);
    };

    const handleChangeText = (code: string | undefined) => {
        if (code !== undefined) owner.update(board => ({ ...board, code }));
    };

    const checkCtrl = async () => {
        sqlMultiLineParser();
    };

    /**
     * Picking a database says nothing anywhere else. The console is shared by every tab, so a line
     * about this worksheet's chip would surface while the user is running something in another one
     * — the chip's own label and the result footer say which database is in play, and both are
     * scoped to the tab they belong to.
     */
    const handleChangeTargetDb = (aDatabase: string | null) => {
        setTargetDb(aDatabase);
        if (aDatabase) touchRecentDatabase(aDatabase);
        if (sDbNotFound) setErrLog(null);
    };

    /** Drop everything the previous run left on the result side. */
    const clearResult = () => {
        sResultGeneration.current += 1;
        setSqlResponseData(undefined);
        setErrLog(null);
        setEnvReasons(null);
        setNotice(null);
        setChartRun(undefined);
    };

    const sqlMultiLineParser = async (_text?: string, aLocation?: LocationType) => {
        const editor = editorRef.current;
        const text = editor?.getValue() ?? owner.read()?.code ?? pInfo.code;
        const position = editor?.getPosition(), selection = editor?.getSelection();
        const location = position && selection ? { position, selection } : aLocation ?? sSqlLocation.current;
        sSqlLocation.current = location;
        // The chip may still point at a database another session dropped. Answer that here rather
        // than sending a query we know the server will refuse.
        if (sTargetDb && !isKnownDatabase(sTargetDb)) {
            clearResult();
            setErrLog({ kind: 'missing-database', name: sTargetDb });
            setTextField('');
            setProcessing(false);
            return;
        }

        // The previous result stays until there is a statement to replace it with: a run that turns out to have
        // nothing to run must leave it as it was (#1606).
        setProcessing(true);
        const signal = createSignal();
        const sAt = Date.now();
        const sStart = performance.now();

        try {
            const splitList: SplitItemType[] | undefined = await fetchSplitter(text, signal);
            const sSplit: SplitTime = { at: sAt, start: sStart, end: performance.now() };
            // The split failed (`fetchSplitter` has shown why) or was stopped.
            if (!splitList) {
                setProcessing(false);
                return;
            }
            const first = splitList.find(statement => !statement.isComment);
            const line = first?.beginLine ?? 1;
            const valid = location && location.selection.startLineNumber > 0 &&
                location.selection.endLineNumber <= text.split('\n').length;
            const cursor = valid ? location : {
                position: { column: 1, lineNumber: line },
                selection: { startColumn: 1, endColumn: 1, startLineNumber: line, endLineNumber: line,
                    positionColumn: 1, positionLineNumber: line, selectionStartColumn: 1, selectionStartLineNumber: line },
            };
            // The chip's value joins `env` here, once — the grid, "more rows", the CSV download and the
            // CHART tab all read the statement this produces, so they stay pinned to the database the run used.
            const sParsedQuery = applyTargetDatabase<SplitItemType>(SqlSplitHelper(cursor, splitList), sTargetDb);

            if (!sParsedQuery || sParsedQuery?.length === 0 || (sParsedQuery?.length === 1 && sParsedQuery[0]?.length === 0)) {
                setNotice(nothingRunNotice(cursor, splitList));
                setSelectedSubTab('RESULT');
                setProcessing(false);
                return;
            }
            clearResult();
            setProcessing(true);
            setTextField('processing');
            await fetchSql(sParsedQuery, signal, sSplit);
        } catch (e: any) {
            if (e?.code === 'ERR_CANCELED') {
                setTextField('cancelled');
                setProcessing(false);
                return;
            }
            // Query failed - let fetchSql's internal error handling apply
            setProcessing(false);
        }
    };

    /** The statements in the editor, or `undefined` when the split failed or was stopped. */
    const fetchSplitter = async (text: string, signal?: AbortSignal): Promise<SplitItemType[] | undefined> => {
        const splitRes: any = await postSplitter(text, signal);
        if (splitRes?.success) return splitRes.data.statements;
        // A split that did not reach the server (offline) ran nothing — say so instead of an empty result (F-102).
        if (!signal?.aborted) {
            clearResult();
            setTextField('');
            setErrLog(splitRes?.reason && !splitRes.fallbackUsed ? splitRes.reason : { kind: 'request-failed' });
        } else setNotice(null);
        return undefined;
    };

    const fetchSql = useCallback(
        async (aParsedQuery: STATEMENT_TYPE[], signal: AbortSignal, aSplit: SplitTime) => {
            setEndRecord(() => false);
            setEnvReasons(envDirectiveReasons(aParsedQuery));
            const sQueryReslutList: any = [];

            try {
                const sBoard = owner.read() ?? pInfo;
                const sFile = sBoard.path ? `${sBoard.path}/${sBoard.name}`.replace(/\/+/g, '/').replace(/^\//, '') : '';
                for (const [i, curQuery] of aParsedQuery.entries()) {
                    const sOutput = resolveOutputOptions(curQuery.env, sTimeRange, sTimeZone);
                    // the script is cut once: that time, and what was done since, are the first statement's
                    const sAt = i ? Date.now() : aSplit.at;
                    const sSent = i ? performance.now() : aSplit.end;
                    const sTimes: ResponseTimes = {};
                    // One history row for each statement sent. Not awaited: the history never holds up or fails the run.
                    const record = (aOutcome: ReturnType<typeof runOutcome> | { status: 'cancelled' }, aPhases: RunPhases) => {
                        const phases: RunPhases = { parse: i ? undefined : aSplit.end - aSplit.start, ...aPhases };
                        void recordQueryRun({
                            sql: curQuery.text,
                            stmtType: curQuery.stmtType,
                            at: sAt,
                            elapsedMs: PHASES.reduce((aSum, aPhase) => aSum + (phases[aPhase] ?? 0), 0),
                            phases,
                            file: sFile,
                            database: curQuery.env?.bridge ? 'Bridge' : curQuery.env?.use || sSessionDb || '',
                            zone: sOutput.tz,
                            timeFormat: sOutput.timeformat,
                            ...aOutcome,
                        });
                    };
                    let sQueryResult: any;
                    try {
                        sQueryResult = await getTqlChart(sqlBasicFormatter(curQuery.text, 1, sTimeRange, sTimeZone, SQL_EDITOR_PAGE_SIZE, curQuery.env), undefined, signal, undefined, sTimes);
                    } catch (e: any) {
                        const sStopped = performance.now();
                        if (signal.aborted)
                            record({ status: 'cancelled' }, { execute: (sTimes.begun ?? sStopped) - sSent, receive: sTimes.begun && sStopped - sTimes.begun });
                        throw e;
                    }
                    const sRead = performance.now();
                    const sDone = sTimes.done ?? sRead;
                    sQueryReslutList.push(sQueryResult);
                    if (!sQueryResult?.data?.success) {
                        // it stopped while it ran, whatever its refusal took to arrive
                        record(runOutcome(curQuery.text, sQueryResult), { execute: sDone - sSent });
                        throw new Error('Query failed');
                    }
                    const sBegun = Math.min(sTimes.begun ?? sDone, sDone);
                    const complete = (aRender?: number) =>
                        record(runOutcome(curQuery.text, sQueryResult), { execute: sBegun - sSent, receive: sDone - sBegun, render: aRender });
                    // only the last statement's rows are put on the screen: another's end with the reading
                    if (i < aParsedQuery.length - 1) complete(sRead - sDone);
                    else {
                        settleRecord(false);
                        sUnrecorded.current = (aShown) => complete(aShown ? performance.now() - sDone : undefined);
                    }
                }
            } catch (e: any) {
                if (e?.code === 'ERR_CANCELED') throw e;
                // An HTTP 4xx keeps its body as text (only 2xx is parsed), so `.data.reason` alone missed it (F-12).
                const sFailure = getChartRequestFailureDetails(sQueryReslutList?.at(-1));
                setErrLog(sFailure ? (sFailure.fallbackUsed ? { kind: 'load-failed' } : sFailure.reason) : null);
                setTextField('');
                setProcessing(false);
                return false;
            }

            const sLowerQuery = aParsedQuery[sQueryReslutList.length - 1];
            const sResult = sQueryReslutList.at(-1)?.data?.data;
            setChartRun(sResult?.columns ? { statement: sLowerQuery, timeZone: sTimeZone, columns: sResult.columns, types: sResult.types ?? [], rows: sResult.rows ?? [] } : undefined);

            setResultLimit(2);
            setElapse(String(sQueryReslutList.at(-1)?.data?.elapse ?? ''));
            setSqlResponseData(sQueryReslutList.at(-1).data.data);
            // nothing to draw
            if (!sResult) settleRecord(false);

            if (sQueryReslutList.at(-1).data.success === true) {
                setErrLog(null);
                setTextField('');
                setEndRecord(sQueryReslutList.at(-1).data.data.rows.length < SQL_EDITOR_PAGE_SIZE);
                setSelectedSubTab('RESULT');
                setOldFetchTxt(sLowerQuery);
                setProcessing(false);
                return true;
            } else {
                setTextField('');
                setProcessing(false);
                return false;
            }
        },
        [sTimeRange, sTimeZone, sSessionDb, owner, pInfo]
    );

    // The rows of the last run: their history row is written once they are painted, and without that time when the tab is
    // closed, another run takes their place or they are out of sight before.
    useEffect(() => {
        if (!sUnrecorded.current) return;
        if (document.hidden) return settleRecord(false);
        const giveUp = () => settleRecord(false);
        const sSince = performance.now();
        let sPainted: ReturnType<typeof setTimeout> | undefined;
        // a long table measures its room first and draws its rows frames later
        const look = () => {
            if (!sIsActive.current || !sResultBody.current || performance.now() - sSince > PAINT_LIMIT) return giveUp();
            if (sSqlResponseData?.rows?.length && !sResultBody.current.querySelector('[data-testid^="cell-"]')) sFrame = requestAnimationFrame(look);
            else sPainted = setTimeout(() => settleRecord(true));
        };
        let sFrame = requestAnimationFrame(look);
        document.addEventListener('visibilitychange', giveUp);
        return () => {
            cancelAnimationFrame(sFrame);
            clearTimeout(sPainted);
            document.removeEventListener('visibilitychange', giveUp);
            giveUp();
        };
    }, [sSqlResponseData]);

    const getSubTabIcon = (aTarget: string) => {
        switch (aTarget) {
            case SqlTabType.RESULT:
                return <AiOutlineFileDone />;
            case SqlTabType.CHART:
                return <BarChart />;
        }
    };

    const onMoreResult = () => {
        setMoreResult(true);
    };

    const fetchMoreResult = async () => {
        const paredQuery = sOldFetchTxt;
        if (!paredQuery?.text) return;
        if (sEndRecord) return;
        const sGeneration = sResultGeneration.current;
        const sSqlResult = await getTqlChart(sqlBasicFormatter(paredQuery?.text, sResultLimit, sTimeRange, sTimeZone, SQL_EDITOR_PAGE_SIZE, paredQuery?.env));
        if (sGeneration !== sResultGeneration.current) return;
        const sParsedSqlResult = JSON.parse(isJsonString(sSqlResult.request.response) ? sSqlResult.request.response : '{}');
        if (sSqlResult.data.data && sParsedSqlResult) {
            setResultLimit(sResultLimit + 1);
            setSqlResponseData(
                JSON.parse(
                    JSON.stringify({
                        columns: sSqlResponseData.columns,
                        rows: [...sSqlResponseData.rows, ...sParsedSqlResult.data.rows],
                        types: sSqlResponseData.types,
                    })
                )
            );
            setEndRecord(sParsedSqlResult.data.rows.length < SQL_EDITOR_PAGE_SIZE);
        }
    };

    const handleDownloadCSV = () => {
        if (sOldFetchTxt && sOldFetchTxt?.text !== '' && sSqlResponseData && !(sSqlResponseData?.rows?.length === 1 && sSqlResponseData?.columns?.length === 1)) {
            const sql = sqlCsvDownloadUrl({
                aUrl: window.location.origin + '/web/api/tql-exec',
                aSql: sOldFetchTxt.text,
                aTimeFormat: sTimeRange,
                aTimeZone: sTimeZone,
                aToken: localStorage.getItem('accessToken'),
                env: sOldFetchTxt?.env,
            });
            sqlOriginDataDownloader(sql, DOWNLOADER_EXTENSION.CSV);
        }
    };
    const handleTimeZone = (time: { timeFormat: string; timeZone: string }) => {
        setTimeRange(time.timeFormat);
        setTimeZone(time.timeZone);
        setIsTimeZoneModal(false);
    };

    // A tab opened from a New-tab example runs once on arrival, so its result is already showing.
    useEffect(() => {
        if (!pInfo.autoRun) return;
        owner.update(board => ({ ...board, autoRun: false }));
        sqlMultiLineParser();
    }, []);

    useEffect(() => {
        if (sMoreResult) {
            fetchMoreResult();
            setMoreResult(false);
        }
    }, [sMoreResult]);

    /**
     * `10 rows · elapsed 4.1 ms`.
     *
     * No database here. The footer used to name one, and it could not be right: a statement that
     * names `db.user.table` reads that database whatever `use()` says (measured both ways on
     * v8.7), and a join can span several — so "the database this result came from" has no single
     * answer to print. Reporting the `use()` scope instead would be true but reads as the same
     * claim, which is worse than saying nothing.
     */
    const sResultMeta = useMemo(() => {
        if (!sSqlResponseData) return '';
        const sParts = [t('sql-ui.rows.label', { count: sSqlResponseData?.rows?.length ?? 0 })];
        const sElapsed = formatElapse(sElapse);
        if (sElapsed) sParts.push(t('sql-ui.elapsed.label', { value: sElapsed }));
        return sParts.join(' · ');
    }, [sSqlResponseData, sElapse, t]);

    return (
        <>
            <Page pRef={sSaveCommand}>
                <SplitPane
                    sashRender={() => <></>}
                    className="split-pane--below-header"
                    split={isVertical ? 'vertical' : 'horizontal'}
                    onDragEnd={() => pSetDragStat(false)}
                    onDragStart={() => pSetDragStat(true)}
                    sizes={sizes}
                    onChange={setSizes}
                >
                    <Pane minSize={50} boundaryResetKeys={[externalSyncRevision]}>
                        <Page.Header>
                            <Button
                                size="icon"
                                variant="ghost"
                                isToolTip
                                toolTipContent={t(sProcessing ? 'sql-ui.stop.label' : 'sql-ui.run.label')}
                                icon={sProcessing ? <FaStop size={14} /> : <Play size={16} />}
                                onClick={() => (sProcessing ? abort() : checkCtrl())}
                                data-testid="sql-run"
                            />
                            <div className="editor-header-actions">
                                <Button.Group>
                                    {/* Only where there is a choice to make — an empty catalogue is every pre-v8.7 server. */}
                                    {sDatabaseList.length > 1 ? (
                                        <TargetDatabaseChip
                                            sessionDatabase={sSessionDb}
                                            databases={sDatabaseList}
                                            value={sTargetDb}
                                            onChange={handleChangeTargetDb}
                                            onOpen={reloadDatabases}
                                        />
                                    ) : null}
                                    <Button
                                        size="icon"
                                        variant="ghost"
                                        isToolTip
                                        toolTipContent={t('sql-ui.time-zone.label')}
                                        icon={<RiTimeZoneLine size={16} />}
                                        onClick={() => setIsTimeZoneModal(!sIsTimeZoneModal)}
                                        data-testid="sql-time-format"
                                    />
                                </Button.Group>
                                <span className="editor-header-divider" />
                                <Button.Group>
                                    <DocumentVersion tabId={pInfo.id} />
                                    <Button size="icon" variant="ghost" isToolTip toolTipContent={t('save-dialog.save.label')} icon={<Save size={16} />} onClick={pHandleSaveModalOpen} />
                                    <Button size="icon" variant="ghost" isToolTip toolTipContent={t('sql-ui.save-as.label')} data-testid="sql-save-as" icon={<SaveAs size={16} />} onClick={() => setIsSaveModal(true)} />
                                </Button.Group>
                            </div>
                        </Page.Header>
                        <Page.Body>
                            <MonacoEditor
                                owner={owner}
                                pIsActiveTab={pIsActiveTab}
                                pText={pInfo.code}
                                editorRef={editorRef}
                                pLang="sql"
                                onChange={handleChangeText}
                                onRunCode={sqlMultiLineParser}
                                onSelectLine={location => { sSqlLocation.current = location; }}
                            />
                        </Page.Body>
                    </Pane>
                    <Pane style={{ overflow: 'initial' }} minSize={50}>
                        {/* The result side on its own: a result that cannot be shown no longer takes the query editor with
                            it, so the query can be fixed and run again — the next result is shown afresh. */}
                        <ErrorBoundary name="tab-result:sql" variant="region" resetKeys={[sSqlResponseData, sTextField, sErrLog, sChartRun, sSelectedSubTab]}>
                            <Page.Header>
                                <Tabs.Root
                                    selectedTab={sSelectedSubTab}
                                    onTabSelect={(tab) => {
                                        const tabValue = tab.id as 'RESULT' | 'CHART';
                                        setSelectedSubTab(tabValue);
                                    }}
                                >
                                    <Tabs.Header variant="sub">
                                        <Tabs.List onWheel={handleMouseWheel}>
                                            {sSqlTabList.map((aTab: SqlTabType) => {
                                                return (
                                                    <Tabs.Item key={aTab} value={aTab} variant="sub">
                                                        {getSubTabIcon(aTab)}
                                                        <span>{t(aTab === 'RESULT' ? 'sql-ui.result.label' : 'sql-ui.chart.label')}</span>
                                                    </Tabs.Item>
                                                );
                                            })}
                                        </Tabs.List>
                                    </Tabs.Header>
                                </Tabs.Root>
                                <Button.Group>
                                    <Button
                                        size="icon"
                                        variant="ghost"
                                        isToolTip
                                        toolTipContent={t(sShowRowNumber ? 'sql-ui.hide-rows.label' : 'sql-ui.show-rows.label')}
                                        icon={sShowRowNumber ? <RowNumberOn size={16} /> : <RowNumberOff size={16} />}
                                        active={sShowRowNumber}
                                        onClick={() => setShowRowNumber((prev) => !prev)}
                                        aria-label={t(sShowRowNumber ? 'sql-ui.hide-rows.label' : 'sql-ui.show-rows.label')}
                                    />
                                    <Button
                                        size="icon"
                                        variant="ghost"
                                        disabled={!sOldFetchTxt || !sSqlResponseData || (sSqlResponseData?.rows?.length === 1 && sSqlResponseData?.columns?.length === 1)}
                                        isToolTip
                                        toolTipContent={t('sql-ui.csv.label')}
                                        icon={<Download size={16} />}
                                        onClick={handleDownloadCSV}
                                    />
                                    <Button
                                        size="icon"
                                        variant="ghost"
                                        isToolTip
                                        toolTipContent={t('dashboard-variable.vertical.label')}
                                        icon={<LuFlipVertical style={{ transform: 'rotate(90deg)' }} size={16} />}
                                        active={isVertical}
                                        onClick={handleSplitVertical}
                                    />
                                    <Button
                                        size="icon"
                                        variant="ghost"
                                        isToolTip
                                        toolTipContent={t('dashboard-variable.horizontal.label')}
                                        icon={<LuFlipVertical size={16} />}
                                        active={!isVertical}
                                        onClick={handleSplitHorizontal}
                                    />
                                </Button.Group>
                            </Page.Header>
                            <Page.Body>
                                {sSelectedSubTab === 'RESULT' ? (
                                    <div className="sql-result-body">
                                        {sNotice ? (
                                            <div className="sql-env-warn-body" data-testid="sql-notice">
                                                {t(`sql-ui.nothing-run.${sNotice}.message`)}
                                            </div>
                                        ) : null}
                                        {/* `-- env:` directives the splitter rejected: a banner above the body, so a successful result stays visible. */}
                                        {sEnvReasons ? <div className="sql-env-warn-body">{t('sql-ui.env-ignored.label', { reason: sEnvReasons })}</div> : null}
                                        <div ref={sResultBody} className="sql-result-body-content">
                                            {sErrLog ? (
                                                <div className={sDbNotFound ? 'sql-error-body sql-error-body--db-not-found' : 'sql-error-body'} style={{ padding: '0 1rem' }} data-testid="sql-error">
                                                    {sqlDiagnosticText(sErrLog, t)}
                                                </div>
                                            ) : sTextField ? (
                                                <div className="sql-processing-body" style={{ padding: '0 1rem', display: 'flex', alignItems: 'center' }}>
                                                    <span>{t(sTextField === 'processing' ? 'sql-ui.processing.label' : 'sql-ui.cancelled.label')}</span>
                                                    {sProcessing && (
                                                        <div style={{ marginLeft: '4px' }}>
                                                            <Loader width="12px" height="12px" borderRadius="90%" />
                                                        </div>
                                                    )}
                                                </div>
                                            ) : (
                                                <RESULT
                                                    pDisplay={sSelectedSubTab === 'RESULT' ? '' : 'none'}
                                                    pSqlResponseData={sSqlResponseData}
                                                    pShowRowNumber={sShowRowNumber}
                                                    pExcludeRowNumberFromSelection={true}
                                                    onMoreResult={() => onMoreResult()}
                                                    pHelpTxt={sOldFetchTxt?.text ?? ''}
                                                />
                                            )}
                                        </div>
                                        {/* Which database these rows came from — the chip leaves no trace in the worksheet, so this is the record. */}
                                        {!sErrLog && !sTextField && sSqlResponseData ? <div className="sql-result-meta">{sResultMeta}</div> : null}
                                    </div>
                                ) : null}

                                <CHART run={sChartRun} isRunning={sTextField === 'processing'} isShown={sSelectedSubTab === 'CHART'} />
                            </Page.Body>
                        </ErrorBoundary>
                    </Pane>
                </SplitPane>
            </Page>
            <TimeZoneModal isOpen={sIsTimeZoneModal} formatInitValue={sTimeRange} zoneInitValue={sTimeZone} onClose={handleTimeZone} />
        </>
    );
};

export default Sql;
