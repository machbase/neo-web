import './ShowVisualization.scss';
import { useRef } from 'react';
import { getEcharts } from '@/plugin/echartsRuntime';
import { CheckObjectKey, E_VISUAL_LOAD_ID, PanelIdParser } from '@/utils/dashboardUtil';
import { ChartThemeBackgroundColor } from '@/utils/constants';
import { ChartTheme } from '@/type/eChart';
import { resolveCssColor } from '@/design-system/theme';

import { publicChartCode, useVisualizationAssets, type ExecuteVisualCode, type PreparedCode } from '@/components/dashboard/panelTypes/chartPipeline/useVisualizationAssets';
import { useVisualizationChart } from '@/components/dashboard/panelTypes/chartPipeline/useVisualizationChart';
import { useVisualizationMap } from '@/components/dashboard/panelTypes/chartPipeline/useVisualizationMap';

import { VisualizationResult } from '@/components/dashboard/VisualizationResult';

interface ShowChartProps {
    pData: any;
    pSeriesHost?: boolean;
    inline?: boolean;
    pLoopMode: boolean;
    pIsCenter?: boolean;
    pPanelType?: string;
    pPanelId?: string;
    pPanelRef?: any;
    pSize?: any;
    pTheme?: string;
    pChartOpt?: any;
    pTitle?: any;
    pOnChartReady?: () => void;
    pChartRequest?: number;
    pPreparedCode?: PreparedCode;
    pOnAssetsSettled?: () => void;
    pOnAssetsError?: (error: Error) => void;
    /** Told each time a chart was made: its values may still be on their way. */
    pOnChart?: (aChart: any) => void;
}

export const ShowVisualization = (props: ShowChartProps) => (
    <VisualizationResult {...props}>{onError => <Visualization {...props} onError={onError} />}</VisualizationResult>
);

const Visualization = (props: ShowChartProps & { onError: (error: Error) => void }) => {
    const {
        pData,
        pIsCenter,
        pLoopMode,
        pPanelType,
        pPanelId,
        pPanelRef,
        pSize,
        pTheme,
        pChartOpt,
        pTitle,
        pOnChart,
    } = props;
    // TQL charts render whatever theme the server resolved from the .tql's own theme(), exposed
    // as pData.theme. The dashboard must NOT force the panel-picker theme onto them (issue #1435):
    // ECharts binds a theme at init() only and custom themes aren't registered client-side, so a
    // forced theme silently mismatches (white axes/text over a forced dark background). Non-TQL
    // charts keep the existing panel-theme behavior. Inline pPanelType check avoids the TDZ on
    // GetIsTqlType (defined below).
    const sTheme =
        pPanelType === 'Tql chart'
            ? (pData?.theme ?? 'white')
            : pTheme
              ? pTheme
              : pData?.theme
                ? pData.theme
                : 'white';
    const wrapRef = useRef<HTMLDivElement>(null);
    const isMap = CheckObjectKey(pData, E_VISUAL_LOAD_ID.MAP);
    const drawMap = useVisualizationMap(isMap, pLoopMode && (pPanelType === 'Tql chart' || pPanelType === 'Geomap'), pPanelId, props.pChartRequest);
    const isTqlChart = !!pData?.chartID && (pPanelType === undefined || pPanelType === 'Tql chart');
    const drawChart = useVisualizationChart(isTqlChart ? 'tql' : props.pSeriesHost || pData?.chartID ? 'builtIn' : undefined, pLoopMode, pPanelRef, wrapRef, pPanelId, props.pSeriesHost ? props.pChartRequest : undefined);

    const GetVisualID = () =>
        CheckObjectKey(pData, E_VISUAL_LOAD_ID.CHART)
            ? E_VISUAL_LOAD_ID.CHART
            : E_VISUAL_LOAD_ID.MAP;
    const panel = () => pSize ? undefined : pPanelRef?.current;
    const GetPanelSize = () => {
        if (pSize) return { w: pSize.w + 'px', h: pSize.h + 'px' };
        const root = panel();
        if (root?.clientWidth && root.clientHeight) return { w: root.clientWidth + 'px', h: root.clientHeight + 'px' };
        return { w: pData.style?.width, h: pData.style?.height };
    };

    const GetIsTqlType = () => pPanelType && pPanelType === 'Tql chart';
    /** A chart in the dark theme on the page sits on the page's sheet (Home.scss sets the colour); elsewhere it keeps its own. */
    const GetDarkGround = () =>
        resolveCssColor(
            `var(--page-dark-chart-bg, ${ChartThemeBackgroundColor['dark']})`,
            ChartThemeBackgroundColor['dark'],
            wrapRef.current,
        );
    const applyGround = (element: HTMLElement) => {
        element.style.backgroundColor =
            sTheme === 'dark' ? GetDarkGround() : (ChartThemeBackgroundColor[sTheme as ChartTheme] ?? ChartThemeBackgroundColor.dark);
    };
    const CreateElement = (): HTMLDivElement => {
        const Element = props.pPreparedCode?.takeElement?.() ?? document.createElement('div');
        const sSize = GetPanelSize();
        Element.id = pData[GetVisualID()];
        Element.style.width = sSize.w;
        Element.style.height = sSize.h;
        Element.style.margin = pIsCenter ? 'auto' : 'initial';
        applyGround(Element);

        GetIsTqlType() &&
            Element.setAttribute('name', PanelIdParser(pPanelId) ?? pData[GetVisualID()]);

        return Element;
    };
    const AddRenderCompleteAttr = () => {
        pPanelRef?.current && pPanelRef.current.setAttribute('data-processed', true);
    };
    const OverrideChartTheme = (sDom: HTMLElement) => {
        const sEcharts = getEcharts();
        if (!sEcharts) return;
        const sExisting = sEcharts.getInstanceByDom(sDom);
        if (sExisting && !pLoopMode) {
            sExisting.dispose();
        }
        const sInstance = sEcharts.init(sDom, sTheme);
        if (sTheme === 'dark')
            sInstance.setOption({ backgroundColor: GetDarkGround() });
    };
    const EchartInstance = (domElement: any) => {
        const sEcharts = getEcharts();
        const sCommand = pLoopMode ? 'resize' : 'clear';
        const sSize = GetPanelSize();

        domElement.style.width = sSize.w;
        domElement.style.height = sSize.h;

        if (sCommand === 'clear')
            CheckObjectKey(pData, E_VISUAL_LOAD_ID.CHART) &&
                sEcharts?.getInstanceByDom(domElement)?.resize();

        if (CheckObjectKey(pData, E_VISUAL_LOAD_ID.CHART)) {
            const sChart = sEcharts?.getInstanceByDom(domElement) as any;
            sChart?.[sCommand]();
        }
    };
    const notifyChart = () => {
        if (!pOnChart || !CheckObjectKey(pData, E_VISUAL_LOAD_ID.CHART)) return;
        const sDom = (wrapRef.current?.firstElementChild ?? document.getElementById(pData[E_VISUAL_LOAD_ID.CHART])) as HTMLElement | null;
        const sChart = sDom ? getEcharts()?.getInstanceByDom(sDom) : undefined;
        if (sChart) pOnChart(sChart);
    };
    const paint = async (executeCode: ExecuteVisualCode, isCurrent: () => boolean) => {
        if (props.pPreparedCode?.mounted) {
            const element = wrapRef.current?.firstElementChild;
            if (element instanceof HTMLElement) applyGround(element);
            AddRenderCompleteAttr();
            props.pOnChartReady?.();
            notifyChart();
            return;
        }
        if (isMap && wrapRef.current) {
            const builtIn = pPanelType === 'Geomap';
            await drawMap(wrapRef.current, CreateElement, pData.geomapID, builtIn, builtIn ? pChartOpt?.useZoomControl : undefined, executeCode, isCurrent, panel(), props.pPreparedCode?.mapOptions);
            if (isCurrent()) {
                props.pPreparedCode?.release?.();
                AddRenderCompleteAttr();
            }
            return;
        }

        if (pData?.chartID && wrapRef.current) {
            await drawChart(wrapRef.current, CreateElement(), !!pPanelRef && props.pChartRequest !== undefined, pPanelId, (element, reused) => {
                if (isTqlChart || props.pPreparedCode?.takeElement) return;
                if (reused) EchartInstance(element);
                OverrideChartTheme(element);
            }, executeCode, isCurrent, panel(), props.pPreparedCode,
                !isTqlChart && pData.jsCodeAssets?.length ? props.pChartRequest : undefined);
            if (isCurrent()) props.pPreparedCode?.release?.();
        } else {
            await executeCode();
        }
        if (!isCurrent()) return;
        pPanelRef && AddRenderCompleteAttr();

        if (pData?.chartID) {
            props.pOnChartReady?.();
            notifyChart();
        }
    };

    useVisualizationAssets(props, paint, props.inline ? publicChartCode : undefined);

    return (
        <div className="tql-form" hidden={props.pSeriesHost && !pData}>
            {pPanelType === 'Text' && (
                <div className={'text-panel-value'} id={`${PanelIdParser(pPanelId)}-text`} data-testid="text-value" />
            )}
            {pPanelType === 'Geomap' && (
                <div
                    className={'geomap-panel-title'}
                    data-testid="geomap-title"
                    style={{
                        color: pTitle?.color && pTitle.color !== '' ? pTitle?.color : '#000000',
                    }}
                >
                    {pTitle?.title}
                </div>
            )}
            {pData &&
                pData?.cssAssets &&
                pData?.cssAssets?.map((cssAsset: string, idx: number) => {
                    return (
                        <link
                            key={`css-asset-${idx?.toString()}`}
                            rel="stylesheet"
                            href={cssAsset}
                        />
                    );
                })}
            {(props.pSeriesHost || CheckObjectKey(pData, E_VISUAL_LOAD_ID.CHART)) && (
                <div className="chart_container" ref={wrapRef} data-testid="chart-host" />
            )}
            {pData && CheckObjectKey(pData, E_VISUAL_LOAD_ID.MAP) && (
                <>
                    <style>
                        .leaflet-tile-pane
                        {`{-webkit-filter: grayscale(${pData?.style?.grayscale}%); filter: grayscale(${pData?.style?.grayscale}%);}`}
                    </style>
                    <div id="map_container" className="map_container" ref={wrapRef} data-testid="geomap-host" />
                </>
            )}
        </div>
    );
};
