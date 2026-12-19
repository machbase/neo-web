import { useState } from 'react';
import { Gear, Logout, Key, VscKey, TableHeader } from '@/assets/icons/Icon';
import { useRecoilState, useRecoilValue, useSetRecoilState } from 'recoil';
import { BADGE_KEYWORD, gBoardList, gLicense, gSelectedExtension, gSelectedTab } from '@/recoil/recoil';
import { Menu } from '@/design-system/components';
import { logOut } from '@/api/repository/login';
import { setUserInitiatedLogout } from '@/api/core';
import { useNavigate } from 'react-router-dom';
import { Navigation } from '../workspace/Navigation';
import { homeBoard } from '@/recoil/recoil';
import { generateUUID } from '@/utils';
import { RiLockPasswordLine } from 'react-icons/ri';
import { PasswordModal } from '../password';
import { BadgeStatus } from '../badge';
import { useWebSocket } from '@/context/WebSocketContext';
import { LicenseModal } from '../modal/LicenseModal';
import { StatzTableModal } from '../modal/StatzTableModal';

interface GNBPanelProps {
    pSetEula: (open: boolean) => void;
}

const GNBPanel = ({ pSetEula }: GNBPanelProps) => {
    const setSelectedExtension = useSetRecoilState(gSelectedExtension);
    const sNavigate = useNavigate();
    const [sIsLicenseModal, setIsLicenseModal] = useState<boolean>(false);
    const [sIsPWDModal, setIsPWDModal] = useState<boolean>(false);
    const [sIsStatzTableModal, setIsStatzTableModal] = useState<boolean>(false);
    const setSelectedTab = useSetRecoilState<any>(gSelectedTab);
    const [sBoardList, setBoardList] = useRecoilState<any[]>(gBoardList);
    const getGLicense = useRecoilValue(gLicense);
    const { disconnectWebSocket } = useWebSocket();

    const canChangeExtension = () => {
        // EULA TEST
        pSetEula(true);
        return !getGLicense?.eulaRequired;
    };

    const logout = async () => {
        // Must be set before logOut() so any 401 on inflight requests stays silent
        setUserInitiatedLogout(true);

        logOut().catch(() => {});

        // Disconnect WebSocket before navigating to prevent "Unable to connect to server." toast
        disconnectWebSocket();

        // Apply default board (new board)
        const sNewTab = homeBoard();
        setSelectedExtension('');
        setBoardList([sNewTab]);
        setSelectedTab(sNewTab.id);

        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
        sNavigate('/login');
        setTimeout(() => setUserInitiatedLogout(false), 5000);
    };

    const handleSSHKeys = () => {
        const sExistKeyTab = sBoardList.reduce((prev: boolean, cur: any) => {
            return prev || cur.type === 'ssh-key';
        }, false);

        if (sExistKeyTab) {
            const aTarget = sBoardList.find((aBoard: any) => aBoard.type === 'ssh-key');
            setBoardList((aBoardList: any) => {
                return aBoardList.map((aBoard: any) => {
                    if (aBoard.id === aTarget.id) {
                        return {
                            ...aTarget,
                            name: `SSH KEYS`,
                            code: '',
                            savedCode: '',
                        };
                    }
                    return aBoard;
                });
            });
            setSelectedTab(aTarget.id);
            return;
        } else {
            const sId = generateUUID();
            setBoardList([
                ...sBoardList,
                {
                    id: sId,
                    type: 'ssh-key',
                    name: `SSH KEYS`,
                    code: '',
                    savedCode: '',
                    path: '',
                },
            ]);
            setSelectedTab(sId);
            return;
        }
    };

    const handlePWD = () => {
        setIsPWDModal(true);
    };

    const handleStatzTable = () => {
        setIsStatzTableModal(true);
    };

    const handleLicense = () => {
        setIsLicenseModal(true);
    };

    return (
        <>
            <Navigation
                canUse={canChangeExtension}
                account={
                    <Menu.Root>
                        <Menu.Trigger>
                            <button type="button" className="nw-icon" aria-label="Account settings" title="Account settings">
                                <Gear />
                                {getGLicense?.licenseStatus !== BADGE_KEYWORD && <BadgeStatus />}
                            </button>
                        </Menu.Trigger>
                        <Menu.Content align="left">
                            <Menu.Item
                                icon={<Key />}
                                rightIcon={getGLicense?.licenseStatus !== BADGE_KEYWORD && <BadgeStatus />}
                                onClick={handleLicense}
                            >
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
                }
            />

            {sIsLicenseModal ? <LicenseModal isOpen={sIsLicenseModal} onClose={() => setIsLicenseModal(false)} /> : null}
            {sIsPWDModal ? <PasswordModal isOpen={sIsPWDModal} onClose={() => setIsPWDModal(false)} /> : null}
            {sIsStatzTableModal ? (
                <StatzTableModal isOpen={sIsStatzTableModal} onClose={() => setIsStatzTableModal(false)} />
            ) : null}
        </>
    );
};

export default GNBPanel;
