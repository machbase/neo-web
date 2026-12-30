import { readBoardFile, type BoardFileError } from '@/dashboardRuntime/boardFile';
import { BoardError, BoardPath } from '@/components/dashboard/controls/BoardPath';
import { BoardStartup, boardNeedsRollup, useBoardStartup } from '@/dashboardRuntime/boardStartup';
import { fetchRollupVersion, getRollupTableList } from '@/api/repository/machiot';
import { BoardClockContext } from '@/dashboardRuntime/boardClockStore';
import { showTranslatedToast } from '@/i18n/LiveText';
import { localizePanelLoadError } from '@/utils/localizePanelLoadError';
import { useTranslation } from 'react-i18next';
import { useLatest } from '@/components/dashboard/useLatest';
import { BoardRefreshChannel } from '@/extensions/host/boardActivity';
import { BoardProviders } from '@/components/dashboard/extensions/BoardProviders';
import { getFiles } from '@/api/repository/fileTree';
import { toDshPath } from '@/utils/filePath';
import Panel from '@/components/dashboard/panels/StandalonePanel';
import { useEffect, useRef, useState } from 'react';
import GridLayout from '@/components/dashboard/controls/GridLayout';
import { Calendar, VscChevronLeft, VscChevronRight, MdRefresh } from '@/assets/icons/Icon';
import { calcRefreshTime, formatTimeValue, shiftBoardTime } from '@/utils/dashboardUtil';
import { GRID_LAYOUT_COLS, GRID_LAYOUT_ROW_HEIGHT } from '@/utils/constants';
import { generateUUID, getId, isMobile } from '@/utils';
import TimeRangeModal from '@/components/dashboard/controls/TimeRangeModal';
import AutoRefreshControl from '@/components/dashboard/AutoRefreshControl';
import { useBoardTimeReader } from '@/components/dashboard/useDashboardTimeBounds';
import { fetchBoardTimeMinMax } from '@/dashboardRuntime/dashboardBaseMinMax';
import { getPanelLoadError } from '@/utils/CheckDataCompatibility';
import { VariableChoices as VariableHeader } from '@/components/dashboard/controls/VariableChoices';
import type { VARIABLE_TYPE } from '@/utils/dashboardTypes/variableTypes';
import { IoMdOptions } from 'react-icons/io';
import { VariablePreview } from '@/components/dashboard/variable/preview';
import { Button, Page, Drawer, ErrorBoundary, ErrorCard, Toast } from '@/design-system/components';
import { displayGridPanels, displayGridLayout, toGridPosition } from '@/utils/dashboardGridPosition';

const DashboardView = () => <BoardPath View={BoardView} />;

const BoardView = ({ path }: { path?: string }) => {
    const { t } = useTranslation();
    const sBodyRef = useRef<HTMLDivElement>(null);
    const [sBoardInformation, setBoardInformation] = useState<{ dashboard: any; name: string; id: string; savedBoardId?: string; panelHeader: boolean; ownerBasePath: string }>();
    const [fileError, setFileError] = useState<BoardFileError>();
    const [sIsTimeRangeModal, setIsTimeRangeModal] = useState<boolean>(false);
    const sIsMobile = isMobile();
    const [refreshChannel] = useState(() => new BoardRefreshChannel());
    const rollupRequired = !!sBoardInformation && boardNeedsRollup(sBoardInformation.dashboard.panels, sBoardInformation.dashboard.variables);
    const startup = useBoardStartup(fetchRollupVersion, getRollupTableList, rollupRequired);
    const [sBoardTimeMinMax, resolveBoardTime, sourcePending, selectedTime, clock] = useBoardTimeReader(fetchBoardTimeMinMax, undefined, sBoardInformation?.dashboard.variables);
    const sBoardRef = useRef<any>(undefined);
    // Bumped on every refresh tick so the countdown ring restarts with the fetch rather than free-running.
    const [sRingCycleId, setRingCycleId] = useState<number>(0);
    const [sVariableCollapse, setVariableCollapse] = useState<boolean>(false);
    const [sSelectVariable, setSelectVariable] = useState<string>('ALL');
    const [sChartVariableId, setChartVariableId] = useState<string>('');
    const variableRef = useRef<HTMLDivElement>(null);
    const variableButtonRef = useRef<HTMLDivElement>(null);

    const getDshFile = useLatest(async (aFileName: string | undefined) => {
        if (!aFileName) return;
        const result = await readBoardFile(() => getFiles('/' + toDshPath(aFileName)));
        if (result.error) return setFileError(result.error);
        const board = result.board;
        void handleDashboardTimeRange(board.dashboard.timeRange.start, board.dashboard.timeRange.end, board);
        setBoardInformation({ ...board, savedBoardId: board.id, id: board.id ?? generateUUID(), ownerBasePath: toDshPath(aFileName) });
    });
    const handleUpdateVariable = (updateVarList: VARIABLE_TYPE[]) => {
        const updateBoardInfo = {
            ...sBoardInformation,
            dashboard: { ...sBoardInformation?.dashboard, variables: updateVarList },
        };
        setBoardInformation(updateBoardInfo as any);
        const { start, end } = updateBoardInfo.dashboard.timeRange;
        void resolveBoardTime(start, end, updateBoardInfo.dashboard.panels, 'variables', GenChartVariableId, updateVarList);
        setVariableCollapse(false);
    };
    const handleDashboardTimeRange = (start: any, end: any, board = sBoardInformation, autoRefresh = false) =>
        resolveBoardTime(start, end, board?.dashboard.panels, autoRefresh ? 'autoRefresh' : undefined, undefined, board?.dashboard.variables);
    const moveTimeRange = (aItem: string) => {
        if (!sBoardInformation || !selectedTime) return;
        const { start: sStartTime, end: sEndTime } = shiftBoardTime(sBoardInformation.dashboard.timeRange, selectedTime, aItem);

        setBoardInformation((aPrev: any) => {
            return {
                ...aPrev,
                dashboard: {
                    ...aPrev.dashboard,
                    timeRange: {
                        ...aPrev.dashboard.timeRange,
                        start: sStartTime,
                        end: sEndTime,
                    },
                },
            };
        });

        handleDashboardTimeRange(sStartTime, sEndTime);
    };
    const handleRefresh = async () => {
        if (!sBoardInformation) return;
        const { start, end } = sBoardInformation.dashboard.timeRange;
        const refresh = resolveBoardTime(start, end, sBoardInformation.dashboard.panels, 'refresh', GenChartVariableId);
        if (rollupRequired) void startup.load();
        await refresh;
    };
    // Board-wide auto refresh — updating timeRange.refresh re-runs the interval effect below ([sBoardInformation]).
    const changeAutoRefresh = (aRefresh: string) => {
        setBoardInformation((aPrev: any) =>
            aPrev ? { ...aPrev, dashboard: { ...aPrev.dashboard, timeRange: { ...aPrev.dashboard.timeRange, refresh: aRefresh } } } : aPrev
        );
    };
    const setIntervalTime = (aTimeRange: any): number | null => {
        return calcRefreshTime(aTimeRange.refresh);
    };
    const ctrBoardInterval = useLatest((aTimeRange: any) => {
        clearInterval(sBoardRef.current);
        const sDelay = setIntervalTime(aTimeRange);
        // No usable period ('' or an unreadable value) means no timer — a 0 ms interval re-queried nonstop (#1561).
        if (sDelay === null) return;
        sBoardRef.current = setInterval(() => {
            // Restart the header's countdown ring on the tick itself. The animation otherwise runs
            // from whenever the control mounted, which has nothing to do with when this interval
            // was armed, so the ring empties at a moment the data does not arrive.
            setRingCycleId((aId) => aId + 1);
            handleDashboardTimeRange(aTimeRange.start, aTimeRange.end, undefined, true);
        }, sDelay);
    });
    const handleSplitPaneSize = (varId: string = 'ALL') => {
        setSelectVariable(varId);
        if (varId !== sSelectVariable && sVariableCollapse) return;
        setVariableCollapse(!sVariableCollapse);
    };
    const GenChartVariableId = () => {
        setChartVariableId(getId());
    };

    useEffect(() => {
        if (sBoardInformation && sBoardInformation.dashboard.timeRange && sBoardInformation.dashboard.timeRange.refresh !== 'Off')
            ctrBoardInterval.current(sBoardInformation.dashboard.timeRange);
        else sBoardRef && clearInterval(sBoardRef.current);
        // Leaving the board has to stop its timer too. Without this every visit left one behind,
        // still querying the server after the page was gone (#1561).
        return () => clearInterval(sBoardRef.current);
    }, [sBoardInformation, ctrBoardInterval]);

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (!sVariableCollapse) return;
            const target = event.target as Element;
            if (!target) return;
            // Ignore clicks inside variable header area
            if (variableRef.current && variableRef.current.contains(target)) return;
            // Ignore clicks on variable button
            if (variableButtonRef.current && variableButtonRef.current.contains(target)) return;
            // Ignore clicks on variable related buttons
            const variablePreview = target.closest('.board-header-variable-collapse');
            const variablePreviewArea = target.closest('[class*="variable-preview"]');
            if (variablePreview || variablePreviewArea) return;
            // Ignore clicks on dropdown menu (portal rendered)
            const dropdownMenu = target.closest('[role="listbox"]');
            const dropdownTrigger = target.closest('[aria-haspopup="listbox"]');
            if (dropdownMenu || dropdownTrigger) return;
            // Close variable panel for all other cases
            setVariableCollapse(false);
        };
        if (sVariableCollapse) {
            document.addEventListener('mousedown', handleClickOutside);
        }
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [sVariableCollapse]);

    useEffect(() => {
        void getDshFile.current(path);
        GenChartVariableId();
    }, [path, getDshFile]);


    // A dialog sits outside the page's regions; one that fails closes and says so rather than
    // taking the page down (#1547).
    const closeFailedDialog = (aClose: (aOpen: boolean) => void) => (aError: Error) => {
        aClose(false);
        showTranslatedToast(Toast.error, t => t('dashboard-errors.dialog-failed.error', { reason: aError?.message ?? String(aError) }));
    };
    if (fileError) return <BoardError error={fileError} />;
    return (
        <BoardStartup.Provider value={startup}>
            <Page style={{ width: '100vw', height: '100vh' }} data-testid="view-dashboard-board">
                <Page.Header>
                    <ErrorBoundary name="view:header" variant="region">
                        <Button.Group>
                            <Page.DpRow style={{ display: 'flex', flex: 1, textWrap: 'nowrap' }}>
                                <span style={{ maxWidth: '200px', overflow: 'hidden', textWrap: 'nowrap', textOverflow: 'ellipsis' }} data-testid="title">
                                    {sBoardInformation?.dashboard?.title || ''}
                                </span>
                            </Page.DpRow>
                            {sBoardInformation && sBoardInformation?.dashboard && sBoardInformation?.dashboard?.variables && sBoardInformation?.dashboard?.variables?.length > 0 && (
                                <>
                                    <div ref={variableButtonRef}>
                                        <Button size="sm" variant="ghost" isToolTip toolTipContent={t('dashboard-controls.variables.label')} icon={<IoMdOptions size={16} />} onClick={() => handleSplitPaneSize()} />
                                    </div>
                                    {!sIsMobile && <VariablePreview pBoardInfo={sBoardInformation} callback={(selectVarId) => handleSplitPaneSize(selectVarId)} />}
                                </>
                            )}
                        </Button.Group>
                        <div style={{ display: 'flex', alignItems: 'center' }}>
                            <Button variant="ghost" size="icon" icon={<MdRefresh size={16} />} onClick={() => { refreshChannel.emit(); void handleRefresh(); }} isToolTip toolTipContent={t('dashboard-controls.refresh.label')} data-testid="refresh" />
                            <Button variant="ghost" size="icon" icon={<VscChevronLeft size={16} />} disabled={sourcePending} onClick={() => moveTimeRange('l')} data-testid="shift-backward" />
                            <Button size="sm" variant="ghost" onClick={() => setIsTimeRangeModal(true)} data-testid="time-range">
                                <Calendar style={{ paddingRight: '8px' }} />
                                {sBoardInformation &&
                                sBoardInformation.dashboard.timeRange.start != null &&
                                sBoardInformation.dashboard.timeRange.start !== '' &&
                                sBoardInformation.dashboard.timeRange.end != null &&
                                sBoardInformation.dashboard.timeRange.end !== '' ? (
                                    <>
                                        {formatTimeValue(sBoardInformation.dashboard.timeRange.start) + '~' + formatTimeValue(sBoardInformation.dashboard.timeRange.end)}
                                    </>
                                ) : (
                                    <span>{t('dashboard-display.no-time.label')}</span>
                                )}
                            </Button>
                            <Button variant="ghost" size="icon" icon={<VscChevronRight size={16} />} disabled={sourcePending} onClick={() => moveTimeRange('r')} data-testid="shift-forward" />
                            <span style={{ width: '1px', height: '18px', margin: '0 6px', background: 'var(--neo-border-color-default, rgba(255, 255, 255, 0.13))' }} />
                            <AutoRefreshControl pValue={sBoardInformation?.dashboard.timeRange.refresh} pOnChange={changeAutoRefresh} pCycleId={sRingCycleId} />
                        </div>
                    </ErrorBoundary>
                </Page.Header>
                <Page.Body ref={sBodyRef}>
                    <ErrorBoundary name="view:board" variant="region">
                        <BoardClockContext.Provider value={clock}>
                        <BoardProviders panels={sBoardInformation?.dashboard.panels} refresh={refreshChannel} sourcePending={sourcePending} boardRange={clock.frame.kind === 'ready' ? sBoardTimeMinMax : null} groups={sBoardInformation?.dashboard.syncGroups}>
                        <GridLayout
                            className="layout"
                            useCSSTransforms={false}
                            layout={sBoardInformation && displayGridLayout(sBoardInformation.dashboard.panels)}
                            cols={GRID_LAYOUT_COLS}
                            autoSize={true}
                            rowHeight={GRID_LAYOUT_ROW_HEIGHT}
                            width={sBodyRef.current?.clientWidth}
                            isResizable={false}
                            isDraggable={false}
                        >
                            {sBoardInformation &&
                                sBoardInformation.dashboard &&
                                displayGridPanels(sBoardInformation.dashboard.panels).map(({ panel: aItem, i, readOnly }) => {
                                    // A panel the loader could not repair is kept as saved; it shows as its own error card.
                                    const sLoadError = getPanelLoadError(aItem);
                                    const sPosition = toGridPosition(aItem);
                                    return (
                                        <div
                                            key={i} aria-readonly={readOnly}
                                            data-testid={`panel-${encodeURIComponent(i)}`}
                                            data-grid={{
                                                x: sIsMobile ? 0 : sPosition.x,
                                                y: sPosition.y,
                                                w: sIsMobile ? sBodyRef.current?.clientWidth : sPosition.w,
                                                h: sPosition.h,
                                            }}
                                        >
                                            {sLoadError ? (
                                                <ErrorCard
                                                    name={`dsh-panel:${i}`}
                                                    variant="unit"
                                                    title={t('taz-board.unreadable.title')}
                                                    message={t('dashboard-errors.unreadable-message.error', { reason: localizePanelLoadError(sLoadError, t) })}
                                                />
                                            ) : (
                                                <ErrorBoundary name={`dsh-panel:${i}`} variant="unit" resetKeys={[aItem]}>
                                                    <Panel
                                                        ownerBasePath={sBoardInformation.ownerBasePath}
                                                        pIsView
                                                        pBoardInfo={sBoardInformation}
                                                        pPanelInfo={readOnly ? { ...aItem, id: i } : aItem}
                                                        pModifyState={{ id: '', state: false }}
                                                        pSetModifyState={() => null}
                                                        pParentWidth={!sIsMobile && sBodyRef?.current?.clientWidth ? sBodyRef.current.clientWidth : aItem.w}
                                                        pChartVariableId={sChartVariableId}
                                                        pIsHeader={false}
                                                        pLoopMode={sBoardInformation?.dashboard.timeRange.refresh !== 'Off' || aItem?.timeRange?.refresh !== 'Off' ? true : false}
                                                        pBoardTimeMinMax={sBoardTimeMinMax}
                                                        pIsActiveTab={true}
                                                    />
                                                </ErrorBoundary>
                                            )}
                                        </div>
                                    );
                                })}
                        </GridLayout>
                        </BoardProviders>
                        </BoardClockContext.Provider>
                    </ErrorBoundary>

                    <Drawer.Root isOpen={sVariableCollapse} onClose={() => setVariableCollapse(false)} position="left" width={300} overlay={false} usePortal={false}>
                        <Drawer.Header>
                            <span style={{ fontSize: '14px', fontWeight: 600 }}>{t('dashboard-display.variables.label')}</span>
                            <Drawer.Close onClick={() => setVariableCollapse(false)} />
                        </Drawer.Header>
                        <Drawer.Body>
                            <ErrorBoundary name="view:variables" variant="region">
                                <div ref={variableRef}>
                                    <VariableHeader pViewMode pBoardInfo={sBoardInformation} callback={handleUpdateVariable} pSelectVariable={sSelectVariable} />
                                </div>
                            </ErrorBoundary>
                        </Drawer.Body>
                    </Drawer.Root>
                </Page.Body>
            </Page>

            {sIsTimeRangeModal && (
                <ErrorBoundary name="dialog:time-range" variant="unit" onError={closeFailedDialog(setIsTimeRangeModal)}>
                    <TimeRangeModal
                        pSetTimeRangeModal={setIsTimeRangeModal}
                        pStartTime={sBoardInformation?.dashboard.timeRange.start}
                        pEndTime={sBoardInformation?.dashboard.timeRange.end}
                        pSetTime={setBoardInformation}
                        pRefresh={sBoardInformation?.dashboard.timeRange.refresh}
                        pSaveCallback={handleDashboardTimeRange}
                    />
                </ErrorBoundary>
            )}
        </BoardStartup.Provider>
    );
};

export default DashboardView;
