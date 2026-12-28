import { useTranslation } from 'react-i18next';
import { useState, useEffect, useCallback, useRef } from 'react';
import { WorkSheetEditor, type WorksheetCellAction } from './WorkSheetEditor';
import { useTabById, useTabOwner, TabTargetDatabaseResolver, type TabTargetDatabaseValue } from '@/features/tabs/runtime';
import { isPlainObject } from '@/components/tagAnalyzer/objectGuards';
import {
    createWorksheetEditorDocument, deleteCellAt, insertCellAt, moveCell, patchCellAt, resizeCellAt,
    toWorksheetDocument, type WorksheetCell, type WorksheetEditorDocument,
} from '@/features/tabs/codecs/wrkCodec';
import { Save, SaveAs, IoPlayForwardSharp } from '@/assets/icons/Icon';
import { FaStop } from 'react-icons/fa';
import { DocumentVersion } from '@/components/screens/library/DocumentTab';
import { Button, ErrorBoundary, ErrorCard, Page } from '@/design-system/components';
import { getWorksheetCellIssue, getWorksheetCellLoadError } from './worksheetCell';
import { localizeWorksheetCellIssue } from './localizeWorksheetCellIssue';
import { RiTimeZoneLine } from 'react-icons/ri';
import { TimeZoneModal } from '../modal/TimeZoneModal';
import { ConfirmModal } from '../modal/ConfirmModal';
import { TargetDatabaseChip } from '@/components/database/targetDatabase';
import { touchRecentDatabase } from '@/utils/targetDatabaseStore';

const newCell = () => ({ type: 'mrk', contents: '' });

interface WorkSheetProps {
    pIsActiveTab: boolean;
    pId: string;
    pSheet?: readonly WorksheetCell[];
    pHandleSaveModalOpen: () => void;
    setIsSaveModal: React.Dispatch<React.SetStateAction<boolean>>;
}

export const WorkSheet = (props: WorkSheetProps) => (
    <TabTargetDatabaseResolver>{database => <Sheet {...props} database={database} />}</TabTargetDatabaseResolver>
);

const Sheet = (props: WorkSheetProps & { database: TabTargetDatabaseValue }) => {
    const { t } = useTranslation();
    const { pIsActiveTab, pId, pSheet, pHandleSaveModalOpen, setIsSaveModal } = props;
    const owner = useTabOwner(pId);
    const board = useTabById(owner.ownerTabId);
    const basePath = board?.path ? board.path + board.name : '';
    // Tab store owns the raw cells. Only the editor needs keys, including for damaged or duplicate slots.
    const [sWorkSheets, setWorkSheets] = useState<WorksheetEditorDocument>(() =>
        createWorksheetEditorDocument(pSheet?.length ? pSheet : [newCell()])
    );
    const sCurrentSheet = useRef(sWorkSheets);
    const [sRunQueue, setRunQueue] = useState<string[]>([]);
    const sAllRunCodeStatus = sRunQueue.length > 0;
    const [sRunningKeys, setRunningKeys] = useState<string[]>([]);
    const sCanStop = sAllRunCodeStatus || sRunningKeys.length > 0;
    const [sFailedCellKeys, setFailedCellKeys] = useState<string[]>([]);
    const [sDeleteCellKey, setDeleteCellKey] = useState<string>();
    const [sTimeRange, setTimeRange] = useState('2006-01-02 15:04:05');
    const [sTimeZone, setTimeZone] = useState('LOCAL');
    const [sIsTimeZoneModal, setIsTimeZoneModal] = useState<boolean>(false);
    /**
     * One target database for the whole worksheet, applied from the header to every SQL cell —
     * the same shape as the time format and zone beside it, and it travels the same prop path.
     * This setting belongs to the tab and never goes into the worksheet file.
     */
    const {
        targetDatabase: sTargetDb,
        setTargetDatabase: setTargetDb,
        databases: sDatabaseList,
        sessionDatabase: sSessionDb,
        reload: reloadDatabases,
    } = props.database;

    const handleChangeTargetDb = (aDatabase: string | null) => {
        setTargetDb(aDatabase);
        if (aDatabase) touchRecentDatabase(aDatabase);
    };
    const [sCurrentScrollTop, setCurrentScrollTop] = useState<number>(0);
    const worksheetBodyRef = useRef<HTMLDivElement>(null);
    const userScrollingRef = useRef(false);
    const scrollTimeoutRef = useRef<NodeJS.Timeout>();
    const SCROLL_GAP = 10;
    const LAST_CHILD_DELAY = 1000; // 1s
    const USER_SCROLL_DELAY = 1000; // 1s

    const handleProcessing = useCallback((viewKey: string, running: boolean) => {
        setRunningKeys((keys) => running ? [...keys, viewKey] : keys.filter((key) => key !== viewKey));
    }, []);

    const handleScrollToElement = useCallback(
        (targetScrollTop: number, isLastChild: boolean = false, forceScroll: boolean = false) => {
            if (!worksheetBodyRef?.current) return;
            // Skip auto-scroll if user is manually scrolling
            if (userScrollingRef.current) return;
            // Skip scroll if target is above current position, unless forceScroll is true
            if (!forceScroll && targetScrollTop <= sCurrentScrollTop) return;

            const executeScroll = () => {
                if (worksheetBodyRef.current) {
                    const newScrollTop = isLastChild ? targetScrollTop * 2 : targetScrollTop - SCROLL_GAP;

                    if (isLastChild) {
                        setTimeout(() => {
                            worksheetBodyRef?.current?.scrollTo({
                                top: newScrollTop,
                                behavior: 'smooth',
                            });
                        }, LAST_CHILD_DELAY);
                    } else {
                        worksheetBodyRef.current.scrollTo({
                            top: newScrollTop,
                            behavior: 'smooth',
                        });
                    }
                    setCurrentScrollTop(targetScrollTop);
                }
            };
            executeScroll();
        },
        [sCurrentScrollTop]
    );

    // Track scroll position
    useEffect(() => {
        const element = worksheetBodyRef.current;
        if (!element) return;

        const handleScroll = () => {
            setCurrentScrollTop(element.scrollTop);
        };

        element.addEventListener('scroll', handleScroll);
        return () => element.removeEventListener('scroll', handleScroll);
    }, []);

    // Detect user manual scroll and pause auto-scroll
    useEffect(() => {
        const element = worksheetBodyRef.current;
        if (!element) return;

        // Reset user scrolling state when all run code ends
        if (!sAllRunCodeStatus) {
            userScrollingRef.current = false;
            if (scrollTimeoutRef.current) {
                clearTimeout(scrollTimeoutRef.current);
                scrollTimeoutRef.current = undefined;
            }
            return;
        }

        const handleUserInput = () => {
            userScrollingRef.current = true;

            if (scrollTimeoutRef.current) {
                clearTimeout(scrollTimeoutRef.current);
            }

            scrollTimeoutRef.current = setTimeout(() => {
                userScrollingRef.current = false;
            }, USER_SCROLL_DELAY);
        };

        element.addEventListener('wheel', handleUserInput, { passive: true });
        element.addEventListener('touchmove', handleUserInput, { passive: true });

        return () => {
            element.removeEventListener('wheel', handleUserInput);
            element.removeEventListener('touchmove', handleUserInput);
        };
    }, [sAllRunCodeStatus]);

    // Disable browser scroll restoration to prevent auto-scroll on initial load
    useEffect(() => {
        if ('scrollRestoration' in window.history) {
            const originalScrollRestoration = window.history.scrollRestoration;
            window.history.scrollRestoration = 'manual';

            return () => {
                window.history.scrollRestoration = originalScrollRestoration;
            };
        }
    }, []);

    const handleCellAction = (viewKey: string, action: WorksheetCellAction) => {
        // Several editor events can arrive before React renders the first one.
        const current = sCurrentSheet.current;
        const index = current.findIndex((entry) => entry.viewKey === viewKey);
        if (index < 0) return;
        let next: WorksheetEditorDocument;
        switch (action.event) {
            case 'LocUp':
            case 'LocDown':
                next = moveCell(current, index, index + (action.event === 'LocUp' ? -1 : 1));
                break;
            case 'AddTop':
            case 'AddBottom':
                next = insertCellAt(current, index + (action.event === 'AddTop' ? 0 : 1), newCell());
                break;
            case 'Delete':
                if (current.length === 1) return;
                next = deleteCellAt(current, index);
                setFailedCellKeys((keys) => keys.filter((key) => key !== viewKey));
                break;
            case 'Edit':
                next = patchCellAt(current, index, action.patch);
                break;
            case 'Resize':
                next = resizeCellAt(current, index, action.height, action.lineHeight);
                break;
        }
        if (next === current) return;
        sCurrentSheet.current = next;
        setWorkSheets(next);
        const sheet = toWorksheetDocument(next);
        owner.update(board => ({ ...board, sheet }));
    };

    // Keep the order chosen at Run all, even if cells move while a request is in flight.
    // A completion from an interrupted run cannot advance a newer run of the same cell.
    const handleAllRunCode = (viewKey: string, success: boolean) => {
        setRunQueue((queue) => {
            if (queue !== sRunQueue || queue[0] !== viewKey) return queue;
            if (!success) return [];
            const live = new Set(sCurrentSheet.current.map((entry) => entry.viewKey));
            return queue.slice(1).filter((key) => live.has(key));
        });
    };
    useEffect(() => {
        if (!sRunQueue.length) return;
        const target = sWorkSheets.find(({ viewKey }) => viewKey === sRunQueue[0]);
        if (!target || getWorksheetCellLoadError(target.cell) || sFailedCellKeys.includes(target.viewKey)) setRunQueue([]);
    }, [sRunQueue, sWorkSheets, sFailedCellKeys]);

    // One console line per unreadable slot, even after moving it.
    const sReportedCellsRef = useRef(new Set<string>());
    useEffect(() => {
        sWorkSheets.forEach(({ cell, viewKey }, index) => {
            const error = getWorksheetCellLoadError(cell);
            if (!error || sReportedCellsRef.current.has(viewKey)) return;
            sReportedCellsRef.current.add(viewKey);
            console.error('[WorksheetLoad]', `cell ${index + 1} kept as saved: ${error}`);
        });
    }, [sWorkSheets]);
    const handleTimeZone = (time: { timeFormat: string; timeZone: string }) => {
        setTimeRange(time.timeFormat);
        setTimeZone(time.timeZone);
        setIsTimeZoneModal(false);
    };
    const handleAllRun = () => {
        const element = worksheetBodyRef.current;
        if (element) {
            element.scrollTop = 0;
            setCurrentScrollTop(0);
        }

        setRunQueue(sWorkSheets.map(({ viewKey }) => viewKey));
    };

    return (
        <>
            <Page data-testid="worksheet">
                <Page.Header>
                    <Button
                        size="sm"
                        variant="ghost"
                        isToolTip
                        toolTipContent={t(sCanStop ? 'worksheet-page.stop-code.label' : 'worksheet-page.run-code.label')}
                        data-testid={sCanStop ? 'stop-all' : 'run-all'}
                        icon={sCanStop ? <FaStop /> : <IoPlayForwardSharp />}
                        onClick={sCanStop ? () => setRunQueue([]) : handleAllRun}
                    />
                    <div className="editor-header-actions">
                        <Button.Group>
                            {/* Only where there is a choice to make — an empty catalogue is every pre-v8.7 server. */}
                            {sDatabaseList.length > 1 ? (
                                <TargetDatabaseChip
                                    sessionDatabase={sSessionDb}
                                    databases={sDatabaseList}
                                    value={sTargetDb}
                                    onChange={handleChangeTargetDb}
                                    onOpen={reloadDatabases}
                                />
                            ) : null}
                            <Button
                                size="sm"
                                variant="ghost"
                                isToolTip
                                toolTipContent={t('worksheet-page.time-format.label')}
                                icon={<RiTimeZoneLine size={18} />}
                                onClick={() => setIsTimeZoneModal(!sIsTimeZoneModal)}
                            />
                        </Button.Group>
                        <span className="editor-header-divider" />
                        <Button.Group>
                            <DocumentVersion tabId={pId} />
                            <Button size="sm" variant="ghost" isToolTip toolTipContent={t('taz-board.save.label')} data-testid="save" icon={<Save size={18} />} onClick={pHandleSaveModalOpen} />
                            <Button size="sm" variant="ghost" isToolTip toolTipContent={t('taz-board.save-as.label')} data-testid="save-as" icon={<SaveAs size={18} />} onClick={() => setIsSaveModal(true)} />
                        </Button.Group>
                    </div>
                </Page.Header>
                <Page.Body ref={worksheetBodyRef} scrollButtons style={{ padding: '12px 24px 12px 16px' }}>
                    <Page.ContentBlock pHoverNone style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                        {sWorkSheets.map(({ cell, viewKey }, aIdx) => {
                            const aSheetItem = isPlainObject(cell) ? cell : undefined;
                            const sName = `wrk-cell:${aSheetItem?.id ?? aIdx}`;
                            // As wide as a cell's editor: the cell keeps a 54px column on its right
                            // (24px gap + the 30px collapse button) that the card would otherwise cover.
                            const sCardStyle = { width: 'calc(100% - 54px)' };
                            const sActions = sWorkSheets.length > 1 ? [{ label: t('worksheet-page.delete-cell.label'), testId: 'delete-cell', onClick: () => setDeleteCellKey(viewKey) }] : [];
                            const sLoadError = localizeWorksheetCellIssue(getWorksheetCellIssue(cell), t);
                            return sLoadError || !aSheetItem ? (
                                <ErrorCard
                                    key={viewKey}
                                    name={sName}
                                    variant="unit"
                                    title={t('worksheet-page.unreadable.title')}
                                    message={t('worksheet-page.unreadable-message.label', { reason: sLoadError })}
                                    actions={sActions}
                                    fallbackStyle={sCardStyle}
                                />
                            ) : (
                                <ErrorBoundary
                                    key={viewKey}
                                    name={sName}
                                    variant="unit"
                                    fallbackStyle={sCardStyle}
                                    actions={sActions}
                                    onError={() => setFailedCellKeys((aPrev) => [...aPrev, viewKey])}
                                    onReset={() => setFailedCellKeys((aPrev) => aPrev.filter((key) => key !== viewKey))}
                                >
                                    <WorkSheetEditor
                                        pTimeRange={sTimeRange}
                                        pTimeZone={sTimeZone}
                                        pTargetDb={sTargetDb}
                                        pIsActiveTab={pIsActiveTab}
                                        pData={aSheetItem}
                                        pWrkId={pId}
                                        owner={owner}
                                        pBasePath={basePath}
                                        pIdx={aIdx}
                                        pViewKey={viewKey}
                                        pRunQueue={sRunQueue}
                                        pAllRunCodeCallback={(success) => handleAllRunCode(viewKey, success)}
                                        pOnProcessing={handleProcessing}
                                        pCellCount={sWorkSheets.length}
                                        pCallback={(action) => handleCellAction(viewKey, action)}
                                        pScrollToElement={handleScrollToElement}
                                        pScrollContainerRef={worksheetBodyRef}
                                    />
                                </ErrorBoundary>
                            );
                        })}
                    </Page.ContentBlock>
                </Page.Body>
            </Page>
            {sDeleteCellKey !== undefined && (
                <ConfirmModal
                    pIsDarkMode
                    data-testid="worksheet-delete-cell-dialog"
                    setIsOpen={() => setDeleteCellKey(undefined)}
                    pCallback={() => {
                        handleCellAction(sDeleteCellKey, { event: 'Delete' });
                        setDeleteCellKey(undefined);
                    }}
                    pContents={<div className="body-content">{t('worksheet-result.delete-confirm.body')}</div>}
                />
            )}
            <TimeZoneModal isOpen={sIsTimeZoneModal} formatInitValue={sTimeRange} zoneInitValue={sTimeZone} onClose={handleTimeZone} />
        </>
    );
};
