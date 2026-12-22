import { exitTabSession, SessionExitReason, useTabRuntimeCommands, useTabTransaction } from '@/features/tabs/runtime';
import { useExperimentEnabled } from '@/hooks/useExperiment';
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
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
import { LanguageMenuItem, LanguageModal } from './LanguageModal';

interface GNBPanelProps {
    pOpenSideBar: () => void;
    pCloseSideBar: () => void;
    pIsSidebar: boolean;
    pSetEula: (open: boolean) => void;
    pLoginChecked: boolean;
}

const GNBPanel = ({ pOpenSideBar, pCloseSideBar, pIsSidebar, pSetEula, pLoginChecked }: GNBPanelProps) => {
    const { t } = useTranslation();
    const sNavigate = useNavigate();
    const [sExtensionList] = useRecoilState<any>(gExtensionList);
    const sSelectedExtension = useRecoilValue(gSelectedExtension);
    const { selectSidePanel } = useTabRuntimeCommands();
    const [sIsLicenseModal, setIsLicenseModal] = useState<boolean>(false);
    const [sIsLanguageModal, setIsLanguageModal] = useState(false);
    const experiment = useExperimentEnabled();
    // The cached flag can belong to the previous session until /api/check returns.
    const showLanguageSettings = pLoginChecked && experiment;
    const run = useTabTransaction();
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

    useEffect(() => {
        if (showLanguageSettings) return;
        setIsLanguageModal(false);
        run(tx => {
            const { order, tabById } = tx.getState();
            const id = order.find(id => tabById[id]?.payload.kind === 'language');
            if (id) tx.closeTab(id, false);
        });
    }, [showLanguageSettings, run]);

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
                                    label={['EXPLORER', 'DBEXPLORER', 'SHELL', 'BRIDGE', 'TIMER', 'KEY', 'APPSTORE', 'REFERENCE'].includes(aItem.id) ? t(`navigation.${aItem.id.toLowerCase()}.label`) : aItem.label}
                                    icon={setIcon(aItem.id)}
                                />
                            );
                        })}
                </GNB.Container>

                <GNB.Container position="bottom">
                    <Menu.Root>
                        <Menu.Trigger>
                            <GNB.Item id="SETTINGS" label={t('settings.menu.label')} icon={<Gear />} badge={getGLicense?.licenseStatus !== BADGE_KEYWORD ? <BadgeStatus /> : undefined} />
                        </Menu.Trigger>
                        <Menu.Content align="left">
                            <Menu.Item icon={<Key />} rightIcon={getGLicense?.licenseStatus !== BADGE_KEYWORD && <BadgeStatus />} onClick={handleLicense}>
                                <span>{t('settings.license.label')}</span>
                            </Menu.Item>
                            <Menu.Item icon={<VscKey />} onClick={handleSSHKeys}>
                                {t('settings.ssh-keys.label')}
                            </Menu.Item>
                            <Menu.Item icon={<TableHeader />} onClick={handleStatzTable}>
                                {t('settings.statz-table.label')}
                            </Menu.Item>
                            <Menu.Item icon={<RiLockPasswordLine />} onClick={handlePWD}>
                                {t('settings.password.label')}
                            </Menu.Item>
                            {showLanguageSettings && <LanguageMenuItem onOpen={() => setIsLanguageModal(true)} />}
                            <Menu.Item icon={<Logout />} onClick={logout}>
                                {t('settings.logout.label')}
                            </Menu.Item>
                        </Menu.Content>
                        {showLanguageSettings && sIsLanguageModal && (
                            <LanguageModal
                                onClose={() => setIsLanguageModal(false)}
                                onOpenPage={() => open('language', { name: t('settings.language.label'), code: '', savedCode: '' })}
                            />
                        )}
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
