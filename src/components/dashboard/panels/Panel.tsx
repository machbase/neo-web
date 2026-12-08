import { PanelMenuContext, PanelMenuStore } from '@/extensions/host/panelMenu';
import LineChart from './chart/LineChart';
import ExtensionPanel from './extension/ExtensionPanel';
import PanelHeader from './PanelHeader';
import './Panel.scss';
import { useState, useEffect, useId, useMemo } from 'react';
import { ChartThemeBackgroundColor, ChartThemeTextColor, DARK_CHART_THEMES } from '@/utils/constants';
import { ChartTheme } from '@/type/eChart';

const Panel = ({
    pLoopMode,
    pChartVariableId,
    pBoardInfo,
    pShowEditPanel,
    onPanelEdited,
    pType,
    pPanelInfo,
    pInsetDraging,
    pDragStat,
    pIsView,
    pIsPreview,
    pModifyState,
    pSetModifyState,
    pParentWidth,
    pIsHeader,
    pBoardTimeMinMax,
    pIsActiveTab,
    ownerBasePath = pBoardInfo?.path ? pBoardInfo.path + pBoardInfo.name : '',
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
    const isExtension = pPanelInfo.type === 'Extension';
    const sIsTql = pPanelInfo?.type === 'Tql chart';
    const [sResolvedTheme, setResolvedTheme] = useState<string | undefined>(sIsTql ? undefined : pPanelInfo.theme);
    useEffect(() => {
        if (!sIsTql && !isExtension) setResolvedTheme(pPanelInfo.theme);
    }, [pPanelInfo.theme, sIsTql, isExtension]);
    // A panel in a chart theme is drawn in it; one without (a text or TQL result, a TQL chart not yet
    // resolved) is content on the board — not see-through to the dashboard's canvas behind the panels.
    const theme = (isExtension ? pPanelInfo.theme : sResolvedTheme) as ChartTheme | undefined;
    const background = theme ? ChartThemeBackgroundColor[theme] : undefined;
    const surface = pIsPreview ? 'preview' : pIsView ? 'standalone' : 'main';
    const menu = useMemo(() => isExtension && surface !== 'preview' ? new PanelMenuStore(surface) : null, [isExtension, surface]);
    const content = (
        <div className={`panel-wrap${theme && DARK_CHART_THEMES.has(theme) ? ' neo-dark-island' : ''}`} data-testid="wrap" style={{
            backgroundColor: background ?? 'var(--neo-bg-secondary, #252525)',
            color: isExtension && theme ? ChartThemeTextColor[theme] : undefined,
        }}>
            <PanelHeader
                zoomEnabled={zoomEnabled ?? pPanelInfo.chartOptions?.useZoomControl}
                onToggleZoom={pPanelInfo.type === 'Geomap' ? toggleZoom : undefined}
                pRefreshCycleId={sRefreshCycleId}
                pRefreshCount={sRefreshCount}
                pSetRefreshCount={setRefreshCount}
                onPanelEdited={onPanelEdited}
                pShowEditPanel={pShowEditPanel}
                pType={pType}
                pBoardId={pBoardInfo?.id}
                pBoardInfo={pPanelInfo.type === 'Extension' ? undefined : pBoardInfo}
                pPanelInfo={pPanelInfo}
                pIsView={pIsView}
                pIsHeader={pIsHeader}
                pResolvedTheme={theme}
            />
            {pPanelInfo ? (
                pPanelInfo.type === 'Extension' ? (
                    <div
                        className={`extension-panel-body${
                            pIsHeader
                                ? ' extension-panel-body--below-header'
                                : !pIsView && !pIsPreview && pType === undefined
                                  ? ' extension-panel-body--with-toolbar'
                                  : ''
                        }`}
                    >
                        <ExtensionPanel board={pBoardInfo} panel={pPanelInfo} surface={surface} />
                    </div>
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
                    />
                )
            ) : null}
        </div>
    );
    return <PanelMenuContext.Provider value={menu}>{content}</PanelMenuContext.Provider>;
};
export default Panel;
