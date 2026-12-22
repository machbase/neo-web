import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useRef, useState } from 'react';
import { MonacoEditor, type MonacoEditorProps } from '@/components/monaco/MonacoEditor';
import { getTqlChart } from '@/api/repository/machiot';
import { useAbortController } from '@/hooks/useAbortController';
import { useStableCallback } from '@/components/tagAnalyzer/hooks/useStableCallback';
import { Markdown } from '@/components/worksheet/Markdown';
import { isValidJSON, getMonacoLines } from '@/utils';
import { resolveDisplayCellKind, type patchCellAt, type WorksheetCell } from '@/features/tabs/codecs/wrkCodec';
import { stringifyJsonSafely } from '@/utils/safeJson';
import { envDirectiveReasons, sqlSheetFormatter, STATEMENT_TYPE } from '@/utils/sqlFormatter';
import { applyTargetDatabase } from '@/utils/sqlTargetDatabase';
import { isKnownDatabase } from '@/components/database/targetDatabase';
import './WorkSheetEditor.scss';
import { Delete, Play, ArrowUpDouble, ArrowDown, InsertRowTop, HideOn, HideOff } from '@/assets/icons/Icon';
import { Button, CommonTable, DragHandle, ErrorBoundary, Menu, Page } from '@/design-system/components';
import { useSetRecoilState } from 'recoil';
import { TqlCsvParser, tqlCsvColumnTypes } from '@/utils/tqlCsvParser';
import { ConfirmModal } from '../modal/ConfirmModal';
import { Loader } from '../loader';
import { GrClearOption } from 'react-icons/gr';
import { postSplitter } from '@/api/repository/api';
import { getChartRequestFailureDetails } from '@/utils/fileRequestResult';
import { ShowVisualization } from '../tql/ShowVisualization';
import { DetermineTqlResultType, E_TQL_SCR, TqlResType } from '@/utils/TQL/TqlResParser';
import { LocationType, PositionType, SelectionType, SplitItemType, SqlSplitHelper, nothingRunNotice, type NothingRunNotice } from '@/utils/TQL/SqlSplitHelper';
import { createErrorLog } from '../console/connectionMessages';
import { sqlDiagnosticText, type SqlDiagnostic } from '../sql/sqlDiagnostic';
import { gWsLog } from '@/recoil/websocket';
import { FaStop } from 'react-icons/fa';
import { isExperimentOn } from '@/hooks/useExperiment';

const languages = [
    { type: 'mrk', label: 'Markdown', monaco: 'markdown' },
    { type: 'sql', label: 'SQL', monaco: 'sql' },
    { type: 'tql', label: 'TQL', monaco: 'tql' },
    { type: 'shell', label: 'Shell', monaco: 'go' },
] as const;

export type WorksheetCellAction =
    | { event: 'LocUp' | 'LocDown' | 'AddTop' | 'AddBottom' | 'Delete' }
    | { event: 'Edit'; patch: Parameters<typeof patchCellAt>[2] }
    | { event: 'Resize'; height: number; lineHeight: number };

interface WorkSheetEditorProps {
    owner?: MonacoEditorProps['owner'];
    pBasePath?: string;
    pTimeRange: string;
    pTimeZone: string;
    /** The worksheet header's target database, applied to every SQL cell that does not say otherwise. */
    pTargetDb: string | null;
    pIsActiveTab: boolean;
    pData: Extract<WorksheetCell, Record<string, unknown>>;
    pIdx: number;
    pWrkId: string;
    pViewKey: string;
    pCellCount: number;
    pRunQueue: readonly string[];
    pOnProcessing: (viewKey: string, running: boolean) => void;
    pAllRunCodeCallback: (aStatus: boolean) => void;
    pCallback: (action: WorksheetCellAction) => void;
    pScrollToElement: (targetScrollTop: number, isLastChild?: boolean, forceScroll?: boolean) => void;
    pScrollContainerRef: React.RefObject<HTMLDivElement>;
}

const defaultSqlLocation = {
    position: { column: 1, lineNumber: 1 },
    selection: {
        endColumn: 1,
        endLineNumber: 1,
        positionColumn: 1,
        positionLineNumber: 1,
        selectionStartColumn: 1,
        selectionStartLineNumber: 1,
        startColumn: 1,
        startLineNumber: 1,
    },
};

export const WorkSheetEditor = (props: WorkSheetEditorProps) => {
    const { t } = useTranslation();
    const {
        pTimeRange,
        pTimeZone,
        pTargetDb,
        pIsActiveTab,
        pData,
        pWrkId,
        pIdx,
        pViewKey,
        pCellCount,
        pRunQueue,
        pOnProcessing,
        pCallback,
        pAllRunCodeCallback,
        pScrollToElement,
        pScrollContainerRef,
    } = props;
    const pAllRunCodeStatus = pRunQueue[0] === pViewKey;
    const resizeRef = useRef<HTMLDivElement | null>(null);
    const dragStart = useRef<{ y: number; height: number; nextHeight?: number }>();
    const sScrollSpyRef = useRef<HTMLDivElement | null>(null);
    const sText = typeof pData.contents === 'string' ? pData.contents : '';
    const displayKind = resolveDisplayCellKind(pData, isExperimentOn());
    const language = languages.find(({ type }) => type === displayKind) ?? languages[0];
    const { label: sSelectedLang, monaco: sMonacoLanguage } = language;
    const [sTqlResultType, setTqlResultType] = useState(pData.tqlType ?? 'text');
    const [sTqlTextResult, setTqlTextResult] = useState<string>('');
    const [sTqlLocalError, setTqlLocalError] = useState<'error' | 'cancelled' | undefined>();
    const tqlRunIdRef = useRef(0);
    // Undefined when the result is not JSON, or is JSON nested too deeply to print back — the raw
    // text is shown either way.
    const sTqlPrettyText = useMemo(() => (isValidJSON(sTqlTextResult) ? stringifyJsonSafely(JSON.parse(sTqlTextResult), 4) : undefined), [sTqlTextResult]);
    const [sShellResult, setShellTextResult] = useState<string[] | undefined>(undefined);
    const [sShellLocalError, setShellLocalError] = useState<'error' | 'cancelled' | undefined>();
    const shellRunIdRef = useRef(0);
    const [sTqlVisualData, setTqlVisualData] = useState<string>('');
    const markdownProps = { ownerTabId: pWrkId, pBasePath: props.pBasePath, isActiveTab: pIsActiveTab };
    const [sTqlMarkdown, setTqlMarkdown] = useState<any>('');
    const [sTqlCsv, setTqlCsv] = useState<string[][]>([]);
    const [sTqlCsvHeader, setTqlCsvHeader] = useState<string[]>([]);
    const sTqlCsvTypes = useMemo(() => tqlCsvColumnTypes(sTqlCsv), [sTqlCsv]);
    const [sMarkdown, setMarkdown] = useState(sSelectedLang === 'Markdown' ? sText : '');
    const [sSql, setSql] = useState<any>(null);
    const sCollapse = pData.minimal ?? false;
    const [sShouldRenderResult, setShouldRenderResult] = useState<boolean>(pData.minimal ?? false);
    const sResultContentType = pData.brief === false ? 'all' : 'brief';
    const [sSqlLocation, setSqlLocation] = useState<LocationType>(defaultSqlLocation);
    const [sSqlReason, setSqlReason] = useState<SqlDiagnostic>('');
    // `-- env:` directives the splitter could not apply. Non-blocking: shown next to the result, never instead of it.
    const [sEnvReasons, setEnvReasons] = useState<string>('');
    // The last run found no statement to run. Shown above whatever the previous run left in the cell (#1606).
    const [sSqlNotice, setSqlNotice] = useState<NothingRunNotice | ''>('');
    const [measuredLineHeight, setMonacoLineHeight] = useState(0);
    const sMonacoLineHeight = measuredLineHeight > 0 ? measuredLineHeight : pData.lineHeight || 19;
    const setConsoleList = useSetRecoilState<any>(gWsLog);
    const wrkEditorRef = useRef<HTMLDivElement>(null);
    const worksheetContentRef = useRef<HTMLDivElement>(null);
    const editorFocusRef = useRef<boolean>(false);
    const focusSnapshotRef = useRef<boolean>(false);
    const [sIsDeleteModal, setIsDeleteModal] = useState<boolean>(false);
    const [sProcessing, setProcessing] = useState<boolean>(false);
    const [sHasRun, setHasRun] = useState<boolean>(false);
    const [sIsInitialLoad, setIsInitialLoad] = useState<boolean>(true);
    const sHasHandledInitialCollapsedRun = useRef<boolean>(false);
    const { createSignal, abort } = useAbortController();

    useEffect(() => {
        if (!sProcessing) return;
        pOnProcessing(pViewKey, true);
        return () => pOnProcessing(pViewKey, false);
    }, [sProcessing, pOnProcessing, pViewKey]);

    useEffect(() => {
        setIsInitialLoad(false);

        // Reset editorFocusRef when clicking outside worksheet-content
        const handleOutsideMouseDown = (e: MouseEvent) => {
            if (worksheetContentRef.current && !worksheetContentRef.current.contains(e.target as Node)) {
                editorFocusRef.current = false;
            }
        };
        document.addEventListener('mousedown', handleOutsideMouseDown);

        return () => {
            document.removeEventListener('mousedown', handleOutsideMouseDown);
        };
    }, []);

    // Preserve the saved pixel height exactly at the same font size. Only scale when the
    // measured line height differs, and keep that adjustment out of the file until a drag.
    const savedHeight = pData.height || 200;
    const displayHeight = pData.lineHeight && pData.lineHeight !== sMonacoLineHeight
        ? getMonacoLines(savedHeight, pData.lineHeight) * sMonacoLineHeight
        : savedHeight;
    const initValue = (event: React.MouseEvent<HTMLDivElement>) => {
        dragStart.current = { y: event.clientY, height: displayHeight };
    };
    const resize = (event: MouseEvent) => {
        const start = dragStart.current;
        if (!start || !resizeRef.current) return;
        start.nextHeight = Math.max(1, start.height + (event.clientY - start.y));
        resizeRef.current.style.height = `${start.nextHeight}px`;
    };
    const setHeight = () => {
        const start = dragStart.current;
        dragStart.current = undefined;
        if (start?.nextHeight === undefined || start.nextHeight === start.height) return;
        // MonacoEditor measures .view-line only on mount. A collapsed editor may not
        // have a rendered line until it is expanded, so read it again on release.
        const line = resizeRef.current?.querySelector<HTMLElement>('.view-line');
        const lineHeight = parseFloat(line?.style.height ?? '') || sMonacoLineHeight;
        setMonacoLineHeight(lineHeight);
        pCallback({ event: 'Resize', height: start.nextHeight, lineHeight });
    };
    const handleText = (contents: string | undefined) => {
        if (contents !== undefined) pCallback({ event: 'Edit', patch: { contents } });
    };
    const handleSelectLine = (aLocation: LocationType) => {
        setSqlLocation(aLocation);
        editorFocusRef.current = true;
    };
    const handleEditorBlur = () => {
        editorFocusRef.current = false;
    };
    const handleRunCode = (
        aText: string,
        aLocation?: {
            position: PositionType;
            selection: SelectionType;
        }
    ) => {
        setShouldRenderResult(true);
        if (sSelectedLang === 'TQL') {
            setProcessing(true);
            getTqlData(aText);
        }
        if (sSelectedLang === 'Markdown') {
            setMarkdown(aText);
            if (pAllRunCodeStatus) {
                pAllRunCodeCallback(true);
            }
        }
        if (sSelectedLang === 'SQL') getSqlData(aText, { aLocation });
        if (sSelectedLang === 'Shell') {
            setProcessing(true);
            getShellData(aText);
        }
    };
    // Read the latest text and settings only when a run starts. Typing or moving a cell
    // during a request must never start that request again.
    const runCurrentCell = useStableCallback(() => handleRunCode(sText));
    useEffect(() => {
        if (pAllRunCodeStatus) {
            runCurrentCell();
        } else {
            abort();
            setProcessing(false);
        }
    }, [pRunQueue, pAllRunCodeStatus, runCurrentCell, abort]);

    const runCollapsedCell = useStableCallback(() => {
        if (!sCollapse || !sText.trim()) return;
        if (sSelectedLang === 'SQL') {
            getSqlData(sText, { aRunAll: true });
        } else if (sSelectedLang === 'TQL' || sSelectedLang === 'Shell') {
            handleRunCode(sText);
        }
    });
    useEffect(() => {
        if (sHasHandledInitialCollapsedRun.current || !pIsActiveTab) return;
        sHasHandledInitialCollapsedRun.current = true;
        runCollapsedCell();
    }, [pIsActiveTab, runCollapsedCell]);
    const getShellData = async (aText: string) => {
        const runId = ++shellRunIdRef.current;
        setShellLocalError(undefined);
        const signal = createSignal();
        const sShellQuery = `FAKE(once(1))\nSHELL(${'`' + aText + '`'})\nJSON(rowsFlatten(true))`;

        try {
            const sResult: any = await getTqlChart(sShellQuery, undefined, signal);
            if (runId !== shellRunIdRef.current) return;
            setShellLocalError(undefined);
            if (sResult?.data && typeof sResult?.data === 'object' && sResult?.data?.success && sResult?.data?.data?.rows) {
                setShellTextResult(sResult?.data?.data?.rows);
                if (pAllRunCodeStatus) pAllRunCodeCallback(true);
            } else {
                setShellTextResult([sResult?.data]);
                if (pAllRunCodeStatus) pAllRunCodeCallback(false);
            }
        } catch (e: any) {
            if (runId !== shellRunIdRef.current) return;
            if (e?.code === 'ERR_CANCELED') {
                setShellLocalError('cancelled');
                setShellTextResult([]);
            } else {
                setShellLocalError(e?.message ? undefined : 'error');
                setShellTextResult(e?.message ? [e.message] : []);
            }
            if (pAllRunCodeStatus) pAllRunCodeCallback(false);
        } finally {
            if (runId === shellRunIdRef.current) setProcessing(false);
        }
    };
    const changeLanguage = (type: (typeof languages)[number]['type']) => {
        if (type === language.type) return;
        setSqlReason('');
        setEnvReasons('');
        setSqlNotice('');
        setTqlTextResult('');
        setTqlLocalError(undefined);
        pCallback({ event: 'Edit', patch: { type } });
    };
    /** Drop everything the previous run left in a SQL cell. */
    const clearSqlResult = () => {
        setSql(null);
        setSqlReason('');
        setEnvReasons('');
        setSqlNotice('');
    };
    /** The statements in the cell, or `undefined` when the split failed or was stopped. */
    const fetchSplitter = async (atxt: string, signal?: AbortSignal): Promise<SplitItemType[] | undefined> => {
        const splitRes: any = await postSplitter(atxt, signal);
        if (splitRes?.success) return splitRes.data.statements;
        // A split that did not reach the server (offline) ran nothing — say so instead of an empty result (F-102).
        if (!signal?.aborted) {
            clearSqlResult();
            setSqlReason(splitRes?.reason && !splitRes.fallbackUsed ? splitRes.reason : { kind: 'request-failed' });
        } else setSqlNotice('');
        return undefined;
    };
    const getSqlData = async (aText: string, aOpt: { aLocation?: LocationType; aRunAll?: boolean }) => {
        // The header chip may still point at a database another session dropped. Answer that here
        // rather than sending a query we know the server will refuse — including during a run-all,
        // which reaches every cell through this same function.
        if (pTargetDb && !isKnownDatabase(pTargetDb)) {
            clearSqlResult();
            setSqlReason({ kind: 'missing-database', name: pTargetDb });
            setProcessing(false);
            if (pAllRunCodeStatus) pAllRunCodeCallback(false);
            return;
        }

        const sRunAllState = pAllRunCodeStatus ? true : aOpt.aRunAll ? true : false;
        setProcessing(true);
        // Running the whole cell replaces its result whatever it holds. A run at the cursor or on a selection
        // keeps the result until there is a statement to replace it with (#1606).
        if (sRunAllState) clearSqlResult();
        const signal = createSignal();

        try {
            const splitList = await fetchSplitter(aText, signal);
            const location = aOpt.aLocation ?? sSqlLocation;
            // The header's value joins `env` here, once — the single place this worksheet turns a
            // statement into TQL is `sqlSheetFormatter` below, and it reads `curQuery.env`.
            const statements = applyTargetDatabase<SplitItemType>(splitList, pTargetDb);
            const sParsedQuery: SplitItemType[] = SqlSplitHelper(location, statements, sRunAllState);

            if (!sParsedQuery || sParsedQuery?.length === 0 || (sParsedQuery?.length === 1 && sParsedQuery[0]?.length === 0)) {
                if (splitList && !sRunAllState) setSqlNotice(nothingRunNotice(location, splitList));
                setProcessing(false);
                if (pAllRunCodeStatus) pAllRunCodeCallback(true);
                return;
            }
            clearSqlResult();
            setProcessing(true);
            await fetchSql(sParsedQuery, signal);
        } catch (e: any) {
            if (e?.code === 'ERR_CANCELED') {
                setSqlReason({ kind: 'cancelled' });
                if (pAllRunCodeStatus) pAllRunCodeCallback(false);
            }
            setProcessing(false);
        }
    };
    const fetchSql = async (aParsedQuery: STATEMENT_TYPE[], signal: AbortSignal) => {
        setEnvReasons(envDirectiveReasons(aParsedQuery) ?? '');
        const sQueryReslutList: any = [];
        try {
            for (const curQuery of aParsedQuery) {
                const sQueryResult = await getTqlChart(
                    sqlSheetFormatter({ aSql: curQuery.text, aBrief: sResultContentType === 'brief', env: curQuery.env, aTimeFormat: pTimeRange, aTimeZone: pTimeZone }),
                    undefined,
                    signal
                );
                sQueryReslutList.push(sQueryResult);
                if (sQueryResult?.status !== 200) throw new Error('Query failed');
            }
        } catch (e: any) {
            if (e?.code === 'ERR_CANCELED') throw e;
            // An HTTP 4xx keeps its body as text (only 2xx is parsed), so `.data.reason` alone missed it (F-12).
            const sFailure = getChartRequestFailureDetails(sQueryReslutList.at(-1));
            setSqlReason(sFailure ? (sFailure.fallbackUsed ? { kind: 'load-failed' } : sFailure.reason) : '');
        }

        if (sQueryReslutList.at(-1)?.status === 200 && aParsedQuery.length === sQueryReslutList.length) {
            const sLastQueryResult = sQueryReslutList.at(-1);
            if (sLastQueryResult.headers['content-type'] === 'application/json') {
                setSql('');
                const sData = sLastQueryResult.data;
                if (sData && typeof sData === 'object') {
                    const sReason = sData.reason;
                    if (typeof sReason === 'string' && sReason.trim() !== '') {
                        setSqlReason(sReason);
                    } else if (typeof sReason === 'number' || typeof sReason === 'boolean') {
                        setSqlReason(String(sReason));
                    } else if (sData.success === false) {
                        setSqlReason({ kind: 'request-failed' });
                    } else {
                        setSqlReason('');
                    }
                } else {
                    setSqlReason(sData == null ? '' : String(sData));
                }
            } else {
                setSql(sLastQueryResult.data);
                setSqlReason('');
            }
            if (pAllRunCodeStatus) pAllRunCodeCallback(true);
        } else {
            if (pAllRunCodeStatus) pAllRunCodeCallback(false);
        }
        setProcessing(false);
    };
    const showTqlText = (aText: string) => {
        setTqlResultType(TqlResType.TEXT);
        setTqlTextResult(aText);
    };
    const handleDelete = (e: React.MouseEvent) => {
        e.stopPropagation();
        setIsDeleteModal(true);
    };
    const getTqlData = async (aText: string) => {
        const runId = ++tqlRunIdRef.current;
        setTqlLocalError(undefined);
        const signal = createSignal();

        try {
            const sResult: any = await getTqlChart(aText, undefined, signal);
            if (runId !== tqlRunIdRef.current) return;
            setTqlLocalError(undefined);
            const { parsedStatus, parsedType, parsedData } = DetermineTqlResultType(E_TQL_SCR.WRK, { status: sResult?.status, headers: sResult?.headers, data: sResult?.data, text: sResult?.request?.response });

            if (parsedStatus) {
                if (pAllRunCodeStatus) pAllRunCodeCallback(true);
            } else {
                if (pAllRunCodeStatus) pAllRunCodeCallback(false);
            }

            setTqlResultType(parsedType);
            if (parsedType === TqlResType.VISUAL) {
                setTqlVisualData('');
                setTqlVisualData(parsedData);
            } else if (parsedType === TqlResType.MRK) {
                setTqlMarkdown('');
                setTqlMarkdown(parsedData);
            } else if (parsedType === TqlResType.XHTML) {
                setTqlMarkdown('');
                setTqlMarkdown(parsedData);
            } else if (parsedType === TqlResType.CSV) {
                setTqlCsv([]);
                setTqlCsvHeader([]);
                const [sParsedCsvBody, sParsedCsvHeader] = TqlCsvParser(parsedData);
                setTqlCsv(sParsedCsvBody);
                setTqlCsvHeader(sParsedCsvHeader);
            } else if (parsedType === TqlResType.NDJSON) {
                setTqlTextResult(parsedData);
            } else showTqlText(parsedData);
        } catch (e: any) {
            if (runId !== tqlRunIdRef.current) return;
            if (e?.code === 'ERR_CANCELED') {
                setTqlLocalError('cancelled');
                showTqlText('');
                if (pAllRunCodeStatus) pAllRunCodeCallback(false);
            } else {
                setTqlLocalError(e?.message ? undefined : 'error');
                showTqlText(e?.message || '');
                const entry = createErrorLog(e?.message, 'worksheet-result.error.message');
                setConsoleList((prev: any) => [...prev, entry]);
                if (pAllRunCodeStatus) pAllRunCodeCallback(false);
            }
        } finally {
            if (runId === tqlRunIdRef.current) {
                setHasRun(true);
                setProcessing(false);
            }
        }
    };
    const VerticalDivision = () => <Page.Divi direction="vertical" spacing="0" style={{ marginTop: '5px', height: '20px', alignItems: 'center', justifyContent: 'center' }} />;
    const Result = () => {
        return (
            <div className={`result scrollbar-dark${sProcessing ? ' result-processed' : ''}`}>
                {sSelectedLang === 'TQL' ? TqlResult() : null}
                {sSelectedLang === 'SQL' ? SqlResult() : null}
                {sSelectedLang === 'Markdown' ? <Markdown {...markdownProps} pIdx={pIdx} pContents={sMarkdown} pType="wrk-mrk" pData={pWrkId} /> : null}
                {sSelectedLang === 'Shell' ? ShellResult() : null}
            </div>
        );
    };

    const ShellResult = () => {
        if (!sShellResult) return;
        const sParsedShellResult: any = [];
        let sContentsNum: number = 0;
        let sIsCommand: boolean = true;

        (sShellLocalError ? [t(`worksheet-result.${sShellLocalError}.message`)] : sShellResult).map((aLine: string) => {
            if (aLine !== '' && sIsCommand) {
                sParsedShellResult[sContentsNum] = { command: aLine, contents: '' };
                sIsCommand = false;
            } else if (aLine !== '' && !sIsCommand) {
                sParsedShellResult[sContentsNum].contents += aLine + '\n';
            } else if (aLine === '') {
                sIsCommand = true;
                sContentsNum += 1;
            }
        });
        return (
            <div className="shell-result-wrapper">
                {sParsedShellResult.map((aItem: any, aIdx: number) => {
                    return (
                        <div className="shell-result" key={'wrk-shell-result-' + aIdx}>
                            <div className="shell-result-command-wrapper">
                                <pre>{aItem.command}</pre>
                            </div>
                            <div className="shell-result-contents-wrapper">
                                <pre>{aItem.contents}</pre>
                            </div>
                        </div>
                    );
                })}
            </div>
        );
    };
    const SqlResult = () => {
        return (
            <>
                {sSqlNotice ? (
                    <div className="result-worksheet-total" style={{ color: 'var(--neo-warning-text, #ff9800)' }} data-testid="sql-notice">
                        <span>{t(`sql-ui.nothing-run.${sSqlNotice}.message`)}</span>
                    </div>
                ) : null}
                {/* `-- env:` directives the splitter rejected: rendered above the result so a successful query still shows its data. */}
                {sEnvReasons ? (
                    <div className="result-worksheet-total" style={{ color: 'var(--neo-warning-text, #ff9800)' }}>
                        <span>{t('sql-ui.env-ignored.label', { reason: sEnvReasons })}</span>
                    </div>
                ) : null}
                {sSql ? (
                    <div className="result-worksheet">
                        <div className="result-worksheet-sql" dangerouslySetInnerHTML={{ __html: sSql }} />
                    </div>
                ) : sSqlNotice && !sSqlReason ? null : (
                    <div className="result-worksheet-total">
                        <span>{sqlDiagnosticText(sSqlReason, t)}</span>
                    </div>
                )}
            </>
        );
    };
    const TqlResult = () => {
        return (
            <>
                {sTqlResultType === 'csv' ? (
                    sTqlCsv ? (
                        <>
                            <div className="result-worksheet">
                                <CommonTable data={{ columns: sTqlCsvHeader, rows: sTqlCsv, types: sTqlCsvTypes }} showRowNumber showCopyButton />
                            </div>
                            <div className="result-worksheet-total">
                                <span>{t('worksheet-result.records.label', { count: sTqlCsv.length })}</span>
                            </div>
                        </>
                    ) : (
                        <div className="result-worksheet-total">
                            <span>{sTqlTextResult}</span>
                        </div>
                    )
                ) : null}
                {sTqlResultType === 'visual' ? (
                    <ShowVisualization
                        pData={sTqlVisualData}
                        pIsCenter
                        pLoopMode={false}
                        pSize={{ w: wrkEditorRef && wrkEditorRef.current && wrkEditorRef.current.clientWidth ? wrkEditorRef.current.clientWidth - 40 : 500, h: 300 }}
                    />
                ) : null}
                {sTqlResultType === 'mrk' ? <Markdown {...markdownProps} pIdx={pIdx} pContents={sTqlMarkdown} pType="wrk-mrk" /> : null}
                {sTqlResultType === 'xhtml'
                    ? sTqlMarkdown && String(sTqlMarkdown).trim() !== '' ? (
                          <Markdown {...markdownProps} pIdx={pIdx} pContents={sTqlMarkdown} />
                      ) : sHasRun ? (
                          <div className="result-worksheet-total">
                              <span>{t('worksheet-result.no-record.label')}</span>
                          </div>
                      ) : null
                    : null}
                {sTqlResultType === 'text' ? (
                    sTqlTextResult || sTqlLocalError ? (
                        sTqlPrettyText !== undefined ? (
                            <pre>{sTqlPrettyText}</pre>
                        ) : (
                            <div className="result-worksheet-pre">
                                <pre>{sTqlLocalError ? t(`worksheet-result.${sTqlLocalError}.message`) : sTqlTextResult}</pre>
                            </div>
                        )
                    ) : sHasRun ? (
                        <div className="result-worksheet-total">
                            <span>{t('worksheet-result.no-record.label')}</span>
                        </div>
                    ) : null
                ) : null}
                {sTqlResultType === 'ndjson' &&
                    (sTqlTextResult && String(sTqlTextResult).trim() !== '' ? (
                        <pre>{sTqlTextResult}</pre>
                    ) : sHasRun ? (
                        <div className="result-worksheet-total">
                            <span>{t('worksheet-result.no-record.label')}</span>
                        </div>
                    ) : null)}
            </>
        );
    };
    const DropDown = () => {
        return (
            <Menu.Root>
                <Menu.Trigger>
                    <Button size="sm" variant="ghost" style={{ width: '100%', height: '22px', minHeight: '22px' }}>
                        <p>{sSelectedLang}</p>
                        <ArrowDown size={16} />
                    </Button>
                </Menu.Trigger>
                <Menu.Content>
                    {languages.map(({ type, label }) => (
                        <Menu.Item key={type} className={sSelectedLang === label ? 'selected' : ''} onClick={() => changeLanguage(type)}>
                            {label}
                        </Menu.Item>
                    ))}
                </Menu.Content>
            </Menu.Root>
        );
    };
    const ResultContentType = () => {
        return sMonacoLanguage === 'sql' ? (
            <>
                <Menu.Root>
                    <Menu.Trigger>
                        <Button size="sm" variant="ghost" style={{ width: '100%', height: '22px', minHeight: '22px' }}>
                            <p>{t(sResultContentType === 'all' ? 'worksheet-result.mode-all.label' : 'worksheet-result.mode-brief.label')}</p>
                            <ArrowDown size={16} />
                        </Button>
                    </Menu.Trigger>
                    <Menu.Content>
                        <Menu.Item className={sResultContentType === 'all' ? 'selected' : ''} onClick={() => pCallback({ event: 'Edit', patch: { brief: false } })}>
                            {t('worksheet-result.show-all.label')}
                        </Menu.Item>
                        <Menu.Item className={sResultContentType === 'brief' ? 'selected' : ''} onClick={() => pCallback({ event: 'Edit', patch: { brief: true } })}>
                            {t('worksheet-result.show-brief.label')}
                        </Menu.Item>
                    </Menu.Content>
                </Menu.Root>
                {VerticalDivision()}
            </>
        ) : (
            <></>
        );
    };
    const handleResultClear = () => {
        setSql('');
        setSqlReason('');
        setEnvReasons('');
        setSqlNotice('');
        setShellTextResult(undefined);
        setShellLocalError(undefined);
        setMarkdown('');
        setTqlTextResult('');
        setTqlLocalError(undefined);
        setTqlVisualData('');
        setTqlCsvHeader([]);
        setTqlCsv([]);
    };
    const handleInterrupt = () => {
        abort();
        setProcessing(false);
        if (pAllRunCodeStatus) pAllRunCodeCallback(false);
    };

    // Scroll on result changes, using the current position even if the cell has moved.
    const scrollAfterResult = useStableCallback(() => {
        // Skip auto-scroll on initial load, only scroll after actual code execution
        if (!sIsInitialLoad && pRunQueue.length > 0 && !sProcessing && sScrollSpyRef?.current) {
            // Use requestAnimationFrame to ensure DOM is fully updated before calculating scroll position
            requestAnimationFrame(() => {
                if (sScrollSpyRef?.current) {
                    const scrollTop = getScrollTopToElement(sScrollSpyRef.current);
                    // Pass forceScroll=true in all-run mode to ensure scroll even if position hasn't changed much
                    pScrollToElement(scrollTop, isLastChild(), true);
                }
            });
        }
    });
    useEffect(() => {
        scrollAfterResult();
    }, [scrollAfterResult, sProcessing, sSql, sTqlTextResult, sTqlVisualData, sTqlCsv, sMarkdown, sShellResult]);

    // Calculate scroll position to element relative to parent container
    const getScrollTopToElement = (element: HTMLElement | null): number => {
        if (!element) return 0;
        const parentContainer = pScrollContainerRef.current;
        if (!parentContainer) return 0;
        const elementRect = element.getBoundingClientRect();
        const containerRect = parentContainer.getBoundingClientRect();
        return parentContainer.scrollTop + (elementRect.top - containerRect.top);
    };

    // Check if this is the last child
    const isLastChild = (): boolean => {
        return pIdx + 1 === pCellCount;
    };

    return (
        <div className="worksheet-editor-wrapper" data-testid={`cell-${encodeURIComponent(String(pData?.id ?? pIdx))}`}>
            <div ref={wrkEditorRef} className="worksheet-editor">
                <div style={{ display: 'flex', width: '100%', justifyContent: 'end' }}>
                    <div ref={worksheetContentRef} className={`worksheet-content`} style={{ display: !sCollapse ? 'block' : 'none' }}>
                        <div className="worksheet-ctr">
                            <Button.Group style={{ padding: '0 8px' }}>
                                {DropDown()}
                                {VerticalDivision()}
                                {ResultContentType()}
                                <Button
                                    size="xsm"
                                    variant="ghost"
                                    isToolTip
                                    toolTipContent={t(sProcessing ? 'worksheet-result.stop.label' : 'worksheet-result.run.label')}
                                    aria-label={t(sProcessing ? 'worksheet-result.stop.label' : 'worksheet-result.run.label')}
                                    icon={sProcessing ? <FaStop size={14} /> : <Play size={14} />}
                                    onMouseDown={() => {
                                        focusSnapshotRef.current = editorFocusRef.current;
                                    }}
                                    onClick={
                                        sProcessing
                                            ? () => handleInterrupt()
                                            : () => {
                                                  if (sSelectedLang === 'SQL' && !focusSnapshotRef.current) {
                                                      setShouldRenderResult(true);
                                                      getSqlData(sText, { aRunAll: true });
                                                  } else {
                                                      handleRunCode(sText);
                                                  }
                                              }
                                    }
                                    style={{ padding: '10px' }}
                                />
                                {VerticalDivision()}
                                <Button
                                    size="xsm"
                                    variant="ghost"
                                    isToolTip
                                    toolTipContent={t('worksheet-result.up.label')}
                                    aria-label={t('worksheet-result.up.label')}
                                    icon={<ArrowUpDouble size={16} />}
                                    onClick={() => pCallback({ event: 'LocUp' })}
                                    style={{ padding: '10px' }}
                                />
                                <Button
                                    size="xsm"
                                    variant="ghost"
                                    isToolTip
                                    toolTipContent={t('worksheet-result.down.label')}
                                    aria-label={t('worksheet-result.down.label')}
                                    icon={<ArrowUpDouble size={16} style={{ transform: 'rotate(180deg)' }} />}
                                    onClick={() => pCallback({ event: 'LocDown' })}
                                    style={{ padding: '10px' }}
                                />
                                {VerticalDivision()}
                                <Button
                                    size="xsm"
                                    variant="ghost"
                                    isToolTip
                                    toolTipContent={t('worksheet-result.add-up.label')}
                                    aria-label={t('worksheet-result.add-up.label')}
                                    icon={<InsertRowTop size={16} />}
                                    onClick={() => pCallback({ event: 'AddTop' })}
                                    style={{ padding: '10px' }}
                                />
                                <Button
                                    size="xsm"
                                    variant="ghost"
                                    isToolTip
                                    toolTipContent={t('worksheet-result.add-down.label')}
                                    aria-label={t('worksheet-result.add-down.label')}
                                    icon={<InsertRowTop size={16} style={{ transform: 'rotate(180deg)' }} />}
                                    onClick={() => pCallback({ event: 'AddBottom' })}
                                    style={{ padding: '10px' }}
                                />

                                {VerticalDivision()}
                                <Button
                                    size="xsm"
                                    variant="ghost"
                                    isToolTip
                                    toolTipContent={t('worksheet-result.delete.label')}
                                    aria-label={t('worksheet-result.delete.label')}
                                    icon={<Delete size={16} />}
                                    disabled={pCellCount <= 1}
                                    onClick={handleDelete}
                                    style={{ padding: '10px' }}
                                />
                            </Button.Group>
                        </div>
                        <div ref={resizeRef} className="editor" style={{ height: displayHeight }}>
                            <MonacoEditor
                                owner={props.owner}
                                pIsActiveTab={pIsActiveTab}
                                pText={sText}
                                pLang={sMonacoLanguage}
                                onChange={handleText}
                                onRunCode={handleRunCode}
                                onSelectLine={sMonacoLanguage === 'sql' ? handleSelectLine : () => {}}
                                onBlur={sMonacoLanguage === 'sql' ? handleEditorBlur : undefined}
                                setLineHeight={setMonacoLineHeight}
                            />
                        </div>
                    </div>
                    <div style={{ marginLeft: '24px', justifyContent: 'end' }}>
                        <Button
                            size="sm"
                            variant="secondary"
                            isToolTip
                            toolTipContent={t(!sCollapse ? 'worksheet-result.collapse.label' : 'worksheet-result.expand.label')}
                            aria-label={t(!sCollapse ? 'worksheet-result.collapse.label' : 'worksheet-result.expand.label')}
                            active={sCollapse}
                            icon={!sCollapse ? <HideOn size={18} /> : <HideOff size={18} style={{ transform: 'rotate(90deg)' }} />}
                            onClick={() => pCallback({ event: 'Edit', patch: { minimal: !sCollapse } })}
                        />
                    </div>
                </div>
                <DragHandle onMouseDown={initValue} onMouseMove={resize} onMouseUp={setHeight} style={{ visibility: sCollapse ? 'hidden' : 'visible' }} />
                {sShouldRenderResult && (
                    <div data-testid="result" style={{ display: 'flex', width: '100%', justifyContent: 'end', position: 'relative' }}>
                        {/* The result on its own: one that cannot be shown leaves the cell's editor in place, and the
                            next run shows its result afresh. */}
                        <ErrorBoundary
                            name={`wrk-result:${pData.id ?? pIdx}`}
                            variant="unit"
                            resetKeys={[sSelectedLang, sResultContentType, sSql, sSqlReason, sMarkdown, sShellResult, sTqlResultType, sTqlTextResult, sTqlVisualData, sTqlMarkdown, sTqlCsv]}
                        >
                            {Result()}
                        </ErrorBoundary>
                        <div style={{ margin: '1rem 0 1rem 24px' }}>
                            <Button size="sm" variant="secondary" isToolTip toolTipContent={t('worksheet-result.clear.label')} aria-label={t('worksheet-result.clear.label')} icon={<GrClearOption size={16} />} onClick={handleResultClear} />
                        </div>
                        {sProcessing && (
                            <div className="wrk-result-processed-wrap" style={{ display: 'flex', flexDirection: 'row' }}>
                                <span>{t('worksheet-result.processing.label')}</span>
                                <div style={{ marginLeft: '4px', display: 'flex', alignItems: 'center' }}>
                                    <Loader width="12px" height="12px" borderRadius="90%" />
                                </div>
                            </div>
                        )}
                    </div>
                )}
                {sShouldRenderResult && <div ref={sScrollSpyRef} style={{ height: '1px', width: '100%' }} />}
            </div>
            {sIsDeleteModal && (
                <ConfirmModal
                    pIsDarkMode
                    setIsOpen={setIsDeleteModal}
                    pCallback={() => pCallback({ event: 'Delete' })}
                    pContents={<div className="body-content">{t('worksheet-result.delete-confirm.body')}</div>}
                />
            )}
        </div>
    );
};
