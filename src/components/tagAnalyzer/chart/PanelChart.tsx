import { useTranslation } from 'react-i18next';
import { EChart } from '@/components/chart/EChart';
import { useEcharts } from '@/plugin/echartsRuntime';
import { VscChevronLeft, VscChevronRight } from '@/assets/icons/Icon';
import { Button } from '@/design-system/components';
import type { PanelChartProps } from './chartModel';
import { useChartInteraction, type ChartInteractionInputs } from './chartInteraction';
import { PANEL_CHART_LAYOUTS, PANEL_CHART_HEIGHT, PANEL_GRID_SIDE } from './chartLayout';

export default function PanelChart({
    presentation,
    isLoading,
    rangeState,
    displayNotice,
    ...runtimeProps
}: PanelChartProps) {
    const { t } = useTranslation();
    const { refs, handlers } = runtimeProps;
    // The chart runtime is a server script now, so it can be absent for the first paint. Gate at
    // this level rather than inside ReadyPanelChart: that component runs useChartInteraction, and
    // an early return there would change hook order between renders.
    const { echarts } = useEcharts();
    const rangeReady = rangeState !== undefined;
    const overlayLayout = PANEL_CHART_LAYOUTS[
        presentation.display.showLegend ? 'withLegend' : 'withoutLegend'
    ];

    return (
        <div className="chart">
            <Button
                data-testid="main-shift-backward"
                size="md"
                variant="secondary"
                isToolTip
                toolTipContent={t('markup-editor.backward.label')}
                aria-label={t('markup-editor.backward.label')}
                icon={<VscChevronLeft size={16} />}
                disabled={!rangeReady}
                onClick={handlers.rangeActions.shiftMainRangeLeft}
            />
            <div
                data-testid="chart"
                className="chart-body"
                ref={refs.chartAreaRef}
                style={{ height: PANEL_CHART_HEIGHT }}
                onMouseDownCapture={(event) => {
                    if (event.button === 2) {
                        event.preventDefault();
                        event.stopPropagation();
                    }
                }}
                role="region"
                aria-label={t('markup-editor.chart-aria.aria-label', { title: presentation.title })}
                aria-busy={isLoading}
            >
                {rangeState && echarts && (
                    <ReadyPanelChart
                        {...runtimeProps}
                        runtimeConfig={presentation}
                        rangeState={rangeState}
                    />
                )}
                {(isLoading || !echarts || displayNotice) && (
                    <div
                        className={`panel-main-chart-${isLoading || !echarts ? 'loading' : 'notice'}-overlay`}
                        style={{
                            left: PANEL_GRID_SIDE,
                            right: PANEL_GRID_SIDE,
                            top: overlayLayout.mainGridTop,
                            height: overlayLayout.mainGridHeight,
                        }}
                    >
                        {(isLoading || !echarts) && (
                            <span className="panel-main-chart-loading-spinner" />
                        )}
                        <span>{isLoading || !echarts ? t('dashboard-display.loading.label') : displayNotice}</span>
                    </div>
                )}
            </div>
            <Button
                data-testid="main-shift-forward"
                size="md"
                variant="secondary"
                isToolTip
                toolTipContent={t('markup-editor.forward.label')}
                aria-label={t('markup-editor.forward.label')}
                icon={<VscChevronRight size={16} />}
                disabled={!rangeReady}
                onClick={handlers.rangeActions.shiftMainRangeRight}
            />
        </div>
    );
}

// -------------------- Local --------------------

function ReadyPanelChart(props: ChartInteractionInputs) {
    const { option, onEvents, onChartReady } = useChartInteraction(props);

    return (
        <EChart
            option={option}
            onEvents={onEvents}
            onChartReady={onChartReady}
            lazyUpdate
            style={{ width: '100%', height: PANEL_CHART_HEIGHT }}
            opts={{ renderer: 'canvas' }}
        />
    );
}
