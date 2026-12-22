import './icons.scss';
import { isScreenKind } from '@/features/tabs/core/screens';
import { SCREEN_ICONS } from '@/components/workspaceNav/menu';
import MaterialIcon from '@/components/common/MaterialIcon';
import { TokenIcon } from '@/components/securityKey/icons';
import { PiCertificateLight } from 'react-icons/pi';
import {
    VscGraphScatter,
    VscGraphLine,
    VscFile,
    BiLink,
    Powershell,
    Close,
    FaDatabase,
    VscNotebook,
    GoTerminal,
    GoCommandPalette,
    GoDatabase,
    VscVm,
    VscTerminalCmd,
    AiOutlineDashboard,
    FaDesktop,
    FaLaptop,
    FaHtml5,
    FaCss3,
    IoLogoJavascript,
    TfiLayoutColumn3Alt,
} from '@/assets/icons/Icon';
import {
    MuiCsv,
    MuiDocument,
    MuiFolderGit,
    MuiFolderGitOpen,
    MuiImage,
    MuiJson,
    MuiMarkdown,
    MuiSql,
    MuiSvg,
    MuiWorksheet,
    MuiShell,
    MuiNewDocument,
    MuiTagAnalyzer,
    MuiTql,
    MuiFolder,
    MuiFolderOpen,
} from '@/assets/icons/Mui';
import { BsSignpost } from 'react-icons/bs';
import { FaBox, FaBoxOpen } from 'react-icons/fa';
import { GiTallBridge } from 'react-icons/gi';
import { IoFishOutline } from 'react-icons/io5';
import { LuDatabaseBackup } from 'react-icons/lu';
import { PiDatabaseLight } from 'react-icons/pi';
import { RxLapTimer } from 'react-icons/rx';
import { VscGlobe } from 'react-icons/vsc';
import { SiMqtt, SiNatsdotio } from 'react-icons/si';
import { VscBell, VscDeviceCamera, VscExtensions, VscServer, VscSymbolFile } from 'react-icons/vsc';
// import { VscMail } from 'react-icons/vsc';

const icons = (aType: string, aIsHome?: boolean) => {
    if (isScreenKind(aType)) {
        const ScreenIcon = SCREEN_ICONS[aType];
        return <ScreenIcon size={15} strokeWidth={1.75} />;
    }
    switch (aType) {
        case 'fish':
            return <IoFishOutline />;
        case 'language':
            return <VscGlobe />;
        case 'url':
            return <BiLink />;
        case 'sql':
            return aIsHome ? <VscFile /> : <MuiSql />;
        case 'new':
            return <MuiNewDocument />;
        case 'tql':
            return aIsHome ? <VscGraphScatter /> : <MuiTql />;
        case 'taz':
            return aIsHome ? <VscGraphLine /> : <MuiTagAnalyzer />;
        case 'wrk':
            return aIsHome ? <VscNotebook /> : <MuiWorksheet />;
        case 'json':
            return <MuiJson />;
        case 'md':
            return <MuiMarkdown />;
        case 'txt':
            return <MuiDocument />;
        case 'csv':
            return <MuiCsv />;
        case 'html':
            return <FaHtml5 className="neo-type-icon neo-type-icon--tokens" style={{ color: 'var(--neo-icon-html, #fc7976)' }} />;
        case 'css':
            return <FaCss3 className="neo-type-icon neo-type-icon--tokens" style={{ color: 'var(--neo-icon-css, #399af6)' }} />;
        case 'js':
            return <IoLogoJavascript className="neo-type-icon neo-type-icon--tokens" style={{ color: 'var(--neo-icon-js, #fdda19)' }} />;
        case 'dsh':
            return aIsHome ? <AiOutlineDashboard /> : <AiOutlineDashboard className="neo-type-icon neo-type-icon--tokens" style={{ color: 'var(--neo-icon-dsh, #fc7676)' }} />;
        case 'png':
        case 'jpg':
        case 'jpeg':
        case 'bmp':
        case 'webp':
        case 'gif':
        case 'ico':
            return <MuiImage />;
        case 'svg':
            return <MuiSvg />;
        case 'term':
            return aIsHome ? <GoTerminal /> : <MuiShell />;
        case 'close':
            return <Close />;
        case 'closedDirectory':
            return <MuiFolder />;
        case 'openDirectory':
            return <MuiFolderOpen />;
        case 'console':
            return <GoTerminal />;
        case 'console-network-outline':
            return <GoCommandPalette />;
        case 'console-network':
            return <VscVm />;
        case 'monitor-small':
            return <VscTerminalCmd />;
        case 'console-line':
            return <Powershell />;
        case 'powershell':
            return <FaLaptop />;
        case 'laptop':
            return <FaDesktop />;
        case 'database-outline':
            return <FaDatabase />;
        case 'database':
            return <GoDatabase />;
        case 'monitor':
            return <GoTerminal />;
        case 'gitClosedDirectory':
            return <MuiFolderGit />;
        case 'gitOpenDirectory':
            return <MuiFolderGitOpen />;
        case 'readOnlyClosedDirectory':
            return <FaBox style={{ width: '13px', height: '13px', fill: 'var(--neo-warning-text, #ff9800)', display: 'flex', justifyContent: 'center', alignItems: 'center' }} />;
        case 'readOnlyOpenDirectory':
            return <FaBoxOpen style={{ width: '16px', height: '16px', color: 'var(--neo-warning-text, #ff9800)', display: 'flex', justifyContent: 'center', alignItems: 'center' }} />;
        case 'publicClosedDirectory':
            return (
                <span style={{ position: 'relative', display: 'inline-flex' }}>
                    <MuiFolder className="public-folder-color" />
                    <VscGlobe style={{ position: 'absolute', right: -3, bottom: -2, width: 13, height: 13 }} />
                </span>
            );
        case 'publicOpenDirectory':
            return (
                <span style={{ position: 'relative', display: 'inline-flex' }}>
                    <MuiFolderOpen className="public-folder-color" />
                    <VscGlobe style={{ position: 'absolute', right: -3, bottom: -2, width: 13, height: 13 }} />
                </span>
            );
        case 'key':
            // certificate, not a key glyph — `token` is the other half of this section and both
            // would otherwise read as "a key"
            return <PiCertificateLight size={16} />;
        case 'token':
            return <TokenIcon size={16} />;
        case 'timer':
            return <RxLapTimer />;
        case 'bridge':
            // case 'bridge-sub':
            return <GiTallBridge style={{ width: '16px', height: '16px' }} />;
        case 'bridge-mqtt':
            return <SiMqtt style={{ padding: '2px' }} />;
        case 'bridge-nats':
            return <SiNatsdotio style={{ padding: '2px' }} />;
        case 'bridge-db':
            return <PiDatabaseLight style={{ width: '16px', height: '16px' }} />;
        case 'subscriber':
        case 'bridge-child':
            return <BsSignpost />;
        case 'backupdb':
            return <LuDatabaseBackup />;
        case 'appStore':
            return <VscExtensions />;
        case 'DBTable':
            return <TfiLayoutColumn3Alt style={{ width: '12px', height: '16px', rotate: '90deg' }} />;
        case 'camera':
            return <VscDeviceCamera size={16} />;
        case 'blackboxsvr':
            return <VscServer size={16} />;
        case 'event':
            return <VscBell size={16} />;
        case 'DataViewer':
            return <MaterialIcon name="query_stats" size={14} />;
        default:
            // extensions are case-insensitive (the server saves `X.SQL` as a sql file), so retry lower-cased
            if (aType && aType !== aType.toLowerCase()) return icons(aType.toLowerCase(), aIsHome);
            return <VscSymbolFile color="gray" />;
    }
};
export default icons;
