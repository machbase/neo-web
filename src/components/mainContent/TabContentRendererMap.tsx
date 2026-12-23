import Sql from '../sql';
import Tql from '../tql';
import Dashboard from '../dashboard';
import Shell from '../shell/Shell';
import NewBoard from '../newBoard';
import LegacyNewBoard from '../newBoard/legacy';
import { useExperiment } from '@/hooks/useExperiment';
import TagAnalyzer from '@/components/tagAnalyzer/application/TagAnalyzer';
import type { BoardInfo } from '@/components/tagAnalyzer/board/boardModel';
import { WorkSheet } from '@/components/worksheet/WorkSheet';
import { ImageBox } from '@/components/imageBox/ImageBox';
import { TextExtension, textEditorLanguages } from '@/components/textExtension/TextExtension';
import { SecurityKey } from '@/components/securityKey';
import { ApiToken } from '../securityKey/apiToken';
import { Timer } from '../timer';
import { ShellManage } from '@/components/ShellManage';
import { Bridge } from '../bridge';
import { SSHKey } from '../sshkey';
import { LanguagePage } from '../extension/LanguageSettings';
import { Subscriber } from '../bridge/subscriber';
import { BackupDatabase } from '../database/backup';
import { AppInfo } from '../side/AppStore/info';
import { AppView } from '../appView/AppView';
import { DBTablePage } from '../side/DBExplorer/tablePage';
import DataViewerPage from '../dataViewer/DataViewerPage';
import { UnknownExtension } from '../unknownExtension';
import { CameraPage } from '../side/Camera/cameraPage';
import { EventPage } from '../side/Camera/Event';
import { ServerPage } from '../side/Camera/serverPage';
import { SCREEN_COMPONENTS } from '../screens';
import { WithList } from '../workspaceNav/ListToggle';
import { SCREEN_PANEL } from '../workspaceNav/menu';
import { SCREEN_KINDS, type ScreenKind } from '@/features/tabs/core/screens';
import { useLayoutEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { boardKind } from '@/features/tabs/runtime/boardProjection';
import type { TabKind } from '@/features/tabs/core/types';
import { useSelectedTabId, type GBoardListType } from '@/features/tabs/runtime';

interface RenderProps {
    board: GBoardListType;
    isActiveTab: boolean;
    externalSyncRevision: number;
    width: number;
    onSave: () => void;
    setIsSaveModal: Dispatch<SetStateAction<boolean>>;
    setIsOpenModal: Dispatch<SetStateAction<boolean>>;
    pGetInfo: () => void;
    pExtentionList: unknown[];
    pDragStat: boolean;
    pSetDragStat: (dragging: boolean) => void;
    pDraged: boolean;
    pSideSizes: (number | string)[];
}
export type TabContentRenderer = (props: RenderProps) => JSX.Element | null;

// Linked files always derive their kind from the actual filename. A file
// called "a.term" must never start a shell.
export function tabContentKind(board: GBoardListType): TabKind {
    return boardKind(board);
}

const NewTab: TabContentRenderer = ({ board, pExtentionList, pGetInfo, setIsOpenModal, isActiveTab }) => {
    const { getExperiment } = useExperiment();
    const props = { ownerTabId: board.id, pExtentionList, pGetInfo, setIsOpenModal };
    return getExperiment() ? <NewBoard {...props} pIsActiveTab={isActiveTab} /> : <LegacyNewBoard {...props} />;
};

const AnalyzerTab: TabContentRenderer = ({ board, isActiveTab }) => {
    const [hasBeenActivated, setActivated] = useState(isActiveTab);
    useLayoutEffect(() => {
        if (isActiveTab) setActivated(true);
    }, [isActiveTab]);
    if (!hasBeenActivated && !isActiveTab) return null;
    return <TagAnalyzer info={board as unknown as BoardInfo} />;
};

const TextTab: TabContentRenderer = ({ board, isActiveTab, onSave, setIsSaveModal }) => (
    <TextExtension ownerTabId={board.id} pIsActiveTab={isActiveTab} pCode={board.code}
        pLang={textEditorLanguages[tabContentKind(board) as keyof typeof textEditorLanguages]}
        pHandleSaveModalOpen={onSave} setIsOpenModal={setIsSaveModal} />
);

const management = (board: GBoardListType) => ({ ownerTabId: board.id, mode: board.mode, pCode: board.code });

// The workspace screens take no props from the tab yet.
const screenTabs = Object.fromEntries(
    SCREEN_KINDS.map((kind) => {
        const Component = SCREEN_COMPONENTS[kind];
        const sList = SCREEN_PANEL[kind];
        return [kind, () => (sList ? <WithList panel={sList}><Component /></WithList> : <Component />)];
    }),
) as unknown as Record<ScreenKind, TabContentRenderer>;

export const TabContentRendererMap: Record<TabKind, TabContentRenderer> = {
    ...screenTabs,
    new: NewTab,
    sql: ({ board, externalSyncRevision, isActiveTab, pSetDragStat, onSave, setIsSaveModal }) => (
        <Sql pInfo={board} externalSyncRevision={externalSyncRevision} pIsActiveTab={isActiveTab}
            pSetDragStat={pSetDragStat} pHandleSaveModalOpen={onSave} setIsSaveModal={setIsSaveModal} />
    ),
    tql: ({ board, externalSyncRevision, isActiveTab, pSetDragStat, onSave, setIsSaveModal }) => (
        <Tql ownerTabId={board.id} pCode={board.code} pIsSave={board.path} externalSyncRevision={externalSyncRevision}
            pIsActiveTab={isActiveTab} pSetDragStat={pSetDragStat} pHandleSaveModalOpen={onSave} setIsSaveModal={setIsSaveModal} />
    ),
    wrk: ({ board, isActiveTab, onSave, setIsSaveModal }) => (
        <WorkSheet pId={board.id} pSheet={board.sheet} pIsActiveTab={isActiveTab}
            pHandleSaveModalOpen={onSave} setIsSaveModal={setIsSaveModal} />
    ),
    taz: AnalyzerTab,
    dsh: ({ board, pDragStat, width, onSave, setIsSaveModal, pDraged, pSideSizes }) => (
        <Dashboard pInfo={board} pId={board.id} pIsSave={board.path} pDragStat={pDragStat} pWidth={width}
            pHandleSaveModalOpen={onSave} pSetIsSaveModal={setIsSaveModal} pDraged={pDraged} pSideSizes={pSideSizes} />
    ),
    term: function ShellTab({ board, width }) {
        const selectedTabId = useSelectedTabId();
        return <Shell pSelectedTab={selectedTabId} pInfo={board} pId={board.id} pWidth={width} />;
    },
    json: TextTab, csv: TextTab, md: TextTab, txt: TextTab, html: TextTab, css: TextTab, js: TextTab,
    image: ({ board }) => <ImageBox pBase64Code={board.code} pType={board.type} />,
    unknown: ({ board, isActiveTab }) => <UnknownExtension pIsActiveTab={isActiveTab} pCode={board.code} />,
    key: ({ board }) => <SecurityKey {...management(board)} />,
    token: ({ board }) => <ApiToken {...management(board)} />,
    timer: ({ board }) => <Timer {...management(board)} />,
    'shell-manage': ({ board }) => <ShellManage {...management(board)} />,
    bridge: ({ board }) => <Bridge {...management(board)} />,
    subscriber: ({ board }) => <Subscriber {...management(board)} />,
    camera: ({ board, isActiveTab }) => <CameraPage {...management(board)} isActiveTab={isActiveTab} />,
    'ssh-key': () => <SSHKey />,
    language: ({ isActiveTab }) => isActiveTab ? <LanguagePage /> : null,
    backupdb: ({ board }) => <BackupDatabase pCode={board} />,
    appStore: ({ board, isActiveTab }) => <AppInfo pCode={board.code} pIsActiveTab={isActiveTab} />,
    appView: ({ board, isActiveTab }) => <AppView pAppName={board.code?.appName} pIsActiveTab={isActiveTab} />,
    DBTable: ({ board, isActiveTab }) => <DBTablePage pCode={board} pIsActiveTab={isActiveTab} />,
    DataViewer: ({ board }) => <DataViewerPage pCode={board.code} embedded />,
    blackboxsvr: ({ board }) => <ServerPage pCode={board.code} />,
    event: ({ board }) => <EventPage pServerConfig={board.code} />,
};
