import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import moment from 'moment';
import { fetchBlockTimeMinMax } from '@/api/repository/machiot';
import Panel from '@/components/dashboard/panels/Panel';
import { ErrorBoundary, ErrorCard } from '@/design-system/components';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { getId } from '@/utils';
import { timeMinMaxConverter } from '@/utils/bgnEndTimeRange';
import { getPanelLoadError } from '@/utils/CheckDataCompatibility';
import { localizePanelLoadError } from '@/utils/localizePanelLoadError';
import { GRID_LAYOUT_COLS, GRID_LAYOUT_ROW_HEIGHT } from '@/utils/constants';
import { convertDashboardMinMaxRows } from '@/utils/dashboardBlockColumns';
import { pickBlockNameFilterValue, pickBoardTimeMinMaxPanel, shouldFetchBlockTimeMinMax } from '@/utils/dashboardTimeMinMax';
import { calcInterval, setUnitTime } from '@/utils/dashboardUtil';
import { replaceVariablesInTql } from '@/utils/TqlVariableReplacer';
import { ChartCard, type SeriesValue } from './ChartCard';
import { chartValues, hasValues, panelUnit, previewOption } from './panelPreview';
import styles from './Library.module.scss';

// A saved dashboard's panels (#1610), drawn by the dashboard's own Panel as /view draws them: with the board's time
// range, and the chart theme each was saved in. What each is called and stands at is told over it, not in it
// (panelPreview). They are drawn once and do not refresh on their own.

interface TimeRange {
    min: number;
    max: number;
}

/** The ends of what the board's first time chart holds; the last hour when it cannot tell. */
const dataRange = async (aPanels: any[]): Promise<TimeRange> => {
    const sBlock = pickBoardTimeMinMaxPanel(aPanels)?.blockList[0];
    const sTag = pickBlockNameFilterValue(sBlock);
    const sRows =
        sBlock && !sBlock.customTable && shouldFetchBlockTimeMinMax(sBlock, sTag) ? await fetchBlockTimeMinMax(sBlock, sTag).catch(() => undefined) : undefined;
    const sRange = sRows?.[0]?.[0] == null ? undefined : convertDashboardMinMaxRows(sRows, sBlock);
    return sRange ?? { min: moment().subtract(1, 'h').valueOf(), max: moment().valueOf() };
};

export interface PreviewBoard {
    dashboard: any;
    range: TimeRange;
    /** Names its charts on the page: two boards may be there at once, one of them the open tab's. */
    chartId: string;
}

/** A board ready to draw its panels, once its time range is known. */
export const usePreviewBoard = (aDashboard: any): PreviewBoard | undefined => {
    const [sBoard, setBoard] = useState<PreviewBoard & { of: any }>();
    useEffect(() => {
        if (!aDashboard) return;
        let sLive = true;
        const { start, end } = aDashboard.timeRange ?? { start: '', end: '' };
        void dataRange(aDashboard.panels).then((aData) => {
            if (!sLive) return;
            setBoard({
                of: aDashboard,
                dashboard: { ...aDashboard, timeRange: { ...aDashboard.timeRange, refresh: 'Off' } },
                // one end of its own and one of the data's has no answer there: each is read by itself
                range: timeMinMaxConverter(start, end, aData) ?? { min: setUnitTime(start), max: setUnitTime(end) },
                chartId: getId(),
            });
        });
        return () => {
            sLive = false;
        };
    }, [aDashboard]);
    return sBoard?.of === aDashboard ? sBoard : undefined;
};

const RESIZE_WAIT = 200;

/** The place's size, once it has one, and again after it has settled at another. */
const useSize = () => {
    const sRef = useRef<HTMLDivElement>(null);
    const [sSize, setSize] = useState<{ width: number; height: number }>();
    useEffect(() => {
        const sElement = sRef.current;
        if (!sElement) return;
        const measure = () => {
            const { clientWidth: width, clientHeight: height } = sElement;
            // a hidden tab has none, and is not drawn again for coming back
            if (width && height) setSize((aSize) => (aSize?.width === width && aSize.height === height ? aSize : { width, height }));
        };
        measure();
        let sTimer: number | undefined;
        const sObserver = new ResizeObserver(() => {
            window.clearTimeout(sTimer);
            sTimer = window.setTimeout(measure, RESIZE_WAIT);
        });
        sObserver.observe(sElement);
        return () => {
            window.clearTimeout(sTimer);
            sObserver.disconnect();
        };
    }, []);
    return [sRef, sSize] as const;
};

const NO_VALUES: readonly SeriesValue[] = [];

/** The panel's name with the board's variables in it, as a chart writes it. */
const nameIn = (aName: string, { dashboard, range }: PreviewBoard) => {
    try {
        return replaceVariablesInTql(aName, dashboard.variables ?? [], { interval: calcInterval(range.min, range.max, 0), start: range.min, end: range.max });
    } catch {
        return aName;
    }
};

/** `shownAs` stands over it in place of its name. */
export const PreviewPanel = ({ panel, board, name: aName, shownAs }: { panel: any; board: PreviewBoard | undefined; name: string; shownAs?: string }) => {
    const { t } = useTranslation();
    const [sRef, sSize] = useSize();
    const sIsActive = useActiveTabKind() === 'library';
    const sBoardId = `library-${useId()}`;
    const sInfo = useMemo(() => board && { id: sBoardId, name: '', path: '', dashboard: board.dashboard }, [board, sBoardId]);
    const sError = getPanelLoadError(panel);
    // a panel draws itself again when its place in the grid changes size; its width without one is the grid's
    const sPanel = useMemo(
        () =>
            sSize && {
                ...panel,
                // a map writes its name over itself
                title: panel.type === 'Geomap' ? '' : panel.title,
                w: sSize.width,
                h: sSize.height / (GRID_LAYOUT_ROW_HEIGHT + 10) + 1,
                timeRange: { ...panel.timeRange, refresh: 'Off' },
                chartOptions: panel.chartOptions && { ...panel.chartOptions, useAutoRefresh: false },
            },
        [panel, sSize],
    );
    const name = useMemo(() => (board ? nameIn(aName, board) : aName), [aName, board]);
    const [sValues, setValues] = useState<{ of: any; values: readonly SeriesValue[] }>();
    const adjustOption = useCallback((aOption: any) => previewOption(panel, aOption), [panel]);
    const handleChart = useCallback(
        (aChart: any) => {
            const read = () => {
                const values = chartValues(aChart, panel);
                setValues((aNow) => (aNow && aNow.of === panel && JSON.stringify(aNow.values) === JSON.stringify(values) ? aNow : { of: panel, values }));
            };
            // each series comes with an answer of its own, and is there once it is drawn
            aChart.on('rendered', read);
            read();
        },
        [panel],
    );
    return (
        <ChartCard name={shownAs ?? name} label={name} note={panelUnit(panel)} values={!sError && hasValues(panel.type) ? (sValues && sValues.of === panel ? sValues.values : NO_VALUES) : undefined} data-testid="library-panel">
            <div ref={sRef} className={styles.chart}>
                {sError ? (
                    <ErrorCard
                        name={`library-panel:${panel.id}`}
                        variant="unit"
                        title={t('workspace.library.panel-damaged.title')}
                        message={t('workspace.library.panel-damaged.error', { reason: localizePanelLoadError(sError, t) })}
                    />
                ) : panel.type === 'Extension' ? (
                    // extension views require the dashboard host runtime
                    <p className={styles.note}>{t('workspace.library.extension.message', { name })}</p>
                ) : sPanel && sInfo && board ? (
                    <ErrorBoundary name={`library-panel:${panel.id}`} variant="unit" resetKeys={[panel]}>
                        <Panel
                            pIsView
                            pIsHeader={false}
                            pLoopMode={false}
                            pIsActiveTab={sIsActive}
                            ownerBasePath=""
                            pBoardInfo={sInfo}
                            pPanelInfo={sPanel}
                            pModifyState={{ id: '', state: false }}
                            pSetModifyState={() => null}
                            pParentWidth={GRID_LAYOUT_COLS}
                            pChartVariableId={board.chartId}
                            pBoardTimeMinMax={board.range}
                            pAdjustOption={adjustOption}
                            pOnChart={handleChart}
                        />
                    </ErrorBoundary>
                ) : null}
            </div>
        </ChartCard>
    );
};
