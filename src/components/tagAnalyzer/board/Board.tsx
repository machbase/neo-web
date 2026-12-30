import type { RangeIssue } from '../panel/rangeControl/rangeRuntime';
import { localizeRangeIssue } from '../panel/rangeControl/localizeRangeIssue';
import { showTranslatedToast } from '@/i18n/LiveText';
import type { RangeState, ResolvedRangeState } from '../panel/rangeControl/rangeControlModel';
import './Board.scss';
import {
    Fragment,
    type ReactNode,
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from 'react';
import { MdHelpOutline as Help } from 'react-icons/md';
import { useTranslation } from 'react-i18next';
import {
    GoArrowBoth,
    PlusCircle,
    Save,
    Refresh,
    SaveAs,
    MdOutlineStackedLineChart,
    LuTimerReset,
} from '@/assets/icons/Icon';
import { DocumentVersion } from '@/components/screens/library/DocumentTab';
import { Button, ErrorBoundary, ErrorCard, Page, Toast } from '@/design-system/components';
import { showFileSaveError } from '@/components/side/FileExplorer/fileSaveError';
import RangeChips from '@/components/dashboard/RangeChips';
import TimeRangeModal from '@/components/modal/TimeRangeModal';
import Panel from '../panel/Panel';
import { HelpModal } from './HelpModal';
import { ConfirmModal } from '@/components/modal/ConfirmModal';
import OverlapModal from '../overlap/OverlapModal';
import { CreatePanelModal } from '../panel/CreatePanelModal';
import { SaveAsModal } from '../persistence/SaveAsModal';
import { useBoardSave, type BoardSaveNotice, type SavedBoardOptions } from './useBoardSave';
import { localizeTazPanelError } from '../persistence/tazPanelError';
import type { BoardInfo, UnreadableTazPanel } from './boardModel';
import type { PanelInfo } from '../panel/panelModel';
import { getSeriesListAxisKind } from '../seriesModel';
import type { RollupTableMap } from '../api/rollupMetadata';
import {
    isRangeExpressionEmpty,
    type AxisKind,
    type AxisRange,
    type RangeExpressionInput,
} from '../rangeExpression/rangeModel';
import { getEnclosingRange } from '../rangeExpression/rangeArithmetic';
import { normalizeTagAnalyzerRangeValue, parseRangeInputValue } from '../rangeExpression/rangeInput';

import type { PanelBroadcastRequests } from '../panel/rangeControl/rangeRuntime';
import { useBoardState } from './useBoardState';
import { useBoardOverlapSelection } from './useBoardOverlapSelection';
import { Inline, Text } from '../ui/Presentation';

export default function Board({
    info,
    isActiveTab,
    onSavedBoard,
    onSaveDocument,
    onFileSaved,
    onUnsavedChangesChange,
    onRuntimeChange,
    getSaveBoards,
    pendingShortcut,
    rollupTableList,
}: BoardProps) {
    const { t } = useTranslation();
    const [sIsHelpModalOpen, setIsHelpModalOpen] = useState(false);
    const [sBoardRangeModalOpenedAt, setBoardRangeModalOpenedAt] = useState<
        number | undefined
    >(undefined);
    const [sIsNewPanelModalOpen, setIsNewPanelModalOpen] = useState(false);
    // Delete asked from a panel's error card — the panel's own delete button went down with it.
    const [sDeletePanelKey, setDeletePanelKey] = useState<string | undefined>(undefined);
    const [sDeleteUnreadableIndex, setDeleteUnreadableIndex] = useState<number | undefined>(undefined);
    const [sBoardRangeKind, setBoardRangeKind] = useState<AxisKind>(() =>
        getInitialBoardRangeKind(info),
    );
    const [sPanelBroadcastRequests, setPanelBroadcastRequests] =
        useState<PanelBroadcastRequests>(() => ({
            rangeRequests: {
                board: {
                    time: { input: info.boardTimeRange, applyVersion: 0 },
                    numeric: { input: info.boardNumericRange, applyVersion: 0 },
                },
            },
            commandVersions: {
                refreshDataVersion: 0,
                refreshRangeVersion: 0,
                expandFullRangeVersion: 0,
            },
        }));
    const sReportedBroadcastErrorsRef = useRef(new Set<string>());
    const {
        state: sBoardState,
        infoForSave: sBoardInfoForSave,
        commands: {
            setBoardRange,
            applyPanelInfo,
            appendPanel,
            removePanel,
            removeUnreadablePanel,
            setPanelOverlapSelected,
            setPanelRange,
            applySaveResult,
        },
    } = useBoardState(info);
    useLayoutEffect(() => { onRuntimeChange?.(sBoardInfoForSave); }, [onRuntimeChange, sBoardInfoForSave]);
    const sBoardInfo = sBoardState.info;
    const sPanels = sBoardInfo.panels;
    const sPanelRanges = sBoardState.panelRanges;
    const overlap = useBoardOverlapSelection(
        sPanels,
        sPanelRanges,
        setPanelOverlapSelected,
    );
    const { closeOverlapChart } = overlap;
    const sTimePanelRangeReference = getBoardRangeReference(
        sPanels,
        sPanelRanges,
        'time',
    );
    const sTimeRangeReference = sTimePanelRangeReference ??
        createBoardRangeEditorReference(sBoardRangeModalOpenedAt ?? Date.now());
    const sNumericPanelRangeReference = getBoardRangeReference(
        sPanels,
        sPanelRanges,
        'numeric',
    );
    const sTimeEdges = {
        start: getBoardTimeEdge(sBoardInfo.boardTimeRange.start),
        end: getBoardTimeEdge(sBoardInfo.boardTimeRange.end),
    };
    const sRangeChipsBoardInfo = {
        dashboard: {
            timeRange: sTimeEdges,
            distanceRange: sBoardInfo.boardNumericRange,
        },
    };
    const reportBroadcastError = useCallback(
        (broadcastKey: string, issue: RangeIssue): void => {
            const sErrorKey = `${broadcastKey}\0${JSON.stringify(issue)}`;
            if (sReportedBroadcastErrorsRef.current.has(sErrorKey)) {
                return;
            }

            sReportedBroadcastErrorsRef.current.add(sErrorKey);
            showTranslatedToast(Toast.error, t => localizeRangeIssue(issue, t));
        },
        [],
    );
    const handleSaveNotice = useCallback((notice: BoardSaveNotice): void => {
        if (notice.kind === 'save-success') {
            showTranslatedToast(Toast.success, t => t('taz-board.save-success.success'), {
                testId: 'tag-analyzer-save-success-toast',
            });
            return;
        }
        if (notice.kind === 'tree-refresh-error') {
            showTranslatedToast(Toast.error, t => t('taz-board.tree-refresh-error.error'));
            return;
        }
        if (notice.code) showFileSaveError(notice.code);
        else if (notice.reason != null) Toast.error(notice.reason);
        else showTranslatedToast(Toast.error, t => t('taz-board.save-error.error'));
    }, []);
    const boardSave = useBoardSave({
        board: sBoardInfoForSave,
        isActive: isActiveTab,
        pendingShortcut,
        applySaveResult,
        onSavedBoard,
        onSaveDocument,
        onFileSaved,
        onSaveNotice: handleSaveNotice,
        getSaveBoards,
    });

    useEffect(() => {
        onUnsavedChangesChange?.(boardSave.hasUnsavedChanges);
    }, [boardSave.hasUnsavedChanges, onUnsavedChangesChange]);

    useEffect(() => {
        if (isActiveTab) return;

        setIsHelpModalOpen(false);
        setBoardRangeModalOpenedAt(undefined);
        setIsNewPanelModalOpen(false);
        closeOverlapChart();
    }, [closeOverlapChart, isActiveTab]);

    function applyBoardRange(
        rangeKind: AxisKind,
        rangeInput: RangeExpressionInput,
    ): void {
        setBoardRange(rangeKind, rangeInput);
        setPanelBroadcastRequests((current) => ({
            ...current,
            rangeRequests: {
                ...current.rangeRequests,
                board: {
                    ...current.rangeRequests.board,
                    [rangeKind]: {
                        input: rangeInput,
                        applyVersion:
                            current.rangeRequests.board[rangeKind].applyVersion + 1,
                    },
                },
            },
        }));
    }

    function broadcastPanelCommand(
        command: keyof PanelBroadcastRequests['commandVersions'],
    ): void {
        setPanelBroadcastRequests((current) => ({
            ...current,
            commandVersions: {
                ...current.commandVersions,
                [command]: current.commandVersions[command] + 1,
            },
        }));
    }

    function shiftBoardRange(rangeKind: AxisKind, direction: 'l' | 'r'): void {
        const reference = rangeKind === 'time'
            ? sTimePanelRangeReference
            : sNumericPanelRangeReference;
        // Before any panel has a range there is no width to move by; the editor placeholder is not one.
        if (!reference) return;
        const width = reference.currentRange.end - reference.currentRange.start;
        const offset = width * (direction === 'l' ? -1 : 1);
        applyBoardRange(rangeKind, {
            start: normalizeTagAnalyzerRangeValue(reference.currentRange.start + offset, rangeKind === 'numeric'),
            end: normalizeTagAnalyzerRangeValue(reference.currentRange.end + offset, rangeKind === 'numeric'),
        });
    }

    const handleSetGlobalRange = useCallback((
        axisKind: AxisKind,
        globalRange: RangeState,
    ): void => {
        setPanelBroadcastRequests((current) => ({
            ...current,
            rangeRequests: {
                ...current.rangeRequests,
                global: {
                    axisKind,
                    range: globalRange,
                    applyVersion:
                        (current.rangeRequests.global?.applyVersion ?? 0) + 1,
                },
            },
        }));
    }, []);

    const sHeaderActions = [
        {
            key: 'refresh-data',
            'data-testid': 'refresh-data-button',
            'aria-label': t('taz-board.refresh-data-aria.aria-label'),
            toolTipContent: t('taz-board.refresh-data.label'),
            icon: <Refresh size={15} />,
            onClick: () => broadcastPanelCommand('refreshDataVersion'),
        },
        {
            key: 'refresh-range',
            'data-testid': 'refresh-range-button',
            'aria-label': t('taz-board.refresh-ranges-aria.aria-label'),
            toolTipContent: t('taz-board.refresh-ranges.label'),
            icon: <LuTimerReset size={16} />,
            onClick: () => broadcastPanelCommand('refreshRangeVersion'),
        },
        {
            key: 'expand-full-range',
            'data-testid': 'expand-full-range-button',
            'aria-label': t('taz-board.full-range.label'),
            toolTipContent: t('taz-board.full-range.label'),
            icon: <GoArrowBoth size={15} />,
            onClick: () =>
                broadcastPanelCommand('expandFullRangeVersion'),
        },
        {
            key: 'save',
            'data-testid': 'save-button',
            'aria-label': t('taz-board.save-aria.aria-label'),
            className: boardSave.hasUnsavedChanges
                ? 'tag-analyzer-board-header__save-button--unsaved'
                : undefined,
            toolTipContent: boardSave.hasUnsavedChanges
                ? t('taz-board.save-runtime.label')
                : t('taz-board.save.label'),
            icon: <Save size={16} />,
            onClick: () => void boardSave.save(),
        },
        {
            key: 'save-as',
            'data-testid': 'save-as-button',
            toolTipContent: t('taz-board.save-as.label'),
            'aria-label': t('taz-board.save-as-aria.aria-label'),
            icon: <SaveAs size={16} />,
            onClick: boardSave.openSaveAs,
        },
        {
            key: 'overlap',
            'data-testid': 'overlap-button',
            toolTipContent: overlap.compatibilityMessage ?? t('taz-board.overlap.label'),
            'aria-label': t('taz-board.overlap-aria.aria-label'),
            icon: <MdOutlineStackedLineChart size={16} />,
            onClick: overlap.openOverlapChart,
            disabled: !overlap.canOpenOverlapChart,
        },
        {
            key: 'help',
            'data-testid': 'help-button',
            toolTipContent: t('taz-board.help.label'),
            icon: <Help size={16} />,
            onClick: () => setIsHelpModalOpen(true),
            'aria-label': t('taz-board.help-aria.aria-label'),
        },
    ];

    return (
        <>
            <Page.Header>
                <Inline gap={12}
                    className="tag-analyzer-board-header"
                    data-testid="board-header"
                    data-board-id={sBoardInfo.id}
                >
                    <Page.Space />
                    {boardSave.hasUnsavedChanges && (
                        <Text variant="label" tone="warning" className="tag-analyzer-board-header__unsaved-message">
                            {t('taz-board.unsaved.label')}
                        </Text>
                    )}
                    <Button.Group className="tag-analyzer-board-header__actions">
                        {/* The range display keeps its own failure (#1547); the panels and Save stay usable. */}
                        <ErrorBoundary name="taz-header:range" variant="inline" resetKeys={[sRangeChipsBoardInfo]}>
                        <RangeChips
                            pBoardInfo={sRangeChipsBoardInfo}
                            pOnShiftTime={(direction) => shiftBoardRange('time', direction)}
                            pOnShiftDist={(direction) => shiftBoardRange('numeric', direction)}
                            pOnEditTime={() => {
                                setBoardRangeKind('time');
                                setBoardRangeModalOpenedAt(Date.now());
                            }}
                            pOnEditDist={() => {
                                setBoardRangeKind('numeric');
                                setBoardRangeModalOpenedAt(Date.now());
                            }}
                        />
                        </ErrorBoundary>
                        {sHeaderActions.map(({ key, ...buttonProps }) => (
                            <Fragment key={key}>
                                {key === 'save' ? <DocumentVersion tabId={sBoardInfo.id} /> : null}
                                <Button
                                    size="icon"
                                    variant="ghost"
                                    isToolTip
                                    {...buttonProps}
                                />
                            </Fragment>
                        ))}
                    </Button.Group>
                </Inline>
            </Page.Header>
            <Page.Body>
                {withUnreadableCards(
                    sPanels.map((sPanelInfo) => (
                        <Page.ContentBlock key={sPanelInfo.key} pHoverNone>
                            <ErrorBoundary
                                name={`taz-panel:${sPanelInfo.key}`}
                                variant="unit"
                                resetKeys={[sPanelInfo]}
                                actions={[{ label: t('taz-board.delete-panel.label'), testId: 'delete-panel', onClick: () => setDeletePanelKey(sPanelInfo.key) }]}
                            >
                                <Panel
                                    panelInfo={sPanelInfo}
                                    rangeState={sPanelRanges[sPanelInfo.key]}
                                    broadcastRequests={sPanelBroadcastRequests}
                                    isActive={isActiveTab}
                                    hasUnsavedBoardChanges={boardSave.hasUnsavedChanges}
                                    rollupTableList={rollupTableList}
                                    onPanelRangeStateChange={setPanelRange}
                                    onBroadcastError={reportBroadcastError}
                                    onApplyPanelInfo={applyPanelInfo}
                                    onSetGlobalRange={handleSetGlobalRange}
                                    onDeletePanel={removePanel}
                                    onToggleOverlap={overlap.togglePanelOverlap}
                                />
                            </ErrorBoundary>
                        </Page.ContentBlock>
                    )),
                    sBoardInfo.unreadablePanels,
                    (aUnreadable) => (
                        <Page.ContentBlock key={`unreadable-${aUnreadable.index}`} pHoverNone>
                            <ErrorCard
                                name={`taz-panel:unreadable-${aUnreadable.index}`}
                                variant="unit"
                                title={t('taz-board.unreadable.title')}
                                message={t('taz-board.unreadable-message.label', { reason: localizeTazPanelError(aUnreadable.error, aUnreadable.localError, t) })}
                                actions={[{ label: t('taz-board.delete-panel.label'), testId: 'delete-panel', onClick: () => setDeleteUnreadableIndex(aUnreadable.index) }]}
                            />
                        </Page.ContentBlock>
                    ),
                )}
                <Page.ContentBlock pHoverNone>
                    <Button
                        data-testid="create-panel-button"
                        variant="secondary"
                        fullWidth
                        shadow
                        icon={<PlusCircle size={16} />}
                        onClick={() => setIsNewPanelModalOpen(true)}
                        style={{ height: '60px' }}
                    >
                        {t('taz-board.new-chart.label')}
                    </Button>
                    {sIsNewPanelModalOpen && (
                        <CreatePanelModal
                            rollupTableList={rollupTableList}
                            onClose={() => setIsNewPanelModalOpen(false)}
                            onCreatePanel={appendPanel}
                        />
                    )}
                </Page.ContentBlock>
            </Page.Body>
            {sDeleteUnreadableIndex !== undefined && (
                <ConfirmModal
                    data-testid="tag-analyzer-delete-panel-dialog"
                    pIsDarkMode
                    setIsOpen={() => setDeleteUnreadableIndex(undefined)}
                    pCallback={() => {
                        removeUnreadablePanel(sDeleteUnreadableIndex);
                        setDeleteUnreadableIndex(undefined);
                    }}
                    pContents={<div className="body-content">{t('taz-board.delete-confirm.body')}</div>}
                />
            )}
            {sDeletePanelKey !== undefined && (
                <ConfirmModal
                    data-testid="tag-analyzer-delete-panel-dialog"
                    pIsDarkMode
                    setIsOpen={() => setDeletePanelKey(undefined)}
                    pCallback={() => {
                        removePanel(sDeletePanelKey);
                        setDeletePanelKey(undefined);
                    }}
                    pContents={<div className="body-content">{t('taz-board.delete-confirm.body')}</div>}
                />
            )}
            {sIsHelpModalOpen && (
                <HelpModal
                    onClose={() => setIsHelpModalOpen(false)}
                />
            )}
            {sBoardRangeModalOpenedAt !== undefined && (
                <TimeRangeModal
                    key={sBoardRangeKind}
                    pUseRecoil={false}
                    pAllowNegativeTime
                    pLockTab={sBoardRangeKind === 'numeric' ? 'distance' : 'time'}
                    pStartTime={sBoardRangeKind === 'numeric'
                        ? sBoardInfo.boardNumericRange.start || sNumericPanelRangeReference?.currentRange.start || 0
                        : getTimeModalEdge(sTimeEdges.start, sTimeRangeReference.currentRange.start, 'now-1h')}
                    pEndTime={sBoardRangeKind === 'numeric'
                        ? sBoardInfo.boardNumericRange.end || sNumericPanelRangeReference?.currentRange.end || 0
                        : getTimeModalEdge(sTimeEdges.end, sTimeRangeReference.currentRange.end, 'now')}
                    pBounds={sBoardRangeKind === 'numeric' && sNumericPanelRangeReference
                        ? { min: sNumericPanelRangeReference.fullRange.start, max: sNumericPanelRangeReference.fullRange.end }
                        : null}
                    pSetTime={() => undefined}
                    pSetTimeRangeModal={(open) => {
                        if (!open) setBoardRangeModalOpenedAt(undefined);
                    }}
                    pSaveCallback={(start, end) => applyBoardRange(sBoardRangeKind, {
                        start: normalizeTagAnalyzerRangeValue(start, sBoardRangeKind === 'numeric'),
                        end: normalizeTagAnalyzerRangeValue(end, sBoardRangeKind === 'numeric'),
                    })}
                />
            )}
            {isActiveTab && boardSave.isSaveAsOpen && (
                <SaveAsModal
                    initialDirectoryPath={sBoardInfo.path}
                    initialFileName={sBoardInfo.name}
                    onClose={boardSave.closeSaveAs}
                    onSaveAs={boardSave.saveAs}
                    getSaveBoards={getSaveBoards}
                />
            )}
            {isActiveTab && overlap.openSession && (
                <OverlapModal
                    initialPanels={overlap.openSession.panels}
                    isNumericXAxis={overlap.openSession.isNumericXAxis}
                    includeZeroInYAxisRange={
                        overlap.openSession.includeZeroInYAxisRange
                    }
                    onClose={overlap.closeOverlapChart}
                />
            )}
        </>
    );
}

// -------------------- Local --------------------

type BoardProps = {
    pendingShortcut?: { current: boolean };
    info: BoardInfo;
    isActiveTab: boolean;
    onSavedBoard: (savedBoard: BoardInfo, opts: SavedBoardOptions) => BoardInfo | void;
    /** Saves the tab as its My workspace document's next version. */
    onSaveDocument?: (tabId: string) => Promise<unknown>;
    onRuntimeChange?: (board: BoardInfo) => void;
    getSaveBoards?: () => BoardInfo[];
    onFileSaved: (directoryPath: string, fileName: string) => Promise<void>;
    /** The edits live in this board; the tab and OPEN EDITORS learn of them only through this. */
    onUnsavedChangesChange?: (hasUnsavedChanges: boolean) => void;
    rollupTableList: RollupTableMap;
};

function getInitialBoardRangeKind(info: BoardInfo): AxisKind {
    if (
        isRangeExpressionEmpty(info.boardTimeRange) &&
        !isRangeExpressionEmpty(info.boardNumericRange)
    ) {
        return 'numeric';
    }

    const sPanelAxisKinds = info.panels.map((panel) =>
        getSeriesListAxisKind(panel.query.tagSet),
    );
    return sPanelAxisKinds.includes('numeric') &&
        !sPanelAxisKinds.includes('time')
        ? 'numeric'
        : 'time';
}

function getBoardTimeEdge(value: string): string | number {
    const numeric = Number(value);
    if (value.trim() === '' || !Number.isFinite(numeric)) return value;
    // Bare numeric inputs in older TAZ files include four-digit calendar years.
    return parseRangeInputValue(value, 'time') ?? numeric;
}

function getTimeModalEdge(
    value: string | number,
    fallback: number,
    emptyFallback: string,
): string | number {
    if (typeof value === 'number') return value;
    const trimmed = value.trim();
    if (trimmed === '') return emptyFallback;
    if (trimmed.includes('now') || trimmed.includes('last')) return trimmed;
    return trimmed.includes('first') ? fallback : value;
}

function getBoardRangeReference(
    panels: PanelInfo[],
    panelRanges: Record<string, ResolvedRangeState | undefined>,
    axisKind: AxisKind,
): { currentRange: AxisRange; fullRange: AxisRange } | undefined {
    let currentRange: AxisRange | undefined;
    let fullRange: AxisRange | undefined;

    for (const panel of panels) {
        if (getSeriesListAxisKind(panel.query.tagSet) !== axisKind) continue;

        const rangeState = panelRanges[panel.key];
        if (!rangeState) continue;

        const navigatorRange = rangeState.range.navigatorRange;
        currentRange = currentRange
            ? getEnclosingRange(currentRange, navigatorRange)
            : navigatorRange;
        fullRange = fullRange
            ? getEnclosingRange(fullRange, rangeState.fullRange)
            : rangeState.fullRange;
    }

    return currentRange && fullRange
        ? { currentRange, fullRange }
        : undefined;
}

function createBoardRangeEditorReference(
    openedAt: number,
): { currentRange: AxisRange; fullRange: AxisRange } {
    const range = { start: 0, end: openedAt };

    return { currentRange: range, fullRange: range };
}

/** The panel cards with the cards of unreadable panels put back at their place in the file (#1547). */
function withUnreadableCards(
    cards: ReactNode[],
    unreadablePanels: UnreadableTazPanel[] | undefined,
    renderUnreadable: (panel: UnreadableTazPanel) => ReactNode,
): ReactNode[] {
    if (!unreadablePanels?.length) return cards;
    const sCards = [...cards];
    [...unreadablePanels]
        .sort((a, b) => a.index - b.index)
        .forEach((panel) => sCards.splice(Math.min(panel.index, sCards.length), 0, renderUnreadable(panel)));
    return sCards;
}
