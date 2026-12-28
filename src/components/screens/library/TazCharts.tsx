import { useEffect, useMemo, useRef, useState } from 'react';
import type { SeriesOption, XAXisComponentOption, YAXisComponentOption } from 'echarts';
import { useTranslation } from 'react-i18next';
import { EChart } from '@/components/chart/EChart';
import { buildChartOption, MAIN_PANEL_SERIES_ID_PREFIX } from '@/components/tagAnalyzer/chart/chartOptions';
import type { ChartPresentation, ChartRangeState, PanelChartData } from '@/components/tagAnalyzer/chart/chartModel';
import { recolorTagAnalyzerOption, resolveTagAnalyzerChartColors } from '@/components/tagAnalyzer/chart/chartThemeColors';
import { useChartWidthObserver } from '@/components/tagAnalyzer/chart/useChartWidthObserver';
import { formatNumericInterval } from '@/components/tagAnalyzer/format/numericFormat';
import { formatTimeInterval } from '@/components/tagAnalyzer/format/timeFormat';
import { tableMetadataApi } from '@/components/tagAnalyzer/api/tableMetadataApi';
import type { RollupTableMap } from '@/components/tagAnalyzer/api/rollupMetadata';
import { usePanelData } from '@/components/tagAnalyzer/panel/internal/panelData';
import { createPanelChartPresentation } from '@/components/tagAnalyzer/panel/panelChartPresentation';
import { localizePanelDataIssue } from '@/components/tagAnalyzer/panel/internal/localizePanelDataIssue';
import type { PanelInfo } from '@/components/tagAnalyzer/panel/panelModel';
import { createPanelRangeConfig } from '@/components/tagAnalyzer/panel/panelRangeConfig';
import { usePanelRangeRuntime, type PanelBroadcastRequests } from '@/components/tagAnalyzer/panel/rangeControl/rangeRuntime';
import { getPanelSeriesDisplayColor } from '@/components/tagAnalyzer/seriesModel';
import { useThemeVersion } from '@/design-system/theme';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { formatValue } from '../catalog/catalogModel';
import { ChartCard } from './ChartCard';
import { endPoint, quietAxis } from './panelPreview';
import styles from './Library.module.scss';

// A saved tag analyzer board's charts (#1610), with the lines, the points, the limits and the notes the analyzer draws,
// over the range each was saved with. Its navigator, its buttons and its zoom belong to the open board; the chart
// takes the height there is.

const nothing = () => undefined;

export const useRollups = (aIsNeeded: boolean) => {
    const [sRollups, setRollups] = useState<RollupTableMap>();
    useEffect(() => {
        if (!aIsNeeded) return;
        let sLive = true;
        void tableMetadataApi
            .fetchRollupMetadata()
            .catch(() => ({}))
            .then((aRollups) => sLive && setRollups(aRollups));
        return () => {
            sLive = false;
        };
    }, [aIsNeeded]);
    return sRollups;
};

/** The analyzer's option without what is under the chart and over it. */
export const tazPreviewOption = (aConfig: ChartPresentation, aData: PanelChartData, aRanges: ChartRangeState) => {
    const sOption = recolorTagAnalyzerOption(
        buildChartOption({
            config: aConfig,
            data: aData,
            ranges: aRanges,
            interaction: { visibleSeries: {}, isWheelZoomEnabled: false },
            rendering: { isNumericXAxis: aConfig.isNumericXAxis, animateMainDataUpdate: false, animateNavigatorDataUpdate: false },
        }),
        resolveTagAnalyzerChartColors(),
    );
    const sIsAlone = aData.chartData.length === 1;
    return {
        ...sOption,
        legend: undefined,
        brush: undefined,
        toolbox: undefined,
        dataZoom: undefined,
        backgroundColor: 'transparent',
        grid: { left: 0, right: 8, top: 8, bottom: 0, containLabel: true },
        // the navigator's own axes and series stand after the chart's
        xAxis: { ...quietAxis((sOption.xAxis as XAXisComponentOption[])[0]), splitLine: { show: false } },
        yAxis: (sOption.yAxis as YAXisComponentOption[]).slice(0, 2).map(quietAxis),
        series: sOption.series
            .filter((aSeries) => !(aSeries as { xAxisIndex?: number }).xAxisIndex)
            .map((aSeries) => {
                const { id, itemStyle } = aSeries as SeriesOption & { itemStyle?: { color?: string } };
                return String(id).startsWith(MAIN_PANEL_SERIES_ID_PREFIX) ? { ...aSeries, markPoint: endPoint(String(itemStyle?.color), sIsAlone) } : aSeries;
            }),
    };
};

export interface TazChartProps {
    panel: PanelInfo;
    /** Stands over it in place of its own title. */
    name?: string;
    /** The board's own ranges, for a chart without one. */
    board: { boardTimeRange: any; boardNumericRange: any };
    rollups: RollupTableMap | undefined;
}

export const TazChart = ({ panel, name, board, rollups }: TazChartProps) => {
    const { t } = useTranslation();
    const sTheme = useThemeVersion();
    const sIsActive = useActiveTabKind() === 'library' && rollups !== undefined;
    const sAreaRef = useRef<HTMLDivElement | null>(null);
    const sPresentation = useMemo(() => createPanelChartPresentation(panel), [panel]);
    const sConfig = useMemo(() => createPanelRangeConfig(panel), [panel]);
    const sRequests = useMemo<PanelBroadcastRequests>(
        () => ({
            rangeRequests: { board: { time: { input: board.boardTimeRange, applyVersion: 0 }, numeric: { input: board.boardNumericRange, applyVersion: 0 } } },
            commandVersions: { refreshDataVersion: 0, refreshRangeVersion: 0, expandFullRangeVersion: 0 },
        }),
        [board],
    );
    const { rangeState, rangeLoadError, chartAreaWidth, navigatorTrackWidth, dataRefreshVersion, actions } = usePanelRangeRuntime({
        ...sRequests,
        config: sConfig,
        rangeState: undefined,
        isActive: sIsActive,
        onRangeStateChange: nothing,
        onBroadcastError: nothing,
    });
    useChartWidthObserver(sAreaRef, actions.setChartWidths);
    const { main, rawLimitRange, issue } = usePanelData({
        panelInfo: panel,
        isActive: sIsActive,
        rangeState,
        rangeLoadError,
        chartAreaWidth,
        navigatorTrackWidth,
        rollupTables: rollups ?? {},
        dataRefreshVersion,
    });
    const sRanges = rawLimitRange ?? rangeState?.range;
    const sOption = useMemo(
        () => sRanges && tazPreviewOption(sPresentation, { chartData: main.series, navigatorChartData: [] }, sRanges),
        // the option holds the theme's colors as they are now
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [sPresentation, main.series, sRanges, sTheme],
    );
    const sValues = useMemo(
        () =>
            main.series.flatMap((aSeries, i) => {
                const { name: aName, data, isUnavailable } = aSeries;
                if (isUnavailable) return [];
                return [{ name: aName, color: getPanelSeriesDisplayColor(aSeries, i), text: formatValue(data.filter(([, aValue]) => aValue !== null).pop()?.[1]) }];
            }),
        [main.series],
    );
    const { interval } = main;
    const sInterval = !interval ? '' : interval.kind === 'time' ? formatTimeInterval(interval.interval, t) : formatNumericInterval(interval.bucketWidth);
    const sNotice = main.status === 'loading' ? t('dashboard-display.loading.label') : localizePanelDataIssue(issue, t);
    return (
        <ChartCard name={name ?? panel.title} label={panel.title} note={sInterval ? `${t('workspace.library.part.interval.label')} ${sInterval}` : undefined} values={sValues} data-testid="library-taz-chart">
            <div className={styles.tazChart}>
                <div ref={sAreaRef}>{sOption ? <EChart option={sOption} notMerge style={{ width: '100%', height: '100%' }} /> : null}</div>
                {sNotice ? <p role="status">{sNotice}</p> : null}
            </div>
        </ChartCard>
    );
};
