import { BoardClockContext, BoardVariableCommit } from '@/dashboardRuntime/boardClockStore';
import { BoardStartup, boardNeedsRollup, useBoardStartup } from '@/dashboardRuntime/boardStartup';
import { showTranslatedToast } from '@/i18n/LiveText';
import { tqlRangeNotice } from './tqlRangeNotice';
import { localizePanelLoadError } from '@/utils/localizePanelLoadError';
import { useTranslation } from 'react-i18next';
import { useLatest } from './useLatest';
import { removeDashboardPanel } from '@/utils/dashboardSyncGroups';
import { BoardActiveProvider, BoardRefreshChannel } from '@/extensions/host/boardActivity';
import { BoardProviders } from '@/components/dashboard/extensions/BoardProviders';
import { useDashboardGrid } from './useDashboardGrid';
import GridLayout from '@/components/dashboard/controls/GridLayout';
import { useState, useEffect, useCallback, useRef } from 'react';
import './index.scss';
import { useSetRecoilState } from 'recoil';
import { useSelectedTabId, useTabOwner } from '@/features/tabs/runtime';
import { gRollupTableList } from '@/recoil/rollupTablesAtom';
import Panel from './panels/Panel';
import CreatePanel from './createPanel/CreatePanel';
import { TbSquarePlus, Save, SaveAs, MdRefresh, Share } from '@/assets/icons/Icon';
import TimeRangeModal from '../modal/TimeRangeModal';
import AutoRefreshControl from './AutoRefreshControl';
import RangeChips from './RangeChips';
import { boardDistanceSource } from '@/utils/dashboardExport';
import { fetchBlockBaseMinMax, fetchBoardTimeMinMax } from '@/dashboardRuntime/dashboardBaseMinMax';
import { isDistanceAnchorEdge, isDistanceEdgeSet, resolveDistanceRange } from '@/utils/distanceRange';
import { calcRefreshTime, shiftBoardTime } from '@/utils/dashboardUtil';
import { fetchRollupVersion, getRollupTableList } from '@/api/repository/machiot';
import { getId, isEmpty } from '@/utils';
import { GRID_LAYOUT_COLS, GRID_LAYOUT_ROW_HEIGHT } from '@/utils/constants';
import { resolvePanelMinSize } from '@/utils/dashboardPanelMinSize';
import { useOverlapTimeout } from '@/hooks/useOverlapTimeout';
import { useBoardTimeReader } from '@/components/dashboard/useDashboardTimeBounds';
import { boardTimeSourceChanged } from '@/utils/dashboardTimeMinMax';
import { blockBaseSource } from '@/utils/dashboardBaseMinMax';
import { DocumentVersion } from '@/components/screens/library/DocumentTab';
import { Toast } from '@/design-system/components';
import { Variable } from './variable';
import { VariableHeader } from './variable/header';
import { VariablePreview } from './variable/preview';
import { SiVectorworks } from 'react-icons/si';
import { IoMdOptions } from 'react-icons/io';
import ShareModal from './ShareModal';
import { ConfirmModal } from '@/components/modal/ConfirmModal';
import { Button, Input, Page, Drawer, ErrorBoundary, ErrorCard } from '@/design-system/components';
import { uniquePanel, displayGridPanels, displayGridLayout, toGridPosition } from '@/utils/dashboardGridPosition';
import { getPanelLoadError } from '@/utils/CheckDataCompatibility';
import { useShareAvailability } from '@/hooks/useShareAvailability';

// Compare the resolved inputs used by the extent lookup, independent of UI edits and filter IDs.
function distanceQueryKey({ block, keys }: NonNullable<ReturnType<typeof boardDistanceSource>>) {
    const source = blockBaseSource(block, keys);
    const typing = block.customFullTyping;
    const filters = block.useCustom && Array.isArray(block.filter) ? block.filter.map((row: any) =>
        row?.useTyping ? [true, row.typingValue] : [false, row?.useFilter, row?.column, row?.operator, row?.value]) : undefined;
    return JSON.stringify([
        block.type, block.userName, block.table, block.name, block.time, block.timeType, block.timeBaseTime,
        block.tag, block.useCustom, typing?.use, typing?.text, filters, keys, !!source, source?.names,
    ]);
}

const Dashboard = ({ pDragStat, pInfo, pWidth, pHandleSaveModalOpen, pSetIsSaveModal, pIsSave }: any) => {
    const { t } = useTranslation();
    const [panelRevisions, setPanelRevisions] = useState(new Map<string, number>());
    const onPanelEdited = useCallback((id: string) => setPanelRevisions(previous => new Map(previous).set(id, (previous.get(id) ?? 0) + 1)), []);
    const [sTimeRangeModal, setTimeRangeModal] = useState<boolean>(false);
    const [sInitialRangeTab, setInitialRangeTab] = useState<'time' | 'distance'>('time');
    const owner = useTabOwner(pInfo.id);
    const { lockedPanelIds, pendingRows, startLayoutChange, changeLayout } = useDashboardGrid(owner, pInfo.dashboard.panels);
    const setRollupTabls = useSetRecoilState(gRollupTableList);
    // A shared board does not open on a server with HTTP token auth on (#1576): no Share there.
    const sShareAvailable = useShareAvailability();
    const rollupRequired = boardNeedsRollup(pInfo.dashboard.panels, pInfo.dashboard.variables);
    const startup = useBoardStartup(fetchRollupVersion, getRollupTableList, rollupRequired, setRollupTabls);
    const [sCreateModal, setCreateModal] = useState(false);
    const [sPanelId, setPanelId] = useState('');
    // Delete asked from a panel's error card; confirmed like the panel menu's own Delete.
    const [sDeletePanelId, setDeletePanelId] = useState<string | undefined>(undefined);
    const [sThisPanelStatus, setThisPanelStatus] = useState<'create' | 'edit' | undefined>(undefined);
    const [sModifyState, setModifyState] = useState<any>({ id: '', state: false });
    const sIsPanelHeader = pInfo.panelHeader;
    const [sChartVariableId, setChartVariableId] = useState(getId);
    const [refreshChannel] = useState(() => new BoardRefreshChannel());
    const [sBoardTimeMinMax, resolveBoardTime, sourcePending, selectedTime, clock, readClock] = useBoardTimeReader(
        fetchBoardTimeMinMax, () => !!owner.read(), pInfo.dashboard.variables);
    const sActiveTabId = useSelectedTabId();
    const [sVariableModal, setVariableModal] = useState<boolean>(false);
    const [sVariableCollapse, setVariableCollapse] = useState<boolean>(false);
    const [sSelectVariable, setSelectVariable] = useState<string>('ALL');
    const [sShareModal, setShareModal] = useState<boolean>(false);
    // Incremented whenever the refresh timer starts a fresh cycle, to realign the header countdown ring
    // (see the sRefreshDelay effect below). Passed to AutoRefreshControl as pCycleId.
    const [sRingCycleId, setRingCycleId] = useState<number>(0);

    const moveTimeRange = (aItem: string) => {
        if (!selectedTime) return;
        const { start: sStartTime, end: sEndTime } = shiftBoardTime(pInfo.dashboard.timeRange, selectedTime, aItem);
        owner.update(board => ({
            ...board, dashboard: { ...board.dashboard, timeRange: { ...board.dashboard.timeRange, start: sStartTime, end: sEndTime } },
        }));
        handleDashboardTimeRange(sStartTime, sEndTime);
    };
    // Reapplying the same anchors is also a new selection, even when the saved edges do not change.
    const distanceSeqRef = useRef(0);
    const onDistanceCommit = () => { distanceSeqRef.current++; };
    const moveDistanceRange = async (aDir: 'l' | 'r', aReadDraft?: () => any) => {
        const seq = ++distanceSeqRef.current;
        const board = owner.read();
        if (!board) return;
        const boundsBlock = aReadDraft?.();
        if (aReadDraft && !boundsBlock) return;
        const key = readClock().key;
        const sDR = { start: board.dashboard.distanceRange?.start, end: board.dashboard.distanceRange?.end };
        // An anchored edge has to be measured before it can be shifted; shifting then writes plain
        // coordinates, the same way the time arrows turn 'now-3h' into two timestamps.
        const sAnchored = isDistanceAnchorEdge(sDR.start) || isDistanceAnchorEdge(sDR.end);
        let sFrom = Number(sDR.start);
        let sTo = Number(sDR.end);
        if (sAnchored || !isDistanceEdgeSet(sDR.start) || !isDistanceEdgeSet(sDR.end) || !Number.isFinite(sFrom) || !Number.isFinite(sTo)) {
            const source = boardDistanceSource(board.dashboard, boundsBlock);
            if (!source) return;
            const query = distanceQueryKey(source);
            const sBounds = await fetchBlockBaseMinMax(source.block, source.keys);
            const live = owner.read();
            if (!sBounds || !live || key !== readClock().key || seq !== distanceSeqRef.current) return;
            if (live.dashboard.distanceRange?.start !== sDR.start || live.dashboard.distanceRange?.end !== sDR.end) return;
            const draft = aReadDraft?.();
            if (aReadDraft && !draft) return;
            const current = boardDistanceSource(live.dashboard, draft);
            if (!current || query !== distanceQueryKey(current)) return;
            const { from, to } = resolveDistanceRange(sDR.start, sDR.end, sBounds);
            const complete = from !== null && to !== null;
            sFrom = complete ? from : sBounds.min;
            sTo = complete ? to : sBounds.max;
        }
        const sShift = ((sTo - sFrom) / 2) * (aDir === 'l' ? -1 : 1);
        const sNewFrom = Math.round(sFrom + sShift);
        const sNewTo = Math.round(sTo + sShift);
        owner.update(board => ({
            ...board, dashboard: { ...board.dashboard, distanceRange: { start: sNewFrom, end: sNewTo } },
        }));
    };
    const showEditPanel = useCallback((aType: 'create' | 'edit' | undefined, aId?: string) => {
        setThisPanelStatus(aType);
        if (aId) {
            setPanelId(aId);
        }
        setCreateModal(open => !open);
    }, []);
    const GenChartVariableId = () => {
        setChartVariableId(getId());
    };
    const changeDashboardName = (e: any) => {
        owner.update(board => ({ ...board, dashboard: { ...board.dashboard, title: e.target.value } }));
    };
    // Board-wide auto refresh (relocated out of the Time Range modal). Applies to time + distance axes.
    const changeAutoRefresh = (aRefresh: string) => {
        owner.update(board => ({
            ...board, dashboard: { ...board.dashboard, timeRange: { ...board.dashboard.timeRange, refresh: aRefresh } },
        }));
    };
    const HandleRefresh = async (timeRange: any) => {
        const refresh = resolveBoardTime(timeRange.start, timeRange.end, pInfo.dashboard.panels, 'refresh', GenChartVariableId);
        if (rollupRequired) void startup.load();
        await refresh;
    };
    const handleDashboardTimeRange = (start: string | number, end: string | number, kind: 'range' | 'autoRefresh' = 'range') =>
        resolveBoardTime(start, end, pInfo.dashboard.panels, kind);
    const handleTimeSourceChange = (panels: any[]) => {
        const { start, end } = pInfo.dashboard.timeRange;
        return resolveBoardTime(start, end, panels, 'source');
    };

    const latestTimeSourceChange = useLatest(handleTimeSourceChange);
    // Way out of a panel that keeps failing to render: its header (and the delete button in it) is
    // gone along with the rest of the panel, so the error card offers this instead.
    const removePanel = useCallback((aPanelId: string) => {
        const previous = owner.read(true)?.dashboard.panels;
        if (!uniquePanel(previous, aPanelId)) return;
        const updated = owner.update(board => ({ ...board, dashboard: removeDashboardPanel(board.dashboard, aPanelId) }), true);
        if (updated && boardTimeSourceChanged(previous, updated.dashboard.panels, updated.dashboard.timeRange, updated.dashboard.variables?.map((item: any) => item.key))) {
            void latestTimeSourceChange.current(updated.dashboard.panels);
        }
    }, [owner, latestTimeSourceChange]);

    const handleSaveTimeRange = (sStart: any, sEnd: any) => {
        const notice = tqlRangeNotice(pInfo.dashboard.panels, sStart, sEnd, t);
        if (notice) showTranslatedToast(Toast.info, t => t('dashboard-range.tql-last.label'));

        handleDashboardTimeRange(sStart, sEnd);
    };
    // Set initial value
    const commitVariables = (variables: { key: string }[]) => {
        const { start, end } = pInfo.dashboard.timeRange;
        void resolveBoardTime(start, end, pInfo.dashboard.panels, 'variables', GenChartVariableId, variables);
    };
    const initDashboard = useLatest(() => {
        void handleDashboardTimeRange(pInfo.dashboard.timeRange.start, pInfo.dashboard.timeRange.end);
        setVariableCollapse(false);
    });

    useEffect(() => {
        void initDashboard.current();
    }, [initDashboard]);

    const handleSplitPaneSize = (varId: string = 'ALL') => {
        setSelectVariable(varId);
        if (varId !== sSelectVariable && sVariableCollapse) return;
        setVariableCollapse(!sVariableCollapse);
    };

    const sSetIntervalTime = () => {
        if (sThisPanelStatus === 'create' || sThisPanelStatus === 'edit' || sActiveTabId !== pInfo.id) return null;
        if (pInfo.dashboard.timeRange.refresh !== 'Off') return calcRefreshTime(pInfo.dashboard.timeRange.refresh);
        return null;
    };

    const sRefreshDelay = sSetIntervalTime();

    useOverlapTimeout(() => {
        // Restart the ring on the tick itself, not just when the interval changes. `useOverlapTimeout`
        // re-arms `delay` ms after each callback, so its real period is delay + however long the tick
        // takes, while a CSS animation of exactly `delay` never waits for anything — the two drift
        // apart by that difference every cycle. Anchoring the animation here keeps it on the fetch.
        setRingCycleId((aId) => aId + 1);
        handleDashboardTimeRange(pInfo.dashboard.timeRange.start, pInfo.dashboard.timeRange.end, 'autoRefresh');
    }, sRefreshDelay);

    // Bump the countdown ring's cycle id every time the refresh timer starts a fresh cycle — i.e. whenever
    // sRefreshDelay becomes non-null (resuming after the edit-mode pause / tab switch, or an interval change).
    // useOverlapTimeout re-schedules its first fire a full period from that same moment, so restarting the
    // ring from full here keeps the animation aligned with when the data actually refreshes. Skipped while
    // paused (null), since the ring is hidden under the panel-editor overlay then anyway.
    useEffect(() => {
        if (sRefreshDelay != null) setRingCycleId((aId) => aId + 1);
    }, [sRefreshDelay]);

    return (
        <BoardStartup.Provider value={startup}>
            <BoardVariableCommit.Provider value={commitVariables}>
                <Page data-testid="dashboard-board">
                    <Page.Header>
                        <Button.Group style={{ overflow: 'hidden' }}>
                            <Input size="sm" style={{ width: '200px' }} variant="default" value={pInfo.dashboard.title} onChange={changeDashboardName} data-testid="title-input" />
                            {pInfo && pInfo?.dashboard && pInfo?.dashboard?.variables && pInfo?.dashboard?.variables?.length > 0 && (
                                <>
                                    <Button
                                        size="icon"
                                        variant="ghost"
                                        isToolTip
                                        toolTipContent={t('dashboard-controls.variables.label')}
                                        data-testid="variables-toggle"
                                        icon={<IoMdOptions size={16} />}
                                        onClick={() => handleSplitPaneSize()}
                                    />
                                    <ErrorBoundary name="dsh-header:variables" variant="inline" resetKeys={[pInfo.dashboard.variables]}>
                                        <VariablePreview pBoardInfo={pInfo} callback={(selectVarId) => handleSplitPaneSize(selectVarId)} />
                                    </ErrorBoundary>
                                </>
                            )}
                        </Button.Group>
                        <div style={{ display: 'flex', alignItems: 'center' }}>
                            <Button size="icon" variant="ghost" icon={<TbSquarePlus size={16} />} isToolTip toolTipContent={t('dashboard-controls.new-panel.label')} data-testid="new-panel" onClick={() => showEditPanel('create')} />
                            <Button
                                size="icon"
                                variant="ghost"
                                icon={<MdRefresh size={16} />}
                                isToolTip
                                toolTipContent={t('dashboard-controls.refresh.label')}
                                data-testid="refresh"
                                onClick={() => { refreshChannel.emit(); void HandleRefresh(pInfo.dashboard.timeRange); }}
                            />
                            {/* Header controls each keep their own failure (#1547): a range the chips cannot show
                                must not take the panels — or the Save buttons beside them — down with it. */}
                            <ErrorBoundary name="dsh-header:range" variant="inline" resetKeys={[pInfo.dashboard.timeRange, pInfo.dashboard.distanceRange]}>
                            <RangeChips
                                pBoardInfo={pInfo}
                                pOnShiftTime={sourcePending ? undefined : moveTimeRange}
                                pOnShiftDist={moveDistanceRange}
                                pOnEditTime={() => {
                                    setInitialRangeTab('time');
                                    setTimeRangeModal(true);
                                }}
                                pOnEditDist={() => {
                                    setInitialRangeTab('distance');
                                    setTimeRangeModal(true);
                                }}
                            />
                            </ErrorBoundary>
                            <span style={{ width: '1px', height: '18px', margin: '0 6px', background: 'var(--neo-border-color-default, rgba(255, 255, 255, 0.13))' }} />
                            <ErrorBoundary name="dsh-header:refresh" variant="inline" resetKeys={[pInfo.dashboard.timeRange]}>
                                <AutoRefreshControl pValue={pInfo.dashboard.timeRange.refresh} pOnChange={changeAutoRefresh} pCycleId={sRingCycleId} />
                            </ErrorBoundary>
                            <span style={{ width: '1px', height: '18px', margin: '0 6px', background: 'var(--neo-border-color-default, rgba(255, 255, 255, 0.13))' }} />
                            <DocumentVersion tabId={pInfo.id} />
                            <Button size="icon" variant="ghost" isToolTip toolTipContent={t('dashboard-controls.save.label')} data-testid="save" icon={<Save size={16} />} onClick={pHandleSaveModalOpen} />
                            <Button size="icon" variant="ghost" isToolTip toolTipContent={t('dashboard-controls.save-as.label')} data-testid="save-as" icon={<SaveAs size={16} />} onClick={() => pSetIsSaveModal(true)} />
                            {pIsSave && sShareAvailable ? (
                                <Button size="icon" variant="ghost" isToolTip toolTipContent={t('dashboard-controls.share.label')} data-testid="share" icon={<Share size={16} />} onClick={() => setShareModal(true)} />
                            ) : null}
                            <Button
                                size="icon"
                                variant="ghost"
                                isToolTip
                                toolTipContent={t('dashboard-controls.variable-config.label')}
                                data-testid="variable-config"
                                icon={<SiVectorworks size={16} />}
                                onClick={() => setVariableModal(!sVariableModal)}
                            />
                        </div>
                    </Page.Header>
                    {pWidth && (
                        <Page.Body>
                            <BoardClockContext.Provider value={clock}>
                            <BoardProviders
                                key={pInfo.id}
                                active={sActiveTabId === pInfo.id && !sCreateModal}
                                refresh={refreshChannel}
                                sourcePending={sourcePending}
                                boardRange={clock.frame.kind === 'ready' ? sBoardTimeMinMax : null}
                                panels={pInfo.dashboard.panels}
                                groups={pInfo.dashboard.syncGroups}
                            >
                            <GridLayout
                                className="layout"
                                useCSSTransforms={false}
                                layout={pInfo && displayGridLayout(pInfo.dashboard.panels, pendingRows)}
                                cols={GRID_LAYOUT_COLS}
                                autoSize={true}
                                rowHeight={GRID_LAYOUT_ROW_HEIGHT}
                                width={pWidth}
                                onDragStart={startLayoutChange}
                                onDragStop={changeLayout}
                                onResizeStart={startLayoutChange}
                                onResizeStop={changeLayout}
                                draggableHandle=".board-panel-header, .draggable-panel-header"
                                draggableCancel=".draggable-panel-header-menu, .draggable-panel-header-refresh, .draggable-panel-header-menu-icon, button, [role='menu'], [role='menuitem']"
                            >
                                {pInfo.dashboard &&
                                    displayGridPanels(pInfo.dashboard.panels).map(({ panel: aItem, i, readOnly }) => {
                                        // A panel the loader could not repair is kept as saved; it shows as its own error card.
                                        const sLoadError = getPanelLoadError(aItem);
                                        const sPosition = toGridPosition(aItem, pendingRows);
                                        return (
                                            // `minW`/`minH` keep a panel from being dragged down to a size that has no room
                                            // left to grab it by — see `resolvePanelMinSize` for why the floor is capped at
                                            // the panel's own saved size.
                                            <div key={i} aria-readonly={readOnly} data-grid={{ static: readOnly || lockedPanelIds.has(aItem.id), ...sPosition, ...resolvePanelMinSize({ ...aItem, ...sPosition }) }} data-testid={`panel-${encodeURIComponent(i)}`}>
                                                {sLoadError ? (
                                                    <ErrorCard
                                                        name={`dsh-panel:${i}`}
                                                        variant="unit"
                                                        title={t('taz-board.unreadable.title')}
                                                        message={t('taz-board.unreadable-message.label', { reason: localizePanelLoadError(sLoadError, t) })}
                                                        actions={readOnly ? [] : [{ label: t('taz-board.delete-panel.label'), testId: 'delete-panel', onClick: () => setDeletePanelId(aItem.id) }]}
                                                    />
                                                ) : (
                                                    <ErrorBoundary
                                                        name={`dsh-panel:${i}`}
                                                        variant="unit"
                                                        resetKeys={[aItem]}
                                                        actions={readOnly ? [] : [
                                                            { label: t('panel-actions.edit-panel.label'), testId: 'edit-panel', onClick: () => showEditPanel('edit', aItem.id) },
                                                            { label: t('taz-board.delete-panel.label'), testId: 'delete-panel', onClick: () => setDeletePanelId(aItem.id) },
                                                        ]}
                                                    >
                                                        <Panel
                                                            pLoopMode={pInfo.dashboard.timeRange.refresh !== 'Off' || aItem.timeRange?.refresh !== 'Off' ? true : false}
                                                            pDragStat={pDragStat}
                                                            pType={sThisPanelStatus}
                                                            // Extension views receive updated metadata and settings in place so mounted media/players stay alive.
                                                            key={aItem.type === 'Extension' ? 'extension' : panelRevisions.get(aItem.id) ?? 0}
                                                            onPanelEdited={onPanelEdited}
                                                            onRemovePanel={removePanel}
                                                            pShowEditPanel={showEditPanel}
                                                            pBoardInfo={pInfo}
                                                            pReadOnly={readOnly} pPanelInfo={readOnly ? { ...aItem, id: i } : aItem}
                                                            pModifyState={sModifyState}
                                                            pSetModifyState={setModifyState}
                                                            pParentWidth={pWidth}
                                                            pIsHeader={sIsPanelHeader}
                                                            pChartVariableId={sChartVariableId}
                                                            pBoardTimeMinMax={sBoardTimeMinMax}
                                                            pSelectedBoardTime={selectedTime}
                                                            pIsActiveTab={sActiveTabId === pInfo.id}
                                                        />
                                                    </ErrorBoundary>
                                                )}
                                            </div>
                                        );
                                    })}
                            </GridLayout>
                            </BoardProviders>
                            </BoardClockContext.Provider>

                            {isEmpty(pInfo.dashboard.panels) && (
                                <div style={{ display: 'flex', width: '100%', height: 'calc(100% - 10px)', justifyContent: 'center', alignItems: 'center' }}>
                                    <Button
                                        aria-label={t('dashboard-controls.create-panel.label')}
                                        data-testid="create-first-panel"
                                        variant="secondary"
                                        size="lg"
                                        icon={<TbSquarePlus size={60} />}
                                        onClick={() => showEditPanel('create')}
                                        style={{ width: '80px', height: '80px' }}
                                    />
                                </div>
                            )}

                            <Drawer.Root isOpen={sVariableCollapse} onClose={() => setVariableCollapse(false)} position="left" width={300} overlay={false} usePortal={false}>
                                <Drawer.Header>
                                    <span style={{ fontSize: '14px', fontWeight: 600 }}>{t('dashboard-display.variables.label')}</span>
                                    <Drawer.Close onClick={() => setVariableCollapse(false)} />
                                </Drawer.Header>
                                <Drawer.Body>
                                    <ErrorBoundary name="dsh-variables" variant="region">
                                        <VariableHeader pBoardInfo={pInfo} callback={() => setVariableCollapse(false)} pSelectVariable={sSelectVariable} />
                                    </ErrorBoundary>
                                </Drawer.Body>
                            </Drawer.Root>
                        </Page.Body>
                    )}
                </Page>
                {sTimeRangeModal && (
                    <TimeRangeModal ownerTabId={owner.ownerTabId} pUseRecoil={true} pType={'dashboard'} pInitialTab={sInitialRangeTab}
                        pSetTimeRangeModal={setTimeRangeModal} pSaveCallback={handleSaveTimeRange} onDistanceCommit={onDistanceCommit} />
                )}
                {sDeletePanelId !== undefined && (
                    <ConfirmModal
                        pIsDarkMode
                        data-testid="dashboard-panel-delete-confirm"
                        setIsOpen={() => setDeletePanelId(undefined)}
                        pCallback={() => {
                            removePanel(sDeletePanelId);
                            setDeletePanelId(undefined);
                        }}
                        pContents={<div className="body-content">{t('taz-board.delete-confirm.body')}</div>}
                    />
                )}
                {sCreateModal && (
                    <BoardActiveProvider value={sActiveTabId === pInfo.id}>
                        <CreatePanel
                            onPanelEdited={onPanelEdited}
                            pLoopMode={false}
                            pType={sThisPanelStatus}
                            pPanelId={sPanelId}
                            pBoardInfo={pInfo}
                            pSetType={setThisPanelStatus}
                            pSetCreateModal={setCreateModal}
                            pModifyState={sModifyState}
                            pSetModifyState={setModifyState}
                            pMoveTimeRange={sourcePending ? undefined : moveTimeRange}
                            pMoveDistanceRange={moveDistanceRange}
                            onDistanceCommit={onDistanceCommit}
                            pOnSaveTimeRange={handleSaveTimeRange}
                            pSetIsSaveModal={pSetIsSaveModal}
                            pHandleSave={pHandleSaveModalOpen}
                            pBoardTimeMinMax={sBoardTimeMinMax}
                            pChartVariableId={sChartVariableId}
                            pOnTimeSourceChange={handleTimeSourceChange}
                        />
                    </BoardActiveProvider>
                )}
                {sVariableModal && <Variable pBoardInfo={pInfo} pSetModal={setVariableModal} />}
                {sShareModal && <ShareModal isOpen={sShareModal} onClose={() => setShareModal(false)} boardInfo={pInfo} />}
            </BoardVariableCommit.Provider>
        </BoardStartup.Provider>
    );
};
export default function DashboardVisit(props: any) {
    return <Dashboard key={props.pInfo.id} {...props} />;
}
