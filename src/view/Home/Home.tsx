import { showTranslatedToast } from '@/i18n/LiveText';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { exitTabSession, getTabSessionRevision, SessionExitReason } from '@/features/tabs/runtime/sessionExit';
import './Home.scss';
import Console from '@/components/console/index';
import { ErrorBoundary, SplitPane, Pane, Toast } from '@/design-system/components';
import { useEffect, useRef, useState } from 'react';
import { getLogin } from '@/api/repository/login';
import { getRequestSession } from '@/api/core/requestSession';
import MainContent from '@/components/mainContent/MainContent';
import { useRecoilState, useSetRecoilState } from 'recoil';
import { gLicense, gSelectedExtension, gShellList } from '@/recoil/recoil';
import { gServerVersion } from '@/recoil/appStore';
import { UncaughtErrorObserver } from '@/utils/UncaughtErrorHelper';
import { useToken } from '@/hooks/useToken';
import { GlobalChecker } from '@/components/GlobalChecker';
import { EulaModal } from '@/components/modal/EulaModal';
import { fetchRollupVersion } from '@/api/repository/database';
import { WebSocketProvider, useWebSocket } from '@/context/WebSocketContext';
import { gWsLog } from '@/recoil/websocket';
import { useNavigate } from 'react-router-dom';
import { beginExperimentCheck } from '@/hooks/useExperiment';
import WorkspaceNav from '@/components/workspaceNav/WorkspaceNav';
import { NAV_MINI_WIDTH, NAV_WIDTH, focusPanelItem, useNavMini } from '@/components/workspaceNav/navState';
import { useTabRuntimeCommands } from '@/features/tabs/runtime';
import { SidePanel } from '@/components/side';
import { CONSOLE_FOLDED_SIZE, SHEET_GAP } from '@/components/console/consoleSize';
import { useHomeSidePaneSizes } from './useHomeSidePaneSizes';
import { useNeoUpdateStatus } from '@/hooks/useNeoUpdateStatus';

const HomeContent = () => {
    // Closed until a panel is picked: Home, the first page, has none.
    const [sSelectedExtension] = useRecoilState<string>(gSelectedExtension);
    const [sIsSidebar, setIsSidebar] = useState<boolean>(sSelectedExtension !== '');
    const { rowRef, sideSizes: sSideSizes, setSideSizes, openSideBar, closeSideBar } = useHomeSidePaneSizes(sIsSidebar);
    const [sTerminalSizes, setTerminalSizes] = useState<Array<string | number>>(['72%', '28%']);
    const previousTerminalSizesRef = useRef<Array<string | number> | null>(null);
    const [sTabList, setTabList] = useState<any>([]);
    const [sDraged, setDraged] = useState<any>(false);
    const [sSavedPath, setSavedPath] = useState();
    const [sServer, setServer] = useState();
    const setConsoleList = useSetRecoilState<any>(gWsLog);
    const activeKind = useActiveTabKind();
    const [sDragStat, setDragStat] = useState<boolean>(false);
    // The row over the side panel and the page, where the pages draw their tab bar: opening or dragging the panel
    // below never moves a tab.
    const [sTabBarSlot, setTabBarSlot] = useState<HTMLElement | null>(null);
    const [sHome, setHome] = useState<boolean>(false);
    const [sLoginChecked, setLoginChecked] = useState(false);
    // Once logged in, the pages stay until the login page takes over: they hold what is open, and the listener that goes there.
    const sHasLoggedIn = useRef(false);
    if (sHome) sHasLoggedIn.current = true;
    const setShellList = useSetRecoilState<any>(gShellList);
    const setServerVersion = useSetRecoilState(gServerVersion);
    const [getLicense, setLicense] = useRecoilState(gLicense);
    const [openEula, setOpenEula] = useState<boolean>(false);
    const { connectWebSocket, disconnectWebSocket } = useWebSocket();
    const navigate = useNavigate();
    const sNeoUpdateStatus = useNeoUpdateStatus((sServer as any)?.version);
    const [sNavMini, setNavMini] = useNavMini();
    const { selectSidePanel } = useTabRuntimeCommands();

    const handleOpenSideBar = () => {
        setIsSidebar(true);
        openSideBar();
    };

    const handleCloseSideBar = () => {
        setIsSidebar(false);
        closeSideBar();
    };

    // The close button of a panel's title row: as picking its menu item again, the EULA asked first.
    const handleClosePanel = (aEvent?: React.MouseEvent) => {
        setOpenEula(true);
        if (getLicense?.eulaRequired) return;
        // The button leaves with the panel: from the keyboard, focus goes back to the menu item that opens it.
        if (aEvent?.detail === 0) focusPanelItem(sSelectedExtension);
        selectSidePanel('');
        handleCloseSideBar();
    };

    const init = async () => {
        if (sSelectedExtension === '') {
            handleCloseSideBar();
        }
        const revision = getTabSessionRevision();
        const session = getRequestSession();
        const applyExperiment = beginExperimentCheck();
        const sResult: any = await getLogin().catch(() => undefined);
        if (revision !== getTabSessionRevision() || session !== getRequestSession()) return;
        if (sResult?.reason === 'success') {
            applyExperiment(sResult.experimentMode === true);
            setLoginChecked(true);
            const sTermTypeList = sResult?.shells.filter((aShell: any) => aShell.type === 'term');
            setShellList(sTermTypeList);
            setOpenEula(true);
            setLicense({ eulaRequired: sResult?.eulaRequired, licenseStatus: sResult?.licenseStatus?.toUpperCase() });
            setServerVersion(sResult?.server?.version ?? '');
            connectWebSocket();
            UncaughtErrorObserver(setConsoleList);
        } else {
            exitTabSession(SessionExitReason.LoginCheckFailed);
            localStorage.removeItem('accessToken');
            localStorage.removeItem('refreshToken');
            navigate('/login');
            return;
        }
    };

    const getPath = (aPath: any) => {
        setSavedPath(aPath);
    };

    const getInfo = async () => {
        const revision = getTabSessionRevision();
        const session = getRequestSession();
        const applyExperiment = beginExperimentCheck();
        const sResult: any = await getLogin().catch(() => undefined);
        if (revision !== getTabSessionRevision() || session !== getRequestSession()) return;
        if (sResult?.success === true) {
            if (typeof sResult.experimentMode === 'boolean') applyExperiment(sResult.experimentMode);
            setLicense({ eulaRequired: sResult.eulaRequired, licenseStatus: sResult.licenseStatus?.toUpperCase() });
            setServer(sResult.server);
            if (sResult.server?.version) setServerVersion(sResult.server.version);
        }
        const sortAttributes = (aItem: string, bItem: string) => {
            const sOrder = ['editable', 'cloneable', 'removable'];
            return sOrder.indexOf(aItem) - sOrder.indexOf(bItem);
        };
        void fetchRollupVersion().catch(() => undefined);

        if (sHome && sResult?.shells && sResult.shells.length !== 0) {
            sResult.shells.forEach((aItem: any) => {
                if (aItem.attributes && Array.isArray(aItem.attributes)) {
                    aItem.attributes.sort((aItem: string, bItem: string) => sortAttributes(Object.keys(aItem)[0], Object.keys(bItem)[0]));
                }
            });
            setTabList(sResult.shells);
            const sTermTypeList = sResult?.shells.filter((aShell: any) => aShell.type === 'term');
            setShellList(sTermTypeList);
        }
    };

    const setStatus = () => {
        setDragStat(true);
        if (!sIsSidebar) {
            handleOpenSideBar();
        }
    };
    const changeDraged = () => {
        setDragStat(false);
        setDraged(!sDraged);
    };

    useEffect(() => {
        sHome && getInfo();
    }, [sHome]);

    useEffect(() => {
        if (!sHome) return;
        if (activeKind === 'DataViewer') {
            if (!previousTerminalSizesRef.current) previousTerminalSizesRef.current = sTerminalSizes;
            setTerminalSizes(['auto', CONSOLE_FOLDED_SIZE]);
            return;
        }
        if (previousTerminalSizesRef.current) {
            setTerminalSizes(previousTerminalSizesRef.current);
            previousTerminalSizesRef.current = null;
        }
    }, [sHome, activeKind]);

    useEffect(() => {
        if (sHome) init();
        else setLoginChecked(false);
        window.onbeforeunload = function () {
            return false;
        };
        return () => {
            disconnectWebSocket();
        };
    }, [sHome]);

    useToken(setHome);

    return (
        <div className={sDragStat ? 'check-draged home-form' : 'home-form'}>
            {/* Fixed to the menu's own width (names or icons only): without it the error card is a flex item
                with nothing to size it, and takes half the screen from the workspace. Being a size container
                lets the card drop its text and keep only Retry in the narrow column. */}
            <div style={{ display: 'flex', flex: 'none', width: sNavMini ? NAV_MINI_WIDTH : NAV_WIDTH, containerType: 'inline-size' }}>
                <ErrorBoundary name="region:gnb" variant="region">
                    <WorkspaceNav
                        pMini={sNavMini}
                        pSetMini={setNavMini}
                        pOpenSideBar={handleOpenSideBar}
                        pCloseSideBar={handleCloseSideBar}
                        pIsSidebar={sIsSidebar}
                        pSetEula={setOpenEula}
                        pLoginChecked={sHome && sLoginChecked}
                        pTabList={sTabList}
                        pServerVersion={(sServer as any)?.version}
                        pNeoUpdateStatus={sNeoUpdateStatus}
                    />
                </ErrorBoundary>
            </div>
            <div className="workspace">
                <div className="workspace-tab-bar" ref={setTabBarSlot} />
                <div className="body-form" ref={rowRef}>
                    <SplitPane className="sheets" split="vertical" resizerSize={SHEET_GAP} allowResize={sIsSidebar} sizes={sSideSizes} onChange={setSideSizes} onDragEnd={changeDraged} onDragStart={setStatus}>
                        {/* THE 200–440px BAND IS THE APP STORE'S, NOT EVERY PANEL'S.
                            The package cards need ~200px before their version chips
                            start colliding with the name, and nothing in them benefits
                            from more than 440. The DB Explorer is the opposite case —
                            long schema-qualified table names — so capping it at 440 to
                            satisfy the App Store would be a regression in a panel that
                            never asked for one.
                            `minSize` stays 0 while the sidebar is CLOSED: the GNB closes
                            it by driving the size to 0%, and a floor of 200 would fight
                            that on the next drag. The pane holds the gap to the page too. */}
                        <Pane
                            minSize={sIsSidebar && sSelectedExtension === 'APPSTORE' ? 200 + SHEET_GAP : 0}
                            maxSize={sSelectedExtension === 'APPSTORE' ? 440 + SHEET_GAP : '50%'}
                        >
                            {sHome ? (
                                // The side frame itself (its title row); each panel inside has its own boundary.
                                <div className="sheet sheet--side">
                                    <ErrorBoundary name="region:side" variant="region">
                                        <SidePanel
                                            pGetInfo={getInfo}
                                            pSavedPath={sSavedPath}
                                            pSelectedExtension={sSelectedExtension}
                                            pOnClose={handleClosePanel}
                                        />
                                    </ErrorBoundary>
                                </div>
                            ) : null}
                        </Pane>
                        <Pane>
                            <SplitPane
                                className="sheets"
                                split="horizontal"
                                resizerSize={SHEET_GAP}
                                sizes={sTerminalSizes}
                                onChange={setTerminalSizes}
                                onDragEnd={() => {
                                    setDragStat(false);
                                }}
                                onDragStart={() => {
                                    setDragStat(true);
                                }}
                            >
                                <Pane minSize={50}>
                                    <div className="sheet sheet--page">
                                        <ErrorBoundary name="region:main" variant="region">
                                            {/* only once the login is known: a screen drawn before it asks the server without a token */}
                                            {sHasLoggedIn.current && (
                                                <MainContent
                                                    pDragStat={sDragStat}
                                                    pSetDragStat={setDragStat}
                                                    pExtentionList={sTabList}
                                                    pTerminalSizes={sTerminalSizes}
                                                    pSideSizes={sSideSizes}
                                                    pDraged={sDraged}
                                                    pGetInfo={getInfo}
                                                    pGetPath={getPath}
                                                    pTabBarSlot={sTabBarSlot}
                                                />
                                            )}
                                        </ErrorBoundary>
                                    </div>
                                </Pane>
                                <Pane minSize={CONSOLE_FOLDED_SIZE}>
                                    <div className="sheet sheet--console">
                                        <ErrorBoundary name="region:console" variant="region">
                                            <Console
                                                pExtentionList={sTabList && sTabList.filter((aItem: any) => aItem.type === 'term')}
                                                pTerminalSizes={sTerminalSizes}
                                                pSetTerminalSizes={setTerminalSizes}
                                            />
                                        </ErrorBoundary>
                                    </div>
                                </Pane>
                            </SplitPane>
                        </Pane>
                    </SplitPane>
                </div>
            </div>
            {/* Both sit outside every region, so without these a failure here took the whole app down (#1547).
                The checker draws nothing, and neither does its failure. */}
            {sHome && (
                <ErrorBoundary name="region:global-checker" variant="unit" fallbackStyle={{ display: 'none' }}>
                    <GlobalChecker />
                </ErrorBoundary>
            )}
            {getLicense?.eulaRequired && openEula && (
                <ErrorBoundary
                    name="dialog:eula"
                    variant="unit"
                    onError={(aError) => {
                        setOpenEula(false);
                        showTranslatedToast(Toast.error, t => t('dialog-errors.license.error', { reason: aError?.message ?? aError }));
                    }}
                >
                    <EulaModal set={setOpenEula} />
                </ErrorBoundary>
            )}
        </div>
    );
};

const Home = () => {
    return (
        <WebSocketProvider>
            <HomeContent />
        </WebSocketProvider>
    );
};

export default Home;
