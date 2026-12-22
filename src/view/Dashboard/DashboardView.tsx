import { showTranslatedToast } from '@/i18n/LiveText';
import { localizePanelLoadError } from '@/utils/localizePanelLoadError';
import { useTranslation } from 'react-i18next';
import { useAuthExpired } from '@/features/tabs/runtime/useAuthExpired';
import { getFiles } from '@/api/repository/fileTree';
import { toDshPath } from '@/utils/filePath';
import Panel from '@/components/dashboard/panels/Panel';
import { useEffect, useRef, useState } from 'react';
import GridLayout from 'react-grid-layout';
import { useParams } from 'react-router-dom';
import moment from 'moment';
import { Calendar, VscChevronLeft, VscChevronRight, MdRefresh } from '@/assets/icons/Icon';
import { calcRefreshTime, setUnitTime } from '@/utils/dashboardUtil';
import { GRID_LAYOUT_COLS, GRID_LAYOUT_ROW_HEIGHT } from '@/utils/constants';
import { generateUUID, getId, isMobile } from '@/utils';
import TimeRangeModal from '@/components/modal/TimeRangeModal';
import AutoRefreshControl from '@/components/dashboard/AutoRefreshControl';
import { timeMinMaxConverter } from '@/utils/bgnEndTimeRange';
import { fetchBlockTimeMinMax } from '@/api/repository/machiot';
import { pickBlockNameFilterValue, pickBoardTimeMinMaxPanel, shouldFetchBlockTimeMinMax } from '@/utils/dashboardTimeMinMax';
import { convertDashboardMinMaxRows } from '@/utils/dashboardBlockColumns';
import { CheckDataCompatibility, getPanelLoadError } from '@/utils/CheckDataCompatibility';
import { VariableHeader } from '@/components/dashboard/variable/header';
import { VARIABLE_TYPE } from '@/components/dashboard/variable';
import { IoMdOptions } from 'react-icons/io';
import { VariablePreview } from '@/components/dashboard/variable/preview';
import { Button, Page, Drawer, ErrorBoundary, ErrorCard, Toast } from '@/design-system/components';
import { getGridPanels, toGridLayout, toGridPosition } from '@/utils/dashboardGridPosition';

const DashboardView = () => {
    useAuthExpired();
    const { t } = useTranslation();
    const sParams = useParams();
    const sBodyRef = useRef<HTMLDivElement>(null);
    const [sBoardInformation, setBoardInformation] = useState<{ dashboard: any; name: string; id: string; panelHeader: boolean; ownerBasePath: string }>();
    const [sNotfound, setNotFound] = useState<boolean>(false);
    // The file exists but is not a board that can be read — told apart from a missing one (#1561).
    const [sUnreadable, setUnreadable] = useState<boolean>(false);
    const [sIsTimeRangeModal, setIsTimeRangeModal] = useState<boolean>(false);
    const sIsMobile = isMobile();
    const [sBoardTimeMinMax, setBoardTimeMinMax] = useState<any>(undefined);
    const sBoardRef = useRef<any>(undefined);
    // Bumped on every refresh tick so the countdown ring restarts with the fetch rather than free-running.
    const [sRingCycleId, setRingCycleId] = useState<number>(0);
    const [sVariableCollapse, setVariableCollapse] = useState<boolean>(false);
    const [sSelectVariable, setSelectVariable] = useState<string>('ALL');
    const [sChartVariableId, setChartVariableId] = useState<string>('');
    const variableRef = useRef<HTMLDivElement>(null);
    const variableButtonRef = useRef<HTMLDivElement>(null);

    const getDshFile = async (aFileName: string | undefined) => {
        if (!aFileName) return;
        const sResult: any = await getFiles('/' + toDshPath(aFileName));
        if (typeof sResult === 'string') {
            let sParsedRes: any;
            try {
                sParsedRes = CheckDataCompatibility(sResult, 'dsh');
            } catch {
                setUnreadable(true);
                return;
            }
            await handleDashboardTimeRange(sParsedRes.dashboard.timeRange.start, sParsedRes.dashboard.timeRange.end, sParsedRes);
            setBoardInformation({ ...sParsedRes, id: sParsedRes.id ?? generateUUID(), ownerBasePath: toDshPath(aFileName) });
            setNotFound(false);
        } else {
            setNotFound(true);
        }
    };
    const handleUpdateVariable = (updateVarList: VARIABLE_TYPE[]) => {
        const updateBoardInfo = {
            ...sBoardInformation,
            dashboard: { ...sBoardInformation?.dashboard, variables: updateVarList },
        };
        setBoardInformation(updateBoardInfo as any);
        handleRefresh();
        setVariableCollapse(false);
    };
    const handleDashboardTimeRange = async (sStart: any, sEnd: any, aBoardInfo?: any, aIsAutoRefresh?: boolean) => {
        const sBoard: any = aBoardInfo ?? sBoardInformation;
        const sSvrRes: { min: number; max: number } = await fetchTableTimeMinMax(sBoard);
        // timeMinMaxConverter returns undefined for a mixed time range (only one side is now/last).
        // Without the same fallback the main dashboard has, every consumer downstream throws.
        const sTimeMinMax = timeMinMaxConverter(sStart, sEnd, sSvrRes) ?? { min: setUnitTime(sStart), max: setUnitTime(sEnd) };
        // Tell panels this is an auto-refresh tick: markdown/text/csv sink TQL panels ignore it.
        setBoardTimeMinMax(() => (aIsAutoRefresh ? { ...sTimeMinMax, autoRefresh: true } : sTimeMinMax));
        return;
    };
    const defaultMinMax = () => {
        const sNowTime = moment().unix() * 1000;
        const sNowTimeMinMax = { min: moment(sNowTime).subtract(1, 'h').unix() * 1000, max: sNowTime };
        return sNowTimeMinMax;
    };
    const fetchTableTimeMinMax = async (aBoardInfo: any): Promise<{ min: number; max: number }> => {
        // Source the board time min/max from a TIME (non-distance) panel — distance panels self-resolve.
        const sTargetPanel = pickBoardTimeMinMaxPanel(aBoardInfo.dashboard.panels);
        if (!sTargetPanel?.blockList?.length) return defaultMinMax();
        const sTargetTag = sTargetPanel.blockList[0];
        const sCustomTag = pickBlockNameFilterValue(sTargetTag);
        if (shouldFetchBlockTimeMinMax(sTargetTag, sCustomTag)) {
            if (sTargetTag.customTable) return defaultMinMax();
            const sSvrResult = await fetchBlockTimeMinMax(sTargetTag, sCustomTag);
            if (sSvrResult?.[0]?.[0] == null) return defaultMinMax();
            const sResult = convertDashboardMinMaxRows(sSvrResult, sTargetTag);
            if (!sResult) return defaultMinMax();
            return sResult;
        } else return defaultMinMax();
    };
    const moveTimeRange = (aItem: string) => {
        let sStartTimeBeforeStart = sBoardInformation?.dashboard.timeRange.start;
        let sStartTimeBeforeEnd = sBoardInformation?.dashboard.timeRange.end;

        if (String(sStartTimeBeforeStart).includes('now') || String(sStartTimeBeforeEnd).includes('now')) {
            sStartTimeBeforeStart = setUnitTime(sStartTimeBeforeStart);
            sStartTimeBeforeEnd = setUnitTime(sStartTimeBeforeEnd);
        }
        if (String(sStartTimeBeforeStart).includes('last') || String(sStartTimeBeforeEnd).includes('last')) {
            sStartTimeBeforeStart = setUnitTime(sBoardTimeMinMax.min);
            sStartTimeBeforeEnd = setUnitTime(sBoardTimeMinMax.max);
        }
        if (String(sStartTimeBeforeStart) === '' || String(sStartTimeBeforeEnd) === '') {
            sStartTimeBeforeStart = sBoardTimeMinMax.min;
            sStartTimeBeforeEnd = sBoardTimeMinMax.max;
        }

        const sCalcTime = (Number(sStartTimeBeforeEnd) - Number(sStartTimeBeforeStart)) / 2;
        const sStartTime = aItem === 'l' ? Math.round(sStartTimeBeforeStart - sCalcTime) : Math.round(sStartTimeBeforeStart + sCalcTime);
        const sEndTime = aItem === 'l' ? Math.round(sStartTimeBeforeEnd - sCalcTime) : Math.round(sStartTimeBeforeEnd + sCalcTime);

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
        const sTimeRange = sBoardInformation?.dashboard.timeRange;
        const sSvrRes: { min: number; max: number } = await fetchTableTimeMinMax(sBoardInformation);
        // Without the fallback, a mixed time range makes timeMinMaxConverter return undefined and the
        // .min below throws, so GenChartVariableId() never runs and the Refresh button goes silently dead.
        const sTimeMinMax = timeMinMaxConverter(sTimeRange.start, sTimeRange.end, sSvrRes) ?? {
            min: setUnitTime(sTimeRange.start),
            max: setUnitTime(sTimeRange.end),
        };
        setBoardTimeMinMax(() => {
            return { min: sTimeMinMax.min, max: sTimeMinMax.max, refresh: true };
        });
        GenChartVariableId();
        return;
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
    const ctrBoardInterval = (aTimeRange: any) => {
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
    };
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
            ctrBoardInterval(sBoardInformation.dashboard.timeRange);
        else sBoardRef && clearInterval(sBoardRef.current);
        // Leaving the board has to stop its timer too. Without this every visit left one behind,
        // still querying the server after the page was gone (#1561).
        return () => clearInterval(sBoardRef.current);
    }, [sBoardInformation]);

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
        const sIsLogin = localStorage.getItem('accessToken');
        if (!sIsLogin) localStorage.setItem('view', JSON.stringify({ path: '/view/' + sParams['*'] }));
        getDshFile(sParams['*']);
        GenChartVariableId();
    }, []);


    // A dialog sits outside the page's regions; one that fails closes and says so rather than
    // taking the page down (#1547).
    const closeFailedDialog = (aClose: (aOpen: boolean) => void) => (aError: Error) => {
        aClose(false);
        showTranslatedToast(Toast.error, t => t('dashboard-errors.dialog-failed.error', { reason: aError?.message ?? String(aError) }));
    };
    return sNotfound || sUnreadable ? (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', position: 'fixed', inset: '16px' }}>
            {sUnreadable ? (
                <span data-testid="dashboard-unreadable">{t('dashboard-view.damaged-file.error')}</span>
            ) : (
                <span data-testid="dashboard-not-found">{t('dashboard-errors.not-found.error')}</span>
            )}
        </div>
    ) : (
        <>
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
                            <Button variant="ghost" size="icon" icon={<MdRefresh size={16} />} onClick={handleRefresh} isToolTip toolTipContent={t('dashboard-controls.refresh.label')} data-testid="refresh" />
                            <Button variant="ghost" size="icon" icon={<VscChevronLeft size={16} />} onClick={() => moveTimeRange('l')} data-testid="shift-backward" />
                            <Button size="sm" variant="ghost" onClick={() => setIsTimeRangeModal(true)} data-testid="time-range">
                                <Calendar style={{ paddingRight: '8px' }} />
                                {sBoardInformation && sBoardInformation.dashboard.timeRange.start ? (
                                    <>
                                        {(typeof sBoardInformation.dashboard.timeRange.start === 'string' &&
                                        (sBoardInformation.dashboard.timeRange.start.includes('now') || sBoardInformation.dashboard.timeRange.start.includes('last'))
                                            ? sBoardInformation.dashboard.timeRange.start
                                            : moment(sBoardInformation.dashboard.timeRange.start).format('yyyy-MM-DD HH:mm:ss')) +
                                            '~' +
                                            (typeof sBoardInformation.dashboard.timeRange.end === 'string' &&
                                            (sBoardInformation.dashboard.timeRange.end.includes('now') || sBoardInformation.dashboard.timeRange.end.includes('last'))
                                                ? sBoardInformation.dashboard.timeRange.end
                                                : moment(sBoardInformation.dashboard.timeRange.end).format('yyyy-MM-DD HH:mm:ss'))}
                                    </>
                                ) : (
                                    <span>{t('dashboard-display.no-time.label')}</span>
                                )}
                            </Button>
                            <Button variant="ghost" size="icon" icon={<VscChevronRight size={16} />} onClick={() => moveTimeRange('r')} data-testid="shift-forward" />
                            <span style={{ width: '1px', height: '18px', margin: '0 6px', background: 'var(--neo-border-color-default, rgba(255, 255, 255, 0.13))' }} />
                            <AutoRefreshControl pValue={sBoardInformation?.dashboard.timeRange.refresh} pOnChange={changeAutoRefresh} pCycleId={sRingCycleId} />
                        </div>
                    </ErrorBoundary>
                </Page.Header>
                <Page.Body ref={sBodyRef}>
                    <ErrorBoundary name="view:board" variant="region">
                        <GridLayout
                            className="layout"
                            useCSSTransforms={false}
                            layout={sBoardInformation && toGridLayout(sBoardInformation.dashboard.panels)}
                            cols={GRID_LAYOUT_COLS}
                            autoSize={true}
                            rowHeight={GRID_LAYOUT_ROW_HEIGHT}
                            width={sBodyRef.current?.clientWidth}
                            isResizable={false}
                            isDraggable={false}
                        >
                            {sBoardInformation &&
                                sBoardInformation.dashboard &&
                                getGridPanels(sBoardInformation.dashboard.panels).map((aItem: any) => {
                                    // A panel the loader could not repair is kept as saved; it shows as its own error card.
                                    const sLoadError = getPanelLoadError(aItem);
                                    const sPosition = toGridPosition(aItem);
                                    return (
                                        <div
                                            key={aItem.id}
                                            data-testid={`panel-${encodeURIComponent(aItem.id)}`}
                                            data-grid={{
                                                x: sIsMobile ? 0 : sPosition.x,
                                                y: sPosition.y,
                                                w: sIsMobile ? sBodyRef.current?.clientWidth : sPosition.w,
                                                h: sPosition.h,
                                            }}
                                        >
                                            {sLoadError ? (
                                                <ErrorCard
                                                    name={`dsh-panel:${aItem.id}`}
                                                    variant="unit"
                                                    title={t('taz-board.unreadable.title')}
                                                    message={t('dashboard-errors.unreadable-message.error', { reason: localizePanelLoadError(sLoadError, t) })}
                                                />
                                            ) : (
                                                <ErrorBoundary name={`dsh-panel:${aItem.id}`} variant="unit" resetKeys={[aItem]}>
                                                    <Panel
                                                        ownerBasePath={sBoardInformation.ownerBasePath}
                                                        pIsView
                                                        pBoardInfo={sBoardInformation}
                                                        pPanelInfo={aItem}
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
        </>
    );
};

export default DashboardView;
