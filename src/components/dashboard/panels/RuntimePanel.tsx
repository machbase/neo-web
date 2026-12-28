import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { refreshTimeLabel } from '@/i18n/refreshOptions';
import { PanelMenuContext, PanelMenuStore } from '@/extensions/host/panelMenu';
import { familyOf, type PanelFamily } from '@/utils/dashboardTypes/panelSpecs';
import { resolvePanelStructure } from '@/utils/dashboardExport';
import { ChartThemeTextColor } from '@/utils/constants';
import type { ChartTheme } from '@/type/eChart';
import { usePanelExportRange } from './usePanelExportRange';
import { PanelTitle } from './PanelTitle';
import { ReadOnlyPanelMenu } from './PanelMenuItems';
import AutoRefreshControl from '../AutoRefreshControl';
import ExtensionPanelRenderer from '../extensions/ExtensionPanelRenderer';
import { SeriesPanelBody } from '../panelTypes/SeriesPanelBody';
import { TextPanelBody } from '../panelTypes/TextPanelBody';
import { GeomapPanelBody } from '../panelTypes/GeomapPanelBody';
import { TqlPanelBody } from '../panelTypes/TqlPanelBody';
import PanelShell, { type PanelContribution } from './PanelShell';

function ExtensionBody({ pBoardInfo, pPanelInfo, pIsHeader, pType, env: { surface } }: any) {
    const mode = pIsHeader ? 'below-header' : surface === 'main' && !pType ? 'with-toolbar' : '';
    return <div className={'extension-panel-body' + (mode ? ' extension-panel-body--' + mode : '')}>
        <ExtensionPanelRenderer board={pBoardInfo} panel={pPanelInfo} surface={surface} />
    </div>;
}

const themeChrome: PanelContribution['chrome'] = ({ panel }) => ({ theme: panel.theme, refresh: true });
const runtimeByFamily: Record<PanelFamily, PanelContribution> = {
    series: { Body: SeriesPanelBody, chrome: themeChrome },
    text: { Body: TextPanelBody, chrome: themeChrome },
    geomap: { Body: GeomapPanelBody, chrome: ({ panel }) => ({ theme: panel.theme, refresh: panel.chartOptions?.useAutoRefresh }) },
    tql: { Body: TqlPanelBody, chrome: ({ resolvedTheme }) => ({ theme: resolvedTheme, refresh: true }) },
    extension: { Body: ExtensionBody, chrome: ({ panel }) => ({ extension: true, theme: panel.theme }) },
};

function ReadOnlyHeader(props: any) {
    const { t } = useTranslation();
    const { surface, pPanelInfo: panel, pResolvedTheme, dark, refresh, pOnChangePanelRefresh, pRefreshCycleId } = props;
    const childBoard = typeof panel.childBoard === 'string' ? panel.childBoard : '';
    const color = ChartThemeTextColor[(pResolvedTheme ?? panel.theme) as ChartTheme];
    const interval = panel.timeRange?.refresh ?? 'Off';
    const menu = <ReadOnlyPanelMenu surface={surface} childBoard={childBoard} color={color} dark={dark} />;
    return <>
        {surface === 'public' ? <div className="public-panel-refresh">
            {menu}
            {refresh && interval !== 'Off' && <AutoRefreshControl pCompact pValue={interval} pInk={color} pCycleId={pRefreshCycleId}
                pOnChange={value => pOnChangePanelRefresh?.(panel.id, value)}
                pTitle={t('panel-menu.auto-refresh.label', { value: refreshTimeLabel(interval, t) })} />}
        </div> : menu}
        <PanelTitle {...props} />
    </>;
}

export default function RuntimePanel({ env, EditorHeader, ...props }: any) {
    const { pPanelInfo: panel, pBoardInfo: board, pBoardTimeMinMax, pSelectedBoardTime } = props;
    const { surface } = env;
    const family = familyOf(panel.type) ?? 'series';
    const mapScope = useId().replaceAll(':', '');
    const [zoom, setZoom] = useState<{ enabled?: boolean; revision: number }>({ revision: 0 });
    const onToggleZoom = family === 'geomap' ? () => setZoom(previous => ({
        enabled: !(previous.enabled ?? panel.chartOptions.useZoomControl), revision: previous.revision + 1,
    })) : undefined;
    const { variables, distanceRange } = board?.dashboard ?? {};
    const exportPanel = useMemo(() => ({
        ...resolvePanelStructure(panel, variables), boardDistanceRange: distanceRange,
    }), [panel, variables, distanceRange]);
    const { range, onQuerySuccess } = usePanelExportRange(exportPanel, pBoardTimeMinMax, surface === 'main', pSelectedBoardTime);
    const menu = useMemo(() => family === 'extension' && surface !== 'preview' ? new PanelMenuStore(surface) : null, [family, surface]);
    const Header = EditorHeader ?? ReadOnlyHeader;
    return <PanelMenuContext.Provider value={menu}>
        <PanelShell contribution={runtimeByFamily[family]} env={env}
            header={facts => <Header pPanelInfo={panel} pType={props.pType} pIsHeader={props.pIsHeader}
                pOnChangePanelRefresh={props.pOnChangePanelRefresh} onPanelEdited={props.onPanelEdited}
                onRemovePanel={props.onRemovePanel} pShowEditPanel={props.pShowEditPanel} {...facts} surface={surface} zoomEnabled={zoom.enabled} onToggleZoom={onToggleZoom}
                pBoardId={board?.id} pBoardInfo={family === 'extension' ? undefined : board} queryRange={range} />}
            bodyProps={{ ...props, onQuerySuccess: props.onQuerySuccess ?? onQuerySuccess, zoomEnabled: zoom.enabled,
                mapRenderSuffix: '-' + mapScope + '-' + zoom.revision, zoomRevision: zoom.revision,
                ownerBasePath: props.ownerBasePath ?? (board?.path ? board.path + board.name : '') }} />
    </PanelMenuContext.Provider>;
}
