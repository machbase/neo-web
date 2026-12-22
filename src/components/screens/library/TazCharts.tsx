import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import PanelChart from '@/components/tagAnalyzer/chart/PanelChart';
import { PanelOverlayMode, type PanelChartHandle } from '@/components/tagAnalyzer/chart/chartModel';
import { useChartWidthObserver } from '@/components/tagAnalyzer/chart/useChartWidthObserver';
import { tableMetadataApi } from '@/components/tagAnalyzer/api/tableMetadataApi';
import type { RollupTableMap } from '@/components/tagAnalyzer/api/rollupMetadata';
import { usePanelData } from '@/components/tagAnalyzer/panel/internal/panelData';
import { createPanelChartPresentation } from '@/components/tagAnalyzer/panel/panelChartPresentation';
import { localizePanelDataIssue } from '@/components/tagAnalyzer/panel/internal/localizePanelDataIssue';
import type { PanelInfo } from '@/components/tagAnalyzer/panel/panelModel';
import { createPanelRangeConfig } from '@/components/tagAnalyzer/panel/panelRangeConfig';
import { usePanelRangeRuntime, type PanelBroadcastRequests } from '@/components/tagAnalyzer/panel/rangeControl/rangeRuntime';
import { useActiveTabKind } from '@/features/tabs/runtime';
import styles from './Library.module.scss';

// A saved tag analyzer board's charts (#1610), drawn by the analyzer's own chart over the range each was saved with.
// Only the chart: its navigator, buttons and markup tools belong to the open board.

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

export interface TazChartProps {
    panel: PanelInfo;
    /** The board's own ranges, for a chart without one. */
    board: { boardTimeRange: any; boardNumericRange: any };
    rollups: RollupTableMap | undefined;
}

export const TazChart = ({ panel, board, rollups }: TazChartProps) => {
    const { t } = useTranslation();
    const sIsActive = useActiveTabKind() === 'library' && rollups !== undefined;
    const sAreaRef = useRef<HTMLDivElement | null>(null);
    const sChartRef = useRef<PanelChartHandle | null>(null);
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
    const { main, navigator, rawLimitRange, issue } = usePanelData({
        panelInfo: panel,
        isActive: sIsActive,
        rangeState,
        rangeLoadError,
        chartAreaWidth,
        navigatorTrackWidth,
        rollupTables: rollups ?? {},
        dataRefreshVersion,
    });
    return (
        <div className={styles.tazChart} data-testid="library-taz-chart">
            <PanelChart
                refs={{ chartAreaRef: sAreaRef, chartApiRef: sChartRef }}
                presentation={sPresentation}
                overlayMode={PanelOverlayMode.NO_OVERLAY}
                data={{ chartData: main.series, navigatorChartData: navigator.series }}
                rangeState={rawLimitRange ?? rangeState?.range}
                isLoading={main.status === 'loading'}
                displayNotice={localizePanelDataIssue(issue, t)}
                handlers={{
                    rangeActions: { setMainRange: actions.setMainRange, shiftMainRangeLeft: nothing, shiftMainRangeRight: nothing },
                    markupHandlers: { onOpenCreateAnnotation: nothing, onActivateHighlightEditor: nothing, onActivateAnnotationEditor: nothing },
                    onHoveredMainSeriesChange: nothing,
                    onSelection: nothing,
                }}
            />
        </div>
    );
};
