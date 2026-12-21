import { exitTabSession, SessionExitReason, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { useState, useEffect } from 'react';
import { Cmd, VscSymbolFile, VscThreeBars, VscNote, VscGraphLine, Gear, VscFiles, Logout, Key, VscLibrary, GoDatabase, VscKey, GoTerminal, TableHeader } from '@/assets/icons/Icon';
import { useRecoilState, useRecoilValue } from 'recoil';
import { BADGE_KEYWORD, gExtensionList, gLicense, gSelectedExtension } from '@/recoil/recoil';
import { GNB, Menu } from '@/design-system/components';
import { logOut } from '@/api/repository/login';
import { setUserInitiatedLogout } from '@/api/core';
import { useNavigate } from 'react-router-dom';
import { RxLapTimer } from 'react-icons/rx';
import { useManagementTabs } from '@/features/tabs/runtime/managementTabs';
import { GiTallBridge } from 'react-icons/gi';
import { RiLockPasswordLine } from 'react-icons/ri';
import { BsShieldLock } from 'react-icons/bs';
import { PasswordModal } from '../password';
import { VscExtensions } from 'react-icons/vsc';
import { BadgeStatus } from '../badge';
import { useWebSocket } from '@/context/WebSocketContext';
import { LicenseModal } from '../modal/LicenseModal';
import { StatzTableModal } from '../modal/StatzTableModal';

interface GNBPanelProps {
    pOpenSideBar: () => void;
    pCloseSideBar: () => void;
    pIsSidebar: boolean;
    pSetEula: (open: boolean) => void;
}

const GNBPanel = ({ pOpenSideBar, pCloseSideBar, pIsSidebar, pSetEula }: GNBPanelProps) => {
    const sNavigate = useNavigate();
    const [sExtensionList] = useRecoilState<any>(gExtensionList);
    const sSelectedExtension = useRecoilValue(gSelectedExtension);
    const { selectSidePanel } = useTabRuntimeCommands();
    const [sIsLicenseModal, setIsLicenseModal] = useState<boolean>(false);
    const [sIsPWDModal, setIsPWDModal] = useState<boolean>(false);
    const [sIsStatzTableModal, setIsStatzTableModal] = useState<boolean>(false);
    const { open } = useManagementTabs();
    const getGLicense = useRecoilValue(gLicense);
    const { disconnectWebSocket } = useWebSocket();

    const canChangeExtension = () => {
        // EULA TEST
        pSetEula(true);
        return !getGLicense?.eulaRequired;
    };

    const closeExtension = () => {
        if (!canChangeExtension()) return;

        selectSidePanel('');
        pCloseSideBar();
    };

    const selectExtension = (aItem: any) => {
        if (!canChangeExtension()) return;

        if (aItem.id === sSelectedExtension && pIsSidebar) {
            selectSidePanel('');
            pCloseSideBar();
            return;
        }

        if (!pIsSidebar) {
            pOpenSideBar();
        }

        selectSidePanel(aItem.id);
    };

    const logout = async () => {
        // Must be set before logOut() so any 401 on inflight requests stays silent
        setUserInitiatedLogout(true);

        exitTabSession(SessionExitReason.Logout);
        logOut({ sessionAlreadyEnded: true }).catch(() => {});

        // Disconnect WebSocket before navigating to prevent "Unable to connect to server." toast
        disconnectWebSocket();

        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
        sNavigate('/login');
        setTimeout(() => setUserInitiatedLogout(false), 5000);
    };

    const setIcon = (aId: any) => {
        switch (aId) {
            case 'SQL':
                return <VscSymbolFile />;
            case 'TQL':
                return <VscNote />;
            case 'WRK':
                return <VscThreeBars />;
            case 'TERM':
                return <Cmd />;
            case 'TAZ':
                return <VscGraphLine />;
            case 'EXPLORER':
                return <VscFiles />;
            case 'DBEXPLORER':
                return <GoDatabase />;
            case 'REFERENCE':
                return <VscLibrary />;
            case 'KEY':
                // shield-with-lock, not a key glyph: this rail entry now covers BOTH certificates and
                // tokens, and a key would read as one of them rather than the section
                return <BsShieldLock />;
            case 'TIMER':
                return <RxLapTimer />;
            case 'SHELL':
                return <GoTerminal />;
            case 'BRIDGE':
                return <GiTallBridge />;
            case 'APPSTORE':
                return <VscExtensions />;
            // case 'CAMERA':
            //     return <VscDeviceCameraVideo />;
            default:
                return <Cmd />;
        }
    };

    const handleSSHKeys = () => open('ssh-key', { name: 'SSH KEYS', code: '', savedCode: '' });

    const handlePWD = () => {
        setIsPWDModal(true);
    };

    const handleStatzTable = () => {
        setIsStatzTableModal(true);
    };

    const handleLicense = () => {
        setIsLicenseModal(true);
    };

    useEffect(() => {
        if (!pIsSidebar) selectSidePanel('');
    }, [pIsSidebar, selectSidePanel]);

    return (
        <>
            <GNB.Root
                selectedId={sSelectedExtension}
                onSelect={(item) => {
                    if (item.id === '') {
                        closeExtension();
                        return;
                    }

                    const extensionItem = sExtensionList.find((ext: any) => ext.id === item.id);
                    if (extensionItem) {
                        selectExtension(extensionItem);
                    }
                }}
            >
                <GNB.Container position="top">
                    {sExtensionList &&
                        sExtensionList.length !== 0 &&
                        sExtensionList.map((aItem: any, aIdx: number) => {
                            // Filter out EXAMPLE if experiment mode is off
                            // example :) if (!getExperiment() && aItem.id === 'EXAMPLE') return null;

                            return (
                                <GNB.Item
                                    key={aIdx}
                                    id={aItem.id}
                                    label={aItem.label}
                                    icon={setIcon(aItem.id)}
                                />
                            );
                        })}
                </GNB.Container>

                <GNB.Container position="bottom">
                    <Menu.Root>
                        <Menu.Trigger>
                            <GNB.Item id="SETTINGS" label="Settings" icon={<Gear />} badge={getGLicense?.licenseStatus !== BADGE_KEYWORD ? <BadgeStatus /> : undefined} />
                        </Menu.Trigger>
                        <Menu.Content align="left">
                            <Menu.Item icon={<Key />} rightIcon={getGLicense?.licenseStatus !== BADGE_KEYWORD && <BadgeStatus />} onClick={handleLicense}>
                                <span>License</span>
                            </Menu.Item>
                            <Menu.Item icon={<VscKey />} onClick={handleSSHKeys}>
                                SSH Keys
                            </Menu.Item>
                            <Menu.Item icon={<TableHeader />} onClick={handleStatzTable}>
                                Statz Table
                            </Menu.Item>
                            <Menu.Item icon={<RiLockPasswordLine />} onClick={handlePWD}>
                                Change password
                            </Menu.Item>
                            <Menu.Item icon={<Logout />} onClick={logout}>
                                Logout
                            </Menu.Item>
                        </Menu.Content>
                    </Menu.Root>
                </GNB.Container>
            </GNB.Root>

            {sIsLicenseModal ? <LicenseModal isOpen={sIsLicenseModal} onClose={() => setIsLicenseModal(false)} /> : null}
            {sIsPWDModal ? <PasswordModal isOpen={sIsPWDModal} onClose={() => setIsPWDModal(false)} /> : null}
            {sIsStatzTableModal ? <StatzTableModal isOpen={sIsStatzTableModal} onClose={() => setIsStatzTableModal(false)} /> : null}
        </>
    );
};

export default GNBPanel;
