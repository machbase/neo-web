import LineChart from './chart/LineChart';
import VideoPanel from './video/VideoPanel';
import PanelHeader from './PanelHeader';
import './Panel.scss';
import { useState, useRef, useEffect, useId } from 'react';
import { ChartThemeBackgroundColor, DARK_CHART_THEMES } from '@/utils/constants';
import { ChartTheme } from '@/type/eChart';

const Panel = ({
    pLoopMode,
    pChartVariableId,
    pBoardInfo,
    pShowEditPanel,
    pType,
    pPanelInfo,
    pInsetDraging,
    pDragStat,
    pIsView,
    pModifyState,
    pSetModifyState,
    pParentWidth,
    pIsHeader,
    pBoardTimeMinMax,
    pIsActiveTab,
    ownerBasePath = pBoardInfo?.path ? pBoardInfo.path + pBoardInfo.name : '',
    pAdjustOption,
    pOnChart,
}: any) => {
    // Map scripts address both a DOM node and a window property by ID. A new
    // render must own both, even if a previous script is still downloading.
    const mapScope = useId().replaceAll(':', '');
    const [{ zoomEnabled, zoomRenderSeq }, setZoom] = useState<{ zoomEnabled?: boolean; zoomRenderSeq: number }>({ zoomRenderSeq: 0 });
    const toggleZoom = () => setZoom(previous => ({
        zoomEnabled: !(previous.zoomEnabled ?? pPanelInfo.chartOptions.useZoomControl),
        zoomRenderSeq: previous.zoomRenderSeq + 1,
    }));
    const [sRefreshCount, setRefreshCount] = useState<number>(0);
    // Bumped by the chart every time its own refresh timer fires. The header's countdown ring restarts
    // on it, so the animation is anchored to the real fetch instead of free-running from mount: a CSS
    // animation of exactly N seconds and a timer that re-arms N seconds *after each callback* drift
    // apart by the query duration, every cycle, until the ring is visibly out of step.
    const [sRefreshCycleId, setRefreshCycleId] = useState<number>(0);
    // The theme the chart is actually rendered with, used to paint the panel chrome. For TQL charts
    // the panel theme is vestigial (owned by the .tql), so we seed it as undetermined — never the
    // hardcoded 'dark' default — and let LineChart lift the server-resolved theme (issue #1435).
    // Non-TQL charts keep their explicit panel theme and reflect edits immediately.
    const sIsTql = pPanelInfo?.type === 'Tql chart';
    const [sResolvedTheme, setResolvedTheme] = useState<string | undefined>(sIsTql ? undefined : pPanelInfo.theme);
    useEffect(() => {
        if (!sIsTql) setResolvedTheme(pPanelInfo.theme);
    }, [pPanelInfo.theme, sIsTql]);
    // Ref for VideoPanel to access fullscreen toggle
    const videoPanelRef = useRef<any>(null);

    const handleVideoFullscreen = () => {
        if (videoPanelRef.current && videoPanelRef.current.toggleFullscreen) {
            videoPanelRef.current.toggleFullscreen();
        }
    };

    // A panel in a chart theme is drawn in it; one without (a text or TQL result, a TQL chart not yet
    // resolved) is content on the board — not see-through to the dashboard's canvas behind the panels.
    return (
        <div className={`panel-wrap${sResolvedTheme && DARK_CHART_THEMES.has(sResolvedTheme) ? ' neo-dark-island' : ''}`} data-testid="wrap" style={{ backgroundColor: sResolvedTheme ? ChartThemeBackgroundColor[sResolvedTheme as ChartTheme] : 'var(--neo-bg-secondary, #252525)' }} data-chart-theme={sResolvedTheme}>
            <PanelHeader
                zoomEnabled={zoomEnabled ?? pPanelInfo.chartOptions?.useZoomControl}
                onToggleZoom={toggleZoom}
                pRefreshCycleId={sRefreshCycleId}
                pRefreshCount={sRefreshCount}
                pSetRefreshCount={setRefreshCount}
                pShowEditPanel={pShowEditPanel}
                pType={pType}
                pBoardInfo={pBoardInfo}
                pPanelInfo={pPanelInfo}
                pIsView={pIsView}
                pIsHeader={pIsHeader}
                pOnFullscreen={handleVideoFullscreen}
                pResolvedTheme={sResolvedTheme}
            />
            {pPanelInfo ? (
                pPanelInfo?.type === 'Video' ? (
                    <VideoPanel
                        pLoopMode={pLoopMode}
                        pType={pType}
                        pIsActiveTab={pIsActiveTab}
                        pChartVariableId={pChartVariableId}
                        ref={videoPanelRef}
                        pPanelInfo={pPanelInfo}
                        pBoardInfo={pBoardInfo}
                        pBoardTimeMinMax={pBoardTimeMinMax}
                        pParentWidth={pParentWidth}
                        pIsHeader={pIsHeader}
                    />
                ) : (
                    <LineChart
                        key={zoomRenderSeq}
                        mapRenderSuffix={`-${mapScope}-${zoomRenderSeq}`}
                        zoomEnabled={zoomEnabled}
                        ownerBasePath={ownerBasePath}
                        pLoopMode={pLoopMode}
                        pDragStat={pDragStat}
                        pInsetDraging={pInsetDraging}
                        pBoardInfo={pBoardInfo}
                        pType={pType}
                        pPanelInfo={pPanelInfo}
                        pModifyState={pModifyState}
                        pSetModifyState={pSetModifyState}
                        pParentWidth={pParentWidth}
                        pIsHeader={pIsHeader}
                        pChartVariableId={pChartVariableId}
                        pIsView={pIsView}
                        pBoardTimeMinMax={pBoardTimeMinMax}
                        pIsActiveTab={pIsActiveTab}
                        pOnResolveTheme={setResolvedTheme}
                        pOnRefreshTick={() => setRefreshCycleId((aId) => aId + 1)}
                        pAdjustOption={pAdjustOption}
                        pOnChart={pOnChart}
                    />
                )
            ) : null}
        </div>
    );
};
export default Panel;
