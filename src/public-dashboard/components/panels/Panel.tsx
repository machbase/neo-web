import { PanelMenuContext, PanelMenuStore } from '@/extensions/host/panelMenu';
import './Panel.scss';
import { ReadOnlyPanelMenu } from '@/components/dashboard/panels/PanelMenuItems';
import ExtensionPanel from '@/components/dashboard/panels/extension/ExtensionPanel';
import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { refreshTimeLabel } from '@/i18n/refreshOptions';
import LineChart from './chart/LineChart';
import PanelHeader from './PanelHeader';
import { ChartThemeBackgroundColor, DARK_CHART_THEMES, ChartThemeTextColor } from '../../utils/constants';
import { ChartTheme } from '../../type/eChart';
import AutoRefreshControl from '@/components/dashboard/AutoRefreshControl';

const Panel = ({ ownerBasePath, pLoopMode, pChartVariableId, pBoardInfo, pPanelInfo, pParentWidth, pIsHeader, pBoardTimeMinMax, pIsActiveTab, pOnChangePanelRefresh }: any) => {
    // Match panel chrome to the theme the chart actually renders (issue #1435). TQL charts own their
    // theme in the .tql, so seed the chrome as undetermined (never the hardcoded 'dark' default) and
    // let LineChart lift the server-resolved theme. Non-TQL keep their explicit panel theme.
    const isExtension = pPanelInfo.type === 'Extension';
    const sIsTql = pPanelInfo?.type === 'Tql chart';
    const { t } = useTranslation();
    const [sResolvedTheme, setResolvedTheme] = useState<string | undefined>(sIsTql ? undefined : pPanelInfo.theme);
    // Bumped by the chart on each of its own refresh ticks, so the header's countdown ring is anchored
    // to the real fetch rather than free-running from mount (mirrors the editor's Panel).
    const [sRefreshCycleId, setRefreshCycleId] = useState<number>(0);
    useEffect(() => {
        if (!sIsTql && !isExtension) setResolvedTheme(pPanelInfo.theme);
    }, [pPanelInfo.theme, sIsTql, isExtension]);
    const theme = (isExtension ? pPanelInfo.theme : sResolvedTheme) as ChartTheme | undefined;
    const background = theme ? ChartThemeBackgroundColor[theme] : undefined;
    const childBoard = typeof pPanelInfo?.childBoard === 'string' ? pPanelInfo.childBoard : '';
    const menu = useMemo(() => isExtension ? new PanelMenuStore('public') : null, [isExtension]);
    const content = (
        <div className={`panel-wrap${theme && DARK_CHART_THEMES.has(theme) ? ' neo-dark-island' : ''}`} style={{
            backgroundColor: background ?? (isExtension ? 'var(--neo-bg-secondary, #252525)' : 'transparent'),
            color: isExtension && theme ? ChartThemeTextColor[theme] : undefined,
        }}>
            <ReadOnlyPanelMenu surface="public" childBoard={childBoard} color={ChartThemeTextColor[(theme ?? pPanelInfo.theme) as ChartTheme]} />
            {/* The panel's own refresh interval, in the same countdown ring the board header uses, and
                only on panels that are actually refreshing. It sits in an overlay rather than in
                PanelHeader because this view renders panels with the header off (`pIsHeader={false}`),
                so nothing inside it is ever on screen. A Geomap honours the interval only with its own
                useAutoRefresh on, so there it is not drawn either. */}
            {pPanelInfo.type !== 'Extension' && (pPanelInfo?.timeRange?.refresh ?? 'Off') !== 'Off' && (pPanelInfo?.type !== 'Geomap' || !!pPanelInfo?.chartOptions?.useAutoRefresh) && (
                <div className="public-panel-refresh">
                    <AutoRefreshControl
                        pValue={pPanelInfo?.timeRange?.refresh ?? 'Off'}
                        pOnChange={(aRefresh: string) => pOnChangePanelRefresh?.(pPanelInfo.id, aRefresh)}
                        pCompact
                        pInk={ChartThemeTextColor[(sResolvedTheme ?? pPanelInfo.theme) as ChartTheme]}
                        pCycleId={sRefreshCycleId}
                        pTitle={t('panel-menu.auto-refresh.label', { value: refreshTimeLabel(pPanelInfo?.timeRange?.refresh ?? 'Off', t) })}
                    />
                </div>
            )}
            <PanelHeader pPanelInfo={pPanelInfo} pIsHeader={pIsHeader} pResolvedTheme={theme} />
            {pPanelInfo ? (
                pPanelInfo.type === 'Extension' ? (
                    <div className={pIsHeader ? 'extension-panel-body extension-panel-body--below-header' : 'extension-panel-body'}>
                        <ExtensionPanel board={pBoardInfo} panel={pPanelInfo} surface="public" />
                    </div>
                ) : (
                    <LineChart
                        ownerBasePath={ownerBasePath}
                        pLoopMode={pLoopMode}
                        pBoardInfo={pBoardInfo}
                        pPanelInfo={pPanelInfo}
                        pParentWidth={pParentWidth}
                        pIsHeader={pIsHeader}
                        pChartVariableId={pChartVariableId}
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
