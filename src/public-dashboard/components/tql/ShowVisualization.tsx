import './ShowVisualization.scss';
import { useRef } from 'react';
import { getEcharts } from '../../../plugin/echartsRuntime';
import { CheckObjectKey, E_VISUAL_LOAD_ID, PanelIdParser } from '../../utils/dashboardUtil';

import { useVisualizationAssets, type ExecuteVisualCode } from '@/components/dashboard/useVisualizationAssets';
import { useVisualizationChart } from '@/components/dashboard/useVisualizationChart';
import { useVisualizationMap } from '@/components/dashboard/useVisualizationMap';

import { VisualizationResult } from '@/components/dashboard/VisualizationResult';

interface ShowChartProps {
    pData: any;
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
    pOnAssetsSettled?: () => void;
    pOnAssetsError?: (error: Error) => void;
}

export const ShowVisualization = (props: ShowChartProps) => (
    <VisualizationResult {...props}>{onError => <Visualization {...props} onError={onError} />}</VisualizationResult>
);

const Visualization = (props: ShowChartProps & { onError: (error: Error) => void }) => {
    const { pData, pIsCenter, pLoopMode, pPanelType, pPanelId, pPanelRef, pSize, pTheme, pChartOpt, pTitle } = props;
    const sTheme = pData?.theme ? pData.theme : 'dark';
    const wrapRef = useRef<HTMLDivElement>(null);
    const isMap = CheckObjectKey(pData, E_VISUAL_LOAD_ID.MAP);
    const drawMap = useVisualizationMap(isMap);
    const isTqlChart = !!pData?.chartID && (pPanelType === undefined || pPanelType === 'Tql chart');
    const drawChart = useVisualizationChart(isTqlChart ? 'tql' : pData?.chartID ? 'builtIn' : undefined);

    const GetVisualID = () => (CheckObjectKey(pData, E_VISUAL_LOAD_ID.CHART) ? E_VISUAL_LOAD_ID.CHART : E_VISUAL_LOAD_ID.MAP);
    const panel = () => pSize ? undefined : pPanelRef?.current;
    const GetPanelSize = () => {
        if (pSize) return { w: pSize.w + 'px', h: pSize.h + 'px' };
        const root = panel();
        if (root?.clientWidth && root.clientHeight) return { w: root.clientWidth + 'px', h: root.clientHeight + 'px' };
        return { w: pData.style?.width, h: pData.style?.height };
    };

    const GetIsTqlType = () => pPanelType && pPanelType === 'Tql chart';
    const CreateElement = (): HTMLDivElement => {
        const Element = document.createElement('div');
        const sSize = GetPanelSize();
        Element.id = pData[GetVisualID()];
        Element.style.width = sSize.w;
        Element.style.height = sSize.h;
        Element.style.margin = pIsCenter ? 'auto' : 'initial';
        Element.style.backgroundColor = sTheme === 'dark' ? '#252525' : '#FFF';

        GetIsTqlType() && Element.setAttribute('name', PanelIdParser(pPanelId) ?? pData[GetVisualID()]);

        return Element;
    };
    const AddRenderCompleteAttr = () => {
        pPanelRef?.current && pPanelRef.current.setAttribute('data-processed', true);
    };
    const OverrideChartTheme = (element: HTMLElement) => getEcharts()?.init(element, pTheme ?? 'white');
    const EchartInstance = (domElement: any) => {
        const sCommand = pLoopMode ? 'resize' : 'clear';
        const sSize = GetPanelSize();

        domElement.style.width = sSize.w;
        domElement.style.height = sSize.h;

        if (sCommand === 'clear') CheckObjectKey(pData, E_VISUAL_LOAD_ID.CHART) && getEcharts()?.getInstanceByDom(domElement)?.resize();

        if (CheckObjectKey(pData, E_VISUAL_LOAD_ID.CHART)) {
            const sChart = getEcharts()?.getInstanceByDom(domElement) as any;
            sChart?.[sCommand]();
        }
    };
    const paint = async (executeCode: ExecuteVisualCode, isCurrent: () => boolean) => {
        if (isMap && wrapRef.current) {
            const builtIn = pPanelType === 'Geomap';
            await drawMap(wrapRef.current, CreateElement, pData.geomapID, builtIn, builtIn ? pChartOpt?.useZoomControl : undefined, executeCode, isCurrent, panel());
            if (isCurrent()) AddRenderCompleteAttr();
            return;
        }

        if (pData?.chartID && wrapRef.current) {
            await drawChart(wrapRef.current, CreateElement(), !!pPanelRef && props.pChartRequest !== undefined, pPanelId, (element, reused) => {
                if (isTqlChart) return;
                if (reused) EchartInstance(element);
                OverrideChartTheme(element);
            }, executeCode, isCurrent, panel());
        } else {
            await executeCode();
        }
        if (!isCurrent()) return;
        pPanelRef && AddRenderCompleteAttr();

        if (pData?.chartID) props.pOnChartReady?.();
    };

    useVisualizationAssets(pData, pPanelType, pPanelRef, props.pChartRequest, paint, props.pOnAssetsSettled,
        source => source.replace(/["'][^"']*\/web\/api\/tql["']/g, `"${window.location.origin}/db/tql"`), props.onError);

    return (
        <div className="tql-form">
            {pPanelType === 'Text' && <div className={'text-panel-value'} id={`${PanelIdParser(pPanelId)}-text`} data-testid="text-value" />}
            {pPanelType === 'Geomap' && (
                <div className={'geomap-panel-title'} style={{ color: pTitle?.color && pTitle.color !== '' ? pTitle?.color : '#000000' }}>
                    {pTitle?.title}
                </div>
            )}
            {pData &&
                pData?.cssAssets &&
                pData?.cssAssets?.map((cssAsset: string, idx: number) => {
                    return <link key={`css-asset-${idx?.toString()}`} rel="stylesheet" href={cssAsset} />;
                })}
            {pData && CheckObjectKey(pData, E_VISUAL_LOAD_ID.CHART) && <div className="chart_container" ref={wrapRef} data-testid="chart-host" />}
            {pData && CheckObjectKey(pData, E_VISUAL_LOAD_ID.MAP) && (
                <>
                    <style>.leaflet-tile-pane{`{-webkit-filter: grayscale(${pData?.style?.grayscale}%); filter: grayscale(${pData?.style?.grayscale}%);}`}</style>
                    <div id="map_container" className="map_container" ref={wrapRef} data-testid="geomap-host" />
                </>
            )}
        </div>
    );
};
