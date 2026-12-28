import { chartMessage } from './chartMessage';
import { useTranslation } from 'react-i18next';
import { chartRequestOptions, geomapRequestId, type RefreshMode } from '@/components/dashboard/panelTypes/chartPipeline/chartRender';
import { LineChartSink } from './LineChartSink';
import { useChartRefresh, type ChartFetchOptions } from '@/components/dashboard/panelTypes/chartPipeline/useChartRefresh';
import { useChartResult } from '@/components/dashboard/panelTypes/chartPipeline/useChartResult';
import { useChartRequest, type ChartRequestCheck } from '@/components/dashboard/panelTypes/chartPipeline/useChartRequest';
import { usePanelRollup } from '@/dashboardRuntime/boardStartup';
import { useChartTime } from '@/dashboardRuntime/useChartTime';
import '../../panels/chart/LineChart.scss';
import { panelSeries } from './project';
import { decodeFormatterFunction, PanelIdParser, setUnitTime } from '@/utils/dashboardUtil';
import { isNumericBaseTimeBlock } from '@/utils/timeFieldColumns';
import { createBlockBaseMinMaxFetcher } from '@/utils/dashboardBaseMinMax';
import { isDistanceAnchorEdge, isDistanceEdgeSet, resolveDistanceEdge } from '@/utils/distanceRange';
import { useMemo, useRef, useState } from 'react';
import { DashboardChartCodeParser } from '@/utils/DashboardChartCodeParser';
import { DashboardChartOptionParser } from '@/utils/DashboardChartOptionParser';
import { useRecoilValue } from 'recoil';
import { gRollupTableList } from '@/recoil/rollupTablesAtom';
import { ChartThemeTextColor, GRID_LAYOUT_COLS, GRID_LAYOUT_ROW_HEIGHT } from '@/utils/constants';
import { chartTypeConverter } from '@/utils/eChartHelper';
import { usesDataTimeRange } from '@/utils/bgnEndTimeRange';
import { defaultTimeBounds, isRelativeRangeEdge, timeMinMaxConverter } from '@/utils/bgnEndTimeRange';
import { getPanelTimeMinMaxSource, hasResolvedTimeRange } from '@/utils/dashboardTimeMinMax';
import { convertDashboardMinMaxRows } from '@/utils/dashboardBlockColumns';
import { ShowVisualization } from '@/components/tql/ShowVisualization';
import { DetermineTqlResultType, E_TQL_SCR, TqlResType } from '@/utils/TQL/TqlResParser';
import { resolveDistanceFilters, resolvePanelInterval, resolvePanelStructure } from '@/utils/dashboardExport';
import { getChartRequestFailureDetails } from '@/utils/fileRequestResult';

const PanelQueryController = ({
    env, rollupAtom = gRollupTableList, Markdown, project, mapSeries, script,
    pIsActiveTab,
    ownerBasePath,
    mapRenderSuffix = '',
    zoomEnabled,
    pLoopMode,
    pChartVariableId,
    pPanelInfo: input,
    pType,
    pInsetDraging,
    pDragStat,
    pModifyState,
    pSetModifyState,
    pParentWidth,
    pIsHeader,
    pBoardTimeMinMax,
    pBoardInfo,
    pOnResolveTheme,
    onQuerySuccess,
    pAdjustOption,
    pOnChart,
}: any) => {
    const { t } = useTranslation();
    const { getTqlScripts, getTqlChart, fetchBlockTimeMinMax } = env;
    const fetchBlockBaseMinMax = createBlockBaseMinMaxFetcher(fetchBlockTimeMinMax);
    const isPublic = env.surface === 'public';
    const variables = pBoardInfo?.dashboard?.variables;
    const pPanelInfo = useMemo(() => resolvePanelStructure(input, variables), [input, variables]);
    const panelId = pChartVariableId + '-' + pPanelInfo.id;
    const renderId = pPanelInfo.type === 'Geomap' ? panelId + mapRenderSuffix : panelId;
    const modifyingThisPanel = pModifyState?.state && pModifyState.id === PanelIdParser(panelId);
    const ChartRef = useRef<HTMLDivElement>(null);
    const { range: groupRange, onChartReady } = useChartTime(pPanelInfo.id, ChartRef, pPanelInfo.type !== 'Tql chart' && isNumericBaseTimeBlock(pPanelInfo.blockList?.[0]));
    const result = useChartResult(ChartRef, script ? pOnResolveTheme : undefined, isPublic ? 'inline' : 'native', groupRange);
    const { visual, sink, clear, accept, fail, onError: onChartError } = result;
    const errorMessage = chartMessage(result.error, t);
    const sIsError = !!result.error;
    const rollup = usePanelRollup(pPanelInfo, useRecoilValue(rollupAtom));
    const sRollupTableList = rollup.snapshot;
    const keys = pBoardInfo?.dashboard?.variables?.map((item: any) => item.key);
    const [sGeomapTitle, setGeomapTitle] = useState<string | undefined>(undefined);
    let sRefClientWidth = 0;
    let sRefClientHeight = 0;

    /**
     * `selfRefresh` marks a run driven by *this panel's* own refresh timer rather than by the board.
     * It matters because the board's window is only re-resolved when the board ticks: between those
     * ticks `pBoardTimeMinMax` is a frozen snapshot, so a panel on its own interval would re-query the
     * very same seconds every time — a refresh that fetches yesterday's window forever.
     */
    const fetchChart = async (isCurrent: ChartRequestCheck, request: number, signal: AbortSignal, mode: RefreshMode, options: ChartFetchOptions = {}) => {
        const response = { request, signal, mode, isCurrent };
        const { width, selfRefresh, forceRefresh } = options;
        if (ChartRef.current && ChartRef.current.clientWidth !== 0 && !width) {
            sRefClientWidth = ChartRef.current.clientWidth;
        }
        if (ChartRef.current && ChartRef.current.clientHeight !== 0 && !width) {
            sRefClientHeight = ChartRef.current.clientHeight;
        }
        // width, height when display none
        if (sRefClientWidth === 0) sRefClientWidth = Math.floor(pParentWidth / GRID_LAYOUT_COLS) * pPanelInfo.w - 10;
        if (sRefClientHeight === 0) sRefClientHeight = (GRID_LAYOUT_ROW_HEIGHT + 10) * (pPanelInfo.h - 1) - (pIsHeader ? 5 : -25);

        if (!range.query) return;
        if (modifyingThisPanel) {
            // Consume this Apply before waiting so a second click can start a new request.
            pSetModifyState((current: typeof pModifyState) => current === pModifyState ? { id: '', state: false } : current);
        }
        let sStartTime: number;
        let sEndTime: number;
        if (range.axis === 'distance') {
            const { start, end } = range.query;
            const needsExtent = !isDistanceEdgeSet(start) || !isDistanceEdgeSet(end) || isDistanceAnchorEdge(start) || isDistanceAnchorEdge(end);
            const extent = needsExtent ? await fetchBlockBaseMinMax(resolveDistanceFilters(pPanelInfo.blockList?.[0], variables), keys) : undefined;
            const from = resolveDistanceEdge(start, extent) ?? extent?.min;
            const to = resolveDistanceEdge(end, extent) ?? extent?.max;
            if (from === undefined || to === undefined) return;
            sStartTime = from;
            sEndTime = to;
        } else {
            const board = pBoardInfo?.dashboard?.timeRange;
            const relative = selfRefresh && range.source === 'board' && (isRelativeRangeEdge(board?.start) || isRelativeRangeEdge(board?.end));
            const window = relative ? board : range.query;
            const raw = usesDataTimeRange(window) ? await fetchTableTimeMinMax() : undefined;
            const bounds = timeMinMaxConverter(window.start, window.end, raw);
            sStartTime = bounds?.min ?? setUnitTime(window.start);
            sEndTime = bounds?.max ?? setUnitTime(window.end);
        }

        if (!isCurrent()) return;

        const sIntervalInfo = resolvePanelInterval(pPanelInfo, sStartTime, sEndTime, sRefClientWidth, range.axis === 'distance');
        if (script) {
            if (forceRefresh && visual) clear();

            // The resolved window also drives the interval. Re-reading board
            // expressions here would lose both precision and the data anchor.
            const sTqlTimeRange = { start: sStartTime, end: sEndTime, exactMilliseconds: true };
            const sResult: any = await getTqlScripts(script(pPanelInfo.tqlInfo, sTqlTimeRange, sIntervalInfo, pBoardInfo.dashboard.variables), signal);
            const { parsedStatus, parsedType, parsedData } = DetermineTqlResultType(E_TQL_SCR.DSH, { status: sResult?.status, headers: sResult?.headers, data: sResult?.data, text: sResult?.request?.response });

            if (!parsedStatus) {
                if (!isCurrent('failure')) return;
                fail(sResult?.diagnostic ?? { reason: parsedData });
                return;
            }
            if (!(await accept({ ...response, data: parsedData, type: parsedType }))) return;
        } else {
            if (sink) clear();
            if (!hasResolvedTimeRange(sStartTime, sEndTime)) {
                return;
            }
            // Skip query when blockList is empty (e.g., externally created panel with no data blocks)
            if (!isPublic && !pPanelInfo.blockList?.length) {
                clear();
                return;
            }
            const queryRange = { start: sStartTime, end: sEndTime, ...(range.axis === 'time' && groupRange && { exactMilliseconds: true }) };
            const queryTime = { ...queryRange, axis: range.axis, interval: sIntervalInfo };
            let projection;
            try {
                projection = panelSeries(input, sRollupTableList, queryTime, PanelIdParser(renderId), project, variables);
            } catch (error) {
                fail({ kind: 'query', reason: error instanceof Error ? error.message : String(error) });
                return;
            }
            const { queries: sParsedQuery, aliases: sAliasList, injection: sInjectionSrc, slots } = projection;

            // A chart option the parsers cannot turn into a chart (a value the option JSON or chart
            // script cannot hold) ends this run with the reason on the panel. Thrown past here, it
            // left the panel on "Loading..." for good and kept auto refresh from ever retrying (#1561).
            let sParsedChartOption: any;
            let sParsedChartCode: any;
            try {
                sParsedChartOption = DashboardChartOptionParser(projection.panel, sAliasList, { startTime: sStartTime, endTime: sEndTime }, env);
                if (pAdjustOption) sParsedChartOption = pAdjustOption(sParsedChartOption);
                sParsedChartCode = DashboardChartCodeParser(
                    projection.panel.chartOptions,
                    chartTypeConverter(pPanelInfo.type),
                    sParsedQuery,
                    pPanelInfo.version,
                    false,
                    PanelIdParser(pChartVariableId + '-' + pPanelInfo.id),
                    projection.panel.yAxisOptions,
                    request
                );
            } catch (aError) {
                fail({ kind: 'options', reason: aError instanceof Error ? aError.message : String(aError) });
                return;
            }

            let sResult: any = undefined;

            if (mapSeries) {
                setGeomapTitle(projection.panel.title ?? '');
                const { columns, sql, colors, shapes, radii } = mapSeries(pPanelInfo.chartOptions, slots);
                const sGeomapTql = `SCRIPT("js", {
                        var shapeList = ${JSON.stringify(shapes)};
                        var radiusList = ${JSON.stringify(radii)};
                        var colorList = ${JSON.stringify(colors)};
                        var columnIdxList = ${JSON.stringify(columns)};
                        var queryList = ${JSON.stringify(sql)};
                        ${sParsedChartCode}
                    })
                    GEOMAP(
                        geomapID('${geomapRequestId(request)}'),
                        size('${sRefClientWidth}px','${sRefClientHeight}px')
                    )`;

                sResult = await getTqlChart(sGeomapTql, signal);
            } else {
                const tql = `${sInjectionSrc}
                     CHART(
                        ${chartRequestOptions(request)},
                        ${pPanelInfo.plg ? `plugins('${pPanelInfo.plg}'),` : ''}
                        theme('${pPanelInfo.theme}'),
                        size('${sRefClientWidth}px','${sRefClientHeight}px'),
                        chartOption(${decodeFormatterFunction(JSON.stringify(sParsedChartOption))}),
                        chartJSCode(${sParsedChartCode})
                    )`;

                sResult = await getTqlChart(tql, signal);
            }

            const sFailure = getChartRequestFailureDetails(sResult);
            if (!sFailure) {
                // Capture this query's window. A failed or superseded draw must
                // never publish it. The painted interval belongs to these exact endpoints.
                const onPaint = env.surface === 'preview' ? undefined : () => onQuerySuccess?.({ start: sStartTime, end: sEndTime, interval: sIntervalInfo });
                if (!(await accept({ ...response, data: sResult.data, type: mapSeries ? TqlResType.VISUAL : undefined, onPaint }))) return;
            } else {
                if (!isCurrent('failure')) return;
                fail(sResult?.diagnostic ?? (sFailure.fallbackUsed ? { kind: 'load-failed', reason: sFailure.reason } : { reason: sFailure.reason }));
            }
        }
    };
    const preview = pType === 'create' || pType === 'edit';
    const visible = pIsActiveTab || preview;
    const { loading: sIsLoading, start } = useChartRequest(ChartRef, groupRange, visible, fetchChart, onChartError);
    const range = useChartRefresh({
        panel: pPanelInfo, dashboard: pBoardInfo?.dashboard, bounds: pBoardTimeMinMax, group: groupRange,
        rollup, visible, variableId: pChartVariableId, start, error: sIsError, header: pIsHeader,
        parentWidth: pParentWidth, nonVisual: result.nonVisual,
        preview, isPublic, dragging: pDragStat || pInsetDraging, modifying: modifyingThisPanel,
    });
    const fetchTableTimeMinMax = async (): Promise<{ min: number; max: number }> => {
        const source = getPanelTimeMinMaxSource(pPanelInfo, pBoardInfo?.dashboard?.panels, pPanelInfo.id, keys);
        if (!source) return defaultTimeBounds();
        const rows = await fetchBlockTimeMinMax(source.block, source.names);
        return convertDashboardMinMaxRows(rows, source.block) ?? defaultTimeBounds();
    };

    const generated = !script && !mapSeries;
    return (
        <div
            ref={ChartRef}
            id={pPanelInfo.type === 'Geomap' && mapRenderSuffix ? PanelIdParser(panelId) : undefined}
            className={`chart-form ${sIsError ? 'chart-message-error' : 'chart-message-success'} ${!pIsHeader ? 'chart-non-header' : ''}`}
            data-testid="chart"
            style={{ color: sink?.data ? ChartThemeTextColor[pPanelInfo.theme as keyof typeof ChartThemeTextColor] : undefined }}
        >
            {rollup.state?.kind === 'failed' && (
                <div role="alert" data-testid="rollup-error">
                    {rollup.state.reason}
                    <button type="button" onClick={() => void rollup.retry?.()}>{t('extension-ui.retry.label')}</button>
                </div>
            )}
            {(sIsLoading || rollup.state?.kind === 'loading') && !visual ? <div className={sink ? 'loading chart-message-success' : 'loading'} data-testid="chart-loading">{t('viewer-controls.loading.label')}</div> : null}
            {rollup.ready && !sIsLoading && sIsError && errorMessage ? <div data-testid="chart-error">{errorMessage}</div> : null}
            {rollup.ready && !sIsLoading && !sIsError && !visual && !sink?.data ? <div data-testid="chart-message">{t('line-chart.query-required.error')}</div> : null}
            {visual || generated ? (
                <ShowVisualization
                    pSeriesHost={generated}
                    inline={isPublic}
                    pLoopMode={pLoopMode}
                    pOnChartReady={() => {
                        visual?.onPaint?.();
                        onChartReady?.();
                    }}
                    pOnChart={pOnChart}
                    pChartRequest={visual?.request}
                    pPreparedCode={visual?.prepared}
                    pOnAssetsSettled={visual?.finish}
                    pOnAssetsError={onChartError}
                    pData={visual?.data}
                    pPanelType={pPanelInfo.type}
                    pPanelId={renderId}
                    pPanelRef={ChartRef}
                    pTheme={pPanelInfo.theme}
                    pChartOpt={zoomEnabled === undefined ? pPanelInfo.chartOptions : { ...pPanelInfo.chartOptions, useZoomControl: zoomEnabled }}
                    pTitle={{ title: pPanelInfo.type === 'Geomap' ? sGeomapTitle ?? pPanelInfo?.title : pPanelInfo?.title, color: pPanelInfo?.titleColor }}
                />
            ) : null}
            {sink?.data ? (
                <LineChartSink
                    key={sink.request}
                    sink={sink}
                    Markdown={Markdown}
                    active={pIsActiveTab}
                    ownerBasePath={ownerBasePath}
                />
            ) : null}
        </div>
    );
};

export default PanelQueryController;
