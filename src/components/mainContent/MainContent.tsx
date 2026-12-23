import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import type { TabId } from '@/features/tabs/core';
import { revisions } from '@/features/tabs/runtime/boardTransaction';
import { EDITABLE_FILE_EXTENSIONS } from '@/features/tabs/core/fileCapabilities';
import {
    TabSplitLayoutProvider, TabTargetDatabaseProvider, type GBoardListType, useAuthExpired, usePinnedTabId, useReadTabsTransaction,
    useSelectedTabId, useTabById, useTabMetaById, useTabOrder, useTabPanelIds, useTabRuntimeCommands, useTabShallowSelector,
} from '@/features/tabs/runtime';
import { ErrorBoundary, Tabs } from '@/design-system/components';
import Tab, { type TabDragState } from '@/design-system/components/Tabs/Tab';
import { createPortal } from 'react-dom';
import { Fragment, memo, useCallback, useMemo, useState, useRef, useEffect, useLayoutEffect } from 'react';
import useSaveCommand from '@/hooks/useSaveCommand';
import { useAbortController } from '@/hooks/useAbortController';
import { applyFileReadResult, applyFileSaveResult, invalidateFileSaveResult } from '@/utils/boardSaveResult';
import { saveBoardFile, type BoardFileSaveContext, type FileSaveErrorCode } from '@/utils/boardFileSave';
import { showFileSaveError } from '../side/FileExplorer/fileSaveError';
import useMoveTab from '@/hooks/useMoveTab';
import { extractionExtension } from '@/utils';
import { Close, VscMultipleWindows } from '@/assets/icons/Icon';
import { ContextMenu, Toast } from '@/design-system/components';
import { TabContentRendererMap, tabContentKind, type TabContentRenderer } from './TabContentRendererMap';
import { NewTabMenu } from './NewTabMenu';
import { OpenTabsMenu } from './OpenTabsMenu';
import { TabStrip } from './TabStrip';
import { DocumentBand } from '@/components/screens/library/DocumentTab';
import { DocumentTabDialogs } from '@/components/screens/library/DocumentTabDialogs';
import { LibraryMenuItem } from '@/components/screens/library/LibraryMenuItem';
import { docLinkOf } from '@/components/screens/library/docTab';
import { useCloseTabs } from '@/components/screens/library/useCloseTabs';
import { useDocTab } from '@/components/screens/library/useDocTab';
import { SaveModal } from '../side/FileExplorer/SaveModal';
import { useRevealPkgView } from '@/components/side/AppStore/pkgViews';

const DEFAULT_CONTEXT_MENU_STATE = {
    open: false,
    x: 0,
    y: 0,
    targetTabId: '',
};

// Keep each title's error boundary independent from its panel and other tabs.
const TabHeader = memo(function TabHeader({ onCloseBroken, ...props }: React.ComponentProps<typeof Tab> & { tabId: string; onCloseBroken: (id: string) => void }) {
    const { t } = useTranslation();
    const { tabId, pIdx, pIsPinned } = props;
    const resetKeys = useTabShallowSelector(({ tabById }) => {
        const meta = revisions(tabById[tabId as TabId]);
        return [meta?.remountRevision, meta?.fileLinkRevision, meta?.externalSyncRevision];
    });
    return (
        <Tabs.Tab tab={{ id: tabId }} index={pIdx}>
            {() => (
                <ErrorBoundary
                    name={`tab-title:${tabId}`}
                    variant="inline"
                    resetKeys={resetKeys}
                    actions={pIsPinned ? [] : [{ label: t('common.close.label'), testId: 'close-tab', onClick: () => onCloseBroken(tabId) }]}
                    fallbackStyle={{ width: 200, height: 40 }}
                >
                    <Tab {...props} />
                </ErrorBoundary>
            )}
        </Tabs.Tab>
    );
});

type PanelProps = Omit<React.ComponentProps<TabContentRenderer>, 'board' | 'externalSyncRevision' | 'onSave' | 'setIsSaveModal'> & {
    tabId: string;
    onClose: (id: string) => void;
    onSave: (id: string, revision: number) => void;
    setSaveOwner: React.Dispatch<React.SetStateAction<GBoardListType | undefined>>;
};

const TabPanelContent = memo(function TabPanelContent({ tabId, onClose, onSave, setSaveOwner, ...props }: PanelProps) {
    const { t } = useTranslation();
    const board = useTabById(tabId);
    const tabMeta = useTabMetaById(tabId);
    const { getStateSnapshot } = useReadTabsTransaction();
    if (!board || !tabMeta) return null;
    const kind = tabContentKind(board);
    const Renderer = TabContentRendererMap[kind];
    const DatabaseScope = kind === 'sql' || kind === 'wrk' ? TabTargetDatabaseProvider : Fragment;
    const setIsSaveModal = (open: React.SetStateAction<boolean>) => {
        const { boards, meta } = getStateSnapshot();
        if (meta.tabById[tabId]?.meta.remountRevision !== tabMeta.remountRevision) return;
        const current = boards.find(item => item.id === tabId);
        setSaveOwner(previous => {
            const next = typeof open === 'function' ? open(!!previous) : open;
            return next ? previous ?? current : undefined;
        });
    };
    return (
        <TabSplitLayoutProvider key={kind} kind={kind}>
            <DatabaseScope key={kind}>
                <ErrorBoundary
                    name={`tab:${board.type}:${board.name || tabId}`}
                    variant="tab"
                    resetKeys={[tabMeta.remountRevision, tabMeta.selectedTableRevision, tabMeta.externalSyncRevision]}
                    actions={board.type === 'home' ? [] : [{ label: t('worksheet-result.close-tab.label'), testId: 'close-tab', onClick: () => onClose(tabId) }]}
                >
                    <DocumentBand tabId={tabId} over />
                    <Renderer
                        {...props}
                        key={tabMeta.remountRevision}
                        board={board}
                        externalSyncRevision={tabMeta.externalSyncRevision}
                        onSave={() => onSave(tabId, tabMeta.remountRevision)}
                        setIsSaveModal={setIsSaveModal}
                    />
                </ErrorBoundary>
            </DatabaseScope>
        </TabSplitLayoutProvider>
    );
});

const isSaveCheck = (type: string) => type !== 'taz' && EDITABLE_FILE_EXTENSIONS.some(ext => ext === type);

/** `pTabBarSlot`: where the tab bar is drawn — the row over the side panel and the page (Home). It is one part with
 *  the pages, so it stays in this component; null while the row is not there yet, undefined to draw it in place. */
const MainContent = ({ pExtentionList, pSideSizes, pDraged, pGetInfo, pGetPath, pSetDragStat, pDragStat, pTabBarSlot }: any) => {
    const { t, i18n } = useTranslation();
    const tabIds: readonly string[] = useTabOrder();
    const sPinnedId = usePinnedTabId();
    const sSelectedTab = useSelectedTabId();
    const panelIds = useTabPanelIds();
    const [saveOwner, setSaveOwner] = useState<GBoardListType>();
    const [sIsOpenModal, setIsOpenModal] = useState<boolean>(false);
    const [sBodyWidth, setBodyWidth] = useState<number>(0);
    const sSaveRequests = useAbortController();
    const { save: saveDocument } = useDocTab();
    const { createSignal, isCurrentLifetime, releaseSignal } = sSaveRequests;
    const { getBoards: getSaveBoards, getStateSnapshot } = useReadTabsTransaction();
    const { updateBoards, selectTab, selectTabAt, closeTab, reorderTabById } = useTabRuntimeCommands();
    const [sTabContextMenu, setTabContextMenu] = useState(DEFAULT_CONTEXT_MENU_STATE);
    const [sTabDragInfo, setTabDragInfo] = useState<TabDragState>({ draggedTabId: null, targetTabId: null, end: false });
    const sBodyRef = useRef<any>(null);
    useAuthExpired();
    // Selecting an `APP: x` tab reveals package x in the App Store panel. It does
    // NOT reach into the panel's own state directly: `useRevealPkgView` owns the
    // "only packages with a side.html get a pill" rule and the cached probe that
    // answers it.
    const revealPkgView = useRevealPkgView();

    // Tag Analyzer buffers its own shortcut until the board is ready.
    const handleSaveModalOpen = useCallback(async (ownerId?: string, revision?: number) => {
        const { boards, selectedTabId, meta } = getStateSnapshot();
        if (ownerId && meta.tabById[ownerId]?.meta.remountRevision !== revision) return;
        const sFilterBoard = boards.find(board => board.id === (ownerId ?? selectedTabId));
        if (sFilterBoard && isSaveCheck(sFilterBoard.type)) {
            if (docLinkOf(sFilterBoard)) return void saveDocument(sFilterBoard.id);
            const sIsAlreadySave = sFilterBoard.path !== '';

            if (sIsAlreadySave) {
                const sFileType = extractionExtension(sFilterBoard.name);

                const sSignal = createSignal(sFilterBoard.id);
                const applySavedResult = (aSubmitted: any, context: BoardFileSaveContext) => {
                    updateBoards((aBoards) =>
                        applyFileSaveResult(aBoards, sFilterBoard, sFileType, aSubmitted, context.observation),
                    );
                };
                let failureReason: string | undefined;
                let failureCode: FileSaveErrorCode | undefined;
                try {
                    const success = await saveBoardFile({
                        board: sFilterBoard, fileType: sFileType, sessionRevision: meta.sessionRevision,
                        beforeWrite: async () => isCurrentLifetime(sSignal),
                        canApply: () => isCurrentLifetime(sSignal),
                        getSaveBoards,
                        onFailure: (reason, details) => {
                            if (details?.fallbackUsed) failureCode = details.code;
                            else failureReason = reason;
                        },
                        onSuccess: applySavedResult,
                        onRead: (loaded, observation) => updateBoards(boards => applyFileReadResult(boards, loaded, observation)),
                        onUncertain: (target = sFilterBoard) => updateBoards(boards => invalidateFileSaveResult(boards, target)),
                    });
                    if (!success && !sSignal.aborted) {
                        if (failureCode) showFileSaveError(failureCode);
                        else showTranslatedToast(Toast.error, t => failureReason || t('markdown-copy.save-failed.error'));
                    }
                } catch {
                    if (!sSignal.aborted) showTranslatedToast(Toast.error, t => t('markdown-copy.save-failed.error'));
                } finally {
                    releaseSignal(sSignal, sFilterBoard.id);
                }
            } else {
                setSaveOwner(current => current ?? sFilterBoard);
            }
        }
    }, [getStateSnapshot, getSaveBoards, updateBoards, createSignal, isCurrentLifetime, releaseSignal, i18n, saveDocument]);

    const closeFailedDialog = (aClose: (aOpen: boolean) => void, aError: Error) => {
        aClose(false);
        showTranslatedToast(Toast.error, t => t('dialog-errors.file.error', { reason: aError?.message ?? aError }));
    };
    const handleIsSaveModal = (aBool: boolean, aPath: string) => {
        if (!aBool) setSaveOwner(undefined);
        pGetInfo();
        pGetPath(aPath);
    };
    const handleIsOpenModal = (aBool: boolean) => {
        setIsOpenModal(aBool);
        pGetInfo();
    };

    const closeTabContextMenu = useCallback(() => setTabContextMenu(DEFAULT_CONTEXT_MENU_STATE), []);

    const closeTabById = useCallback((id: string) => {
        closeTab(id);
        closeTabContextMenu();
    }, [closeTab, closeTabContextMenu]);

    // as the user closes them: a document of My workspace that is not saved is asked about first
    const { request: requestClose } = useCloseTabs();
    const askToCloseTab = useCallback((tabId: string) => {
        requestClose({ tabId });
        closeTabContextMenu();
    }, [requestClose, closeTabContextMenu]);
    const closeFromMenu = (others: boolean) => {
        // the dialog gives the focus back to what has it as it opens, and the menu is about to go
        menuTabRef.current?.focus({ preventScroll: true });
        requestClose({ tabId: sTabContextMenu.targetTabId, others });
        closeTabContextMenu();
    };

    const handleMoveTab = (keyNumber: number) => selectTabAt(keyNumber - 1);

    const menuTabRef = useRef<HTMLElement | null>(null);
    const handleTabContextMenu = useCallback((event: React.MouseEvent<HTMLButtonElement>, tabId: string) => {
        event.preventDefault();
        event.stopPropagation();
        menuTabRef.current = event.currentTarget;
        setTabContextMenu({
            open: true,
            x: event.clientX,
            y: event.clientY,
            targetTabId: tabId,
        });
    }, []);

    useSaveCommand(handleSaveModalOpen);
    useMoveTab(handleMoveTab);

    // MAIN AREA → SIDEBAR. Selecting an `APP: x` tab moves the App Store panel onto
    // package x, so the two never name different packages at once.
    //
    // ONLY `appView` TABS ARE HANDLED, and the other types are not an oversight:
    // selecting a SQL editor is not a statement about packages, and making the
    // panel fall back to the catalog every time the user touches an editor would
    // close a package view they are in the middle of using.
    useEffect(() => {
        const selectedBoard = getSaveBoards().find(b => b.id === sSelectedTab);
        if (selectedBoard?.type !== 'appView') return;
        const appName = selectedBoard.code?.appName;
        if (appName) void revealPkgView(appName);
    }, [sSelectedTab]); // eslint-disable-line react-hooks/exhaustive-deps

    const { draggedTabId, targetTabId, end, shift } = sTabDragInfo;
    const dragStart = draggedTabId === null ? -1 : tabIds.indexOf(draggedTabId);
    const dragOver = targetTabId === null ? -1 : tabIds.indexOf(targetTabId);
    const dragInfo = useMemo(() => ({ start: dragStart, over: dragOver, shift }), [dragStart, dragOver, shift]);
    useLayoutEffect(() => {
        if (!end && (!draggedTabId || dragStart >= 0)) return;
        if (end && draggedTabId && targetTabId) reorderTabById(draggedTabId, targetTabId);
        setTabDragInfo({ draggedTabId: null, targetTabId: null, end: false });
    }, [end, draggedTabId, targetTabId, dragStart, reorderTabById]);

    // resize body ref when extension button click
    useEffect(() => {
        const resizeObserver = new ResizeObserver((entries) => {
            if (entries[0]) {
                setBodyWidth(entries[0].contentRect.width);
            }
        });

        if (sBodyRef.current) {
            resizeObserver.observe(sBodyRef.current);
        }

        return () => {
            if (sBodyRef.current) {
                resizeObserver.unobserve(sBodyRef.current);
            }
        };
    }, []);

    const tabHeader = (tabId: string, index: number) => (
        <TabHeader
            key={tabId}
            tabId={tabId}
            pSetSelectedTab={selectTab}
            pIdx={index}
            pTabDragInfo={dragInfo}
            pSetTabDragInfo={setTabDragInfo}
            pOnCloseTab={askToCloseTab}
            onCloseBroken={closeTabById}
            pOnContextMenu={handleTabContextMenu}
            pIsMenuOpen={sTabContextMenu.open && sTabContextMenu.targetTabId === tabId}
            pIsPinned={tabId === sPinnedId}
        />
    );

    const tabBar = (
        // its own failure: the bar breaking leaves the open page, and a page breaking the bar
        <ErrorBoundary name="region:tab-bar" variant="inline">
            <Tabs.Header>
                <TabStrip
                    pinned={
                        <>
                            {sPinnedId ? tabHeader(sPinnedId, tabIds.indexOf(sPinnedId)) : null}
                            <NewTabMenu />
                        </>
                    }
                    activeTabId={sSelectedTab}
                    count={tabIds.length}
                    onScroll={closeTabContextMenu}
                    onDragOver={(e: React.DragEvent) => {
                        e.preventDefault();
                        const listEl = e.currentTarget as HTMLElement;
                        const tabs = Array.from(listEl.querySelectorAll('button'));
                        if (tabs.length === 0) return;
                        const relativeX = e.clientX - listEl.getBoundingClientRect().left + listEl.scrollLeft;
                        let targetIdx = tabs.length - 1;
                        for (let i = 0; i < tabs.length; i++) {
                            const tab = tabs[i] as HTMLElement;
                            const midX = tab.offsetLeft + tab.offsetWidth / 2;
                            if (relativeX < midX) {
                                targetIdx = i;
                                break;
                            }
                        }
                        const id = tabIds.filter((tabId) => tabId !== sPinnedId)[targetIdx];
                        if (!id) return;
                        setTabDragInfo(prev => !prev.draggedTabId || prev.targetTabId === id ? prev : { ...prev, targetTabId: id });
                    }}
                >
                    {tabIds.map((tabId, index) => (tabId === sPinnedId ? null : tabHeader(tabId, index)))}
                </TabStrip>
                <Tabs.Actions>
                    <OpenTabsMenu tabIds={tabIds} onSelect={selectTab} />
                </Tabs.Actions>
            </Tabs.Header>
        </ErrorBoundary>
    );

    return (
        <div ref={sBodyRef} style={{ width: '100%', height: '100%' }}>
            <Tabs.Root
                selectedTab={sSelectedTab}
                onTabSelect={(tab) => selectTab(tab.id)}
                onTabClose={() => {}}
                className="tabs-wrapper"
            >
                {pTabBarSlot === undefined ? tabBar : pTabBarSlot ? createPortal(tabBar, pTabBarSlot) : null}
                <Tabs.Content>
                    {panelIds.map(tabId => (
                        <Tabs.Panel key={tabId} tabId={tabId}>
                            <TabPanelContent
                                tabId={tabId}
                                isActiveTab={sSelectedTab === tabId}
                                width={sBodyWidth}
                                onSave={handleSaveModalOpen}
                                onClose={closeTabById}
                                setSaveOwner={setSaveOwner}
                                setIsOpenModal={setIsOpenModal}
                                pExtentionList={pExtentionList}
                                pGetInfo={pGetInfo}
                                pSetDragStat={pSetDragStat}
                                pDragStat={pDragStat}
                                pDraged={pDraged}
                                pSideSizes={pSideSizes}
                            />
                        </Tabs.Panel>
                    ))}
                </Tabs.Content>
                <ContextMenu
                    isOpen={sTabContextMenu.open}
                    position={{ x: sTabContextMenu.x, y: sTabContextMenu.y }}
                    onClose={closeTabContextMenu}
                >
                    <ContextMenu.Item onClick={() => closeFromMenu(false)} disabled={sTabContextMenu.targetTabId === sPinnedId}>
                        <Close size={16} />
                        <span>{t('common.close.label')}</span>
                    </ContextMenu.Item>
                    <ContextMenu.Item
                        onClick={() => closeFromMenu(true)}
                        disabled={!tabIds.some((tabId) => tabId !== sPinnedId && tabId !== sTabContextMenu.targetTabId)}
                    >
                        <VscMultipleWindows size={16} />
                        <span>{t('worksheet-result.close-other.label')}</span>
                    </ContextMenu.Item>
                    <LibraryMenuItem
                        tabId={sTabContextMenu.targetTabId}
                        onDone={(isAsking) => {
                            // the dialog gives the focus back to what has it as it opens, and the menu is about to go
                            if (isAsking) menuTabRef.current?.focus({ preventScroll: true });
                            closeTabContextMenu();
                        }}
                    />
                </ContextMenu>
            </Tabs.Root>
            {/* These dialogs sit outside every tab, so without their own boundary a failure would reach
                region:main and take the whole tab strip with it. Close the dialog and say so instead. */}
            <ErrorBoundary name="dialog:document" variant="unit">
                <DocumentTabDialogs />
            </ErrorBoundary>
            {saveOwner ? (
                <ErrorBoundary name="dialog:save" variant="unit" onError={(aError) => closeFailedDialog(() => setSaveOwner(undefined), aError)}>
                    <SaveModal owner={saveOwner} pIsSave setIsOpen={handleIsSaveModal} saveRequests={sSaveRequests} />
                </ErrorBoundary>
            ) : null}
            {sIsOpenModal ? (
                <ErrorBoundary name="dialog:open" variant="unit" onError={(aError) => closeFailedDialog(setIsOpenModal, aError)}>
                    <SaveModal pIsSave={false} setIsOpen={handleIsOpenModal} saveRequests={sSaveRequests} />
                </ErrorBoundary>
            ) : null}
        </div>
    );
};

export default MainContent;
