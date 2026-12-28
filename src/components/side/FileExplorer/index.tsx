import { useTranslation } from 'react-i18next';
import { fileMutationMessage, getFileMutationFailure, type FileMutationFailure } from '@/utils/fileMutationFailure';
import { LiveText, showTranslatedToast } from '@/i18n/LiveText';
import en from '@/i18n/locales/en.json';
import { createErrorLog, createFileOperationLog } from '@/components/console/connectionMessages';
import { localizeLoadedBoardError } from './loadBoardFromFile';
import { useTabOrder, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { useCloseTabs } from '@/components/screens/library/useCloseTabs';
import { gCopyFileTree, gDeleteFileList, gDeleteFileTree, gFileTree, gRecentDirectory, gRenameFile, gReplaceTree } from '@/recoil/fileTree';
import { isImage, extractionExtension } from '@/utils';
import { getFileRequestFailureDetails } from '@/utils/fileRequestResult';
import { useCallback, useRef, useState } from 'react';
import { Delete, Download, Update, Rename, TbFolderPlus, TbCloudDown, VscNewFile } from '@/assets/icons/Icon';
import { useRecoilState, useSetRecoilState } from 'recoil';
import { FileTree } from '../../fileTree/file-tree';
import { useEffect } from 'react';
import { getFiles, deleteFile as deleteContextFile } from '@/api/repository/fileTree';
import { FileTreeType, FileType, fileTreeParser } from '@/utils/fileTreeParser';
import OpenFile from './OpenFile';
import { FolderModal } from './FolderModal';
import { getFileList, postFileList } from '@/api/repository/api';
import { DeleteModal } from '../../modal/DeleteModal';
import { LuCloudDownload, LuFilePlus2, LuFolderPlus } from 'react-icons/lu';
import { SIDE_SECTION_FOLDED } from '@/design-system/components/Side';
import { Side, ContextMenu, ContextMenuPosition, Button } from '@/design-system/components';
import { renameManager } from '@/utils/file-manager';
import { UrlDownloadModal } from '../../modal/UrlDownloadModal';
import { recordRecentFile } from '@/utils/recentFiles';
import { useOpenFileTab } from './useOpenFileTab';
import { VscCopy } from 'react-icons/vsc';
import { FileCopy } from '@/utils/UpdateTree';
import { EXTENSION_SET } from '@/utils/constants';
import { Toast } from '@/design-system/components';
import { gWsLog } from '@/recoil/websocket';
import { FileModal } from './FileModal';
import {useFileMutationTabs} from '@/hooks/useFileMoveTabs';
import {getRequestSession} from '@/api/core/requestSession';
import {useFileTreeRead} from '@/hooks/useFileTreeRefresh';
import {useAbortController} from '@/hooks/useAbortController';

export const FileExplorer = ({ pGetInfo, pSavedPath, pDisplay }: any) => {
    const fileMutations = useFileMutationTabs();
    const readTree = useFileTreeRead();
    const treeRequests = useAbortController();
    const { t, i18n } = useTranslation();
    // The read of the whole tree that is out. A folder pressed meanwhile opens after it, in the tree it brings.
    const sRootRead = useRef<Promise<void>>();
    const sParedData: FileTreeType = {
        depth: 0,
        dirs: [],
        files: [],
        id: '',
        name: '',
        parentId: undefined,
        type: 0,
        path: 'ROOT',
        gitClone: false,
        gitUrl: undefined,
        gitStatus: undefined,
        virtual: false,
        isOpen: false,
    };
    const [sMenuPosition, setMenuPosition] = useState<ContextMenuPosition>({ x: 0, y: 0 });
    const [sIsContextMenu, setIsContextMenu] = useState<boolean>(false);
    const setRename = useSetRecoilState(gRenameFile);
    const tabIds = useTabOrder();
    const openFile = useOpenFileTab();
    const { selectTab } = useTabRuntimeCommands();
    const { request: requestClose } = useCloseTabs();
    const askToCloseTab = useCallback((tabId: string) => void requestClose({ tabId }), [requestClose]);
    const [sFileTree, setFileTree] = useRecoilState(gFileTree);
    const [rootDir, setRootDir] = useState<FileTreeType>(sParedData);
    const [selectedFile, setSelectedFile] = useState<FileType | undefined>(undefined);
    const [selectedContextFile, setSelectedContextFile] = useState<FileType | FileTreeType | undefined>(undefined);
    const [sLoadFileTree, setLoadFileTree] = useState<boolean>(false);
    // why the last read of the tree failed, and when the one on screen was read
    const [sLoadError, setLoadError] = useState<{ reason?: string }>();
    const [sLoadedAt, setLoadedAt] = useState<number | undefined>(undefined);
    const [sCollapseTree, setCollapseTree] = useState(true);
    const [sCollapseTabs, setCollapseTabs] = useState(true);
    const [sIsFolderModal, setIsFoldermodal] = useState<boolean>(false);
    const [sIsUrlDownloadModal, setIsUrlDownloadModal] = useState<boolean>(false);
    const [sIsGit, setIsGit] = useState(false);
    const [sIsDeleteModal, setIsDeleteModal] = useState<boolean>(false);
    const setRecentDirectory = useSetRecoilState(gRecentDirectory);
    const setConsoleList = useSetRecoilState<any>(gWsLog);
    const [sSideSizes, setSideSizes] = useState<any>(['15%', '85%']);
    const [sDeleteFileList, setDeleteFileList] = useRecoilState(gDeleteFileList);
    const [sIsFileModal, setIsFileModal] = useState<boolean>(false);
    const DeleteFileTree = useSetRecoilState(gDeleteFileTree);
    const ReplaceTree = useSetRecoilState(gReplaceTree);
    const CopyFileTree = useSetRecoilState(gCopyFileTree);

    useEffect(() => {
        getFileTree();
    }, []);

    useEffect(() => {
        if (!pSavedPath) {
            return;
        }
        const pathArray: any = pSavedPath.split('/');
        onFetchDir(
            {
                depth: pathArray.length,
                dirs: [],
                files: [],
                id: pathArray[pathArray.length - 1],
                name: pathArray[pathArray.length - 1],
                parentId: pathArray[pathArray.length - 2] ? pathArray[pathArray.length - 2] : '0',
                path: '/' + removeLastItem(pathArray).join('/') ? removeLastItem(pathArray).join('/') : '/',
                type: 1,
                gitClone: false,
                gitUrl: undefined,
                gitStatus: undefined,
                virtual: false,
                isOpen: false,
            },
            false
        );
    }, [pSavedPath]);
    useEffect(() => {
        if (sFileTree.name && sFileTree.id) {
            setRootDir(JSON.parse(JSON.stringify(sFileTree)));
            // if (sSearchFilter) handleSearch(sSearchTxt);
        }
    }, [sFileTree]);

    function removeLastItem(array: string[]) {
        if (!Array.isArray(array) || array.length === 0) {
            return array;
        }

        return array.slice(0, array.length - 1);
    }
    const beginTreeRead = () => {
        // Root refresh and folder navigation share one view. A newer navigation
        // cancels the older intent without cancelling any file save/read.
        treeRequests.abort();
        const signal = treeRequests.createSignal();
        const session = getRequestSession();
        setLoadFileTree(false);
        return {signal, canApply: () => !signal.aborted && session === getRequestSession()};
    };
    const getFileTree = async () => {
        const sRead = readRoot();
        sRootRead.current = sRead;
        await sRead;
        if (sRootRead.current === sRead) sRootRead.current = undefined;
    };
    const readRoot = async () => {
        const {signal, canApply} = beginTreeRead();
        setLoadFileTree(true);
        try {
            await readTree(async (_previous, isCurrent) => {
                const response: any = await getFiles('/', {canRetryFileRequest: isCurrent});
                if (!isCurrent()) return;
                const failure = getFileRequestFailureDetails(response, i18n.t('file-explorer-errors.tree-failed.error'));
                if (failure || !response?.data) {
                    setLoadError({ reason: failure?.fallbackUsed ? undefined : failure?.reason });
                    return;
                }
                setLoadError(undefined);
                setLoadedAt(Date.now());
                return fileTreeParser(response.data, '/', 0, '0');
            }, {canApply});
        } catch {
            if (canApply()) setLoadError({});
        } finally {
            if (canApply()) setLoadFileTree(false);
            treeRequests.releaseSignal(signal);
        }
    };

    const onSelect = async (file: FileType) => {
        closeContextMenu();
        const result = await openFile(file);
        if (result.status === 'stale') return;
        if (result.status === 'failed') {
            const { failure } = result;
            Toast.error(localizeLoadedBoardError(failure, i18n.t), {
                testId: 'file-explorer-error-toast',
                id: 'file-explorer-open',
                content: <LiveText render={(translate) => localizeLoadedBoardError(failure, translate)} />,
            });
            return;
        }
        if (result.status === 'opened') pGetInfo();
        recordRecentFile(file);
        if (result.focused) setSelectedFile(file);
    };

    const onFetchDir = async (aSelectedDir: FileTreeType, aIsOpen: boolean) => {
        closeContextMenu();
        const sSession = getRequestSession();
        while (sRootRead.current) await sRootRead.current;
        if (sSession !== getRequestSession()) return;
        const {signal, canApply} = beginTreeRead();
        try {
            await readTree(async (current, isCurrent) => {
                let parsed: FileTreeType | null = null;
                if (aIsOpen) {
                    const response: any = await getFiles(`${aSelectedDir.path}${aSelectedDir.name}/`, {canRetryFileRequest: isCurrent});
                    if (!isCurrent()) return;
                    const failure = getFileRequestFailureDetails(response, i18n.t('file-explorer-errors.folder-failed.error'));
                    if (failure || !response?.success) {
                        Toast.error(failure?.reason ?? i18n.t('file-explorer-errors.folder-failed.error'), {
                            testId: 'file-explorer-error-toast',
                            id: 'file-explorer-fetch-dir',
                            ...(!failure || failure.fallbackUsed ? { content: <LiveText render={(translate) => translate('file-explorer-errors.folder-failed.error')} /> } : {}),
                        });
                        return;
                    }
                    parsed = fileTreeParser(response.data, `${aSelectedDir.path}${aSelectedDir.name}/`, aSelectedDir.depth, aSelectedDir.name);
                    if (aSelectedDir.parentId === 'apps') parsed.readOnly = aSelectedDir.readOnly;
                    parsed.isOpen = true;
                }
                return {...current, dirs:findDir(current as FileTreeType, parsed, aSelectedDir)};
            }, {canApply});
        } catch {
            if (canApply()) {
                Toast.error(i18n.t('file-explorer-errors.folder-failed.error'), {
                    testId: 'file-explorer-error-toast',
                    id: 'file-explorer-fetch-dir',
                    content: <LiveText render={(translate) => translate('file-explorer-errors.folder-failed.error')} />,
                });
            }
        } finally {
            treeRequests.releaseSignal(signal);
        }
    };

    const onRename = async (aSelectedItem: any, aName: string) => {
        const sResultRoot = renameManager(sFileTree as any, aSelectedItem.path + aSelectedItem.name + '-' + aSelectedItem.depth, aName);
        setFileTree(JSON.parse(JSON.stringify(sResultRoot)));
    };

    const findDir = (aOriginDir: FileTreeType, aParedData: FileTreeType | null, aTargetDir: FileTreeType): FileTreeType[] => {
        return aOriginDir.dirs.map((aDir: FileTreeType) => {
            if (aDir.name === aTargetDir.name && aDir.depth === aTargetDir.depth && aDir.path === aTargetDir.path) return aParedData ? { ...aParedData, path: aTargetDir.path } : {...aDir, isOpen:false};
            else if (aTargetDir.path.includes(aDir.name)) {
                return { ...aDir, dirs: findDir(aDir, aParedData, aTargetDir) };
            } else return aDir;
        });
    };

    const onContextMenu = (e: React.MouseEvent, file: FileType | FileTreeType) => {
        e.preventDefault();
        setMenuPosition({ x: e.pageX, y: e.pageY });
        setIsContextMenu(true);
        setSelectedContextFile(file);
        setRecentDirectory(`${file.path}`);
    };

    const closeContextMenu = () => {
        setIsContextMenu(false);
    };

    const deleteFile = () => {
        setIsDeleteModal(true);
        closeContextMenu();
    };

    const deleteFailure = (response: unknown) => {
        const failure = getFileMutationFailure(response);
        if (!failure) return null;
        const entry = failure.kind === 'unconfirmed' || failure.kind === 'cancelled'
            ? createFileOperationLog(`file-explorer-errors.${failure.kind}.error`, en['file-explorer-errors'][failure.kind].error)
            : createErrorLog(failure.kind === 'raw' ? failure.message : undefined, 'file-explorer-errors.delete-failed.error');
        setConsoleList((prev: any) => [...prev, entry]);
        return failure;
    };

    const multiDelete = async (aDelList: any, isCurrent: () => boolean) => {
        const sFailReasons: { name: string; failure: FileMutationFailure }[] = [];
        let preceding: Promise<void> = Promise.resolve();
        // Register every target now in the existing mutation queue. Only the
        // transmission waits for the previous item; later Saves see the intent.
        const pending = aDelList.filter((item: any) => item?.path && item?.name).map((aItem: any) => {
            const wait = preceding, handlers = fileMutations(aItem.path + aItem.name);
            const deleting = deleteContextFile(aItem.path, aItem.name, {recursive: !!aItem.recursive, handlers: {
                ...handlers,
                prepare: async context => {
                    await handlers.prepare?.(context);
                    context.scope.capture();
                    await wait;
                },
            }}).then((aResult: any) => {
                if (!isCurrent()) return;
                const sFailure = deleteFailure(aResult);
                if (!sFailure) {
                    DeleteFileTree(aItem);
                } else {
                    sFailReasons.push({ name: aItem.name, failure: sFailure });
                }
            });
            preceding = deleting.then(() => undefined, () => undefined);
            return deleting;
        });
        await Promise.all(pending);
        if (!isCurrent()) return;
        if (sFailReasons.length > 0) {
            showTranslatedToast(
                Toast.error,
                t => sFailReasons.map(({ name, failure }) => `${name}: ${fileMutationMessage(failure, t, t('file-explorer-errors.delete-failed.error'))}`).join('\n'),
                { testId: 'file-explorer-error-toast', id: 'file-explorer-delete' },
            );
        }
        // getFileTree();
        setRecentDirectory('/');
    };

    const handleDeleteFile = async (isRecursive: boolean) => {
        const session = getRequestSession();
        const isCurrent = () => session === getRequestSession();
        if (sDeleteFileList && (sDeleteFileList as any).length > 0) {
            const sDeleteList = JSON.parse(JSON.stringify(sDeleteFileList)).map((aDelFile: any) => {
                return {
                    path: aDelFile.path,
                    name: aDelFile.name,
                    recursive: isRecursive && aDelFile.type === 1,
                    type: aDelFile.type,
                    depth: aDelFile.depth,
                };
            });
            if (selectedContextFile && selectedContextFile.path && selectedContextFile.name) {
                const sContextItem = {
                    path: selectedContextFile.path,
                    name: selectedContextFile.name,
                    recursive: isRecursive && selectedContextFile.type === 1,
                    type: selectedContextFile.type,
                    depth: selectedContextFile.depth,
                };
                if (!sDeleteList.some((aItem: any) => aItem.path === sContextItem.path && aItem.name === sContextItem.name)) sDeleteList.push(sContextItem);
            }
            setDeleteFileList(undefined);
            setIsDeleteModal(false);
            await multiDelete(sDeleteList, isCurrent);
        } else {
            if (selectedContextFile && selectedContextFile.path && selectedContextFile.name) {
                const sResult: any = await deleteContextFile(selectedContextFile.path, selectedContextFile.name, { recursive: isRecursive, handlers: fileMutations(selectedContextFile.path + selectedContextFile.name) });
                if (!isCurrent()) return;
                const sFailure = deleteFailure(sResult);
                if (!sFailure) {
                    // getFileTree();
                    DeleteFileTree(selectedContextFile);
                    setRecentDirectory('/');
                } else {
                    showTranslatedToast(Toast.error, t => fileMutationMessage(sFailure, t, t('file-explorer-errors.delete-failed.error')), {
                        testId: 'file-explorer-error-toast', id: 'file-explorer-delete',
                    });
                }
            }
        }
        if (isCurrent()) setIsDeleteModal(false);
    };

    const downloadFile = async () => {
        if (selectedContextFile !== undefined) {
            const sData: any = await getFiles(`${selectedContextFile.path}${selectedContextFile.name}`);

            const sBlob = new Blob([sData], { type: `text/plain` });
            const sLink = document.createElement('a');
            sLink.href = URL.createObjectURL(sBlob);
            sLink.setAttribute('download', selectedContextFile.name);
            sLink.click();
            URL.revokeObjectURL(sLink.href);
            closeContextMenu();
        }
    };

    const updateGitFolder = async () => {
        if (selectedContextFile !== undefined) {
            const sResult: any = await postFileList({ url: (selectedContextFile as any).gitUrl, command: 'pull' }, `${selectedContextFile.path}${selectedContextFile.name}`, '');
            if (sResult && sResult.success) {
                const sTargetTree: any = await getFileList('', selectedContextFile.path + selectedContextFile.name + '/', '');
                const sParsedTree = fileTreeParser(
                    sTargetTree.data,
                    selectedContextFile.path + selectedContextFile.name + '/',
                    selectedContextFile.depth,
                    selectedContextFile.name
                );
                ReplaceTree({ ...selectedContextFile, dirs: sParsedTree.dirs, files: sParsedTree.files, isOpen: true });
            } else {
                const failure = getFileMutationFailure(sResult) ?? { kind: 'fallback' };
                showTranslatedToast(Toast.error, t => fileMutationMessage(failure, t, t('file-explorer-errors.pull-failed.error')), {
                    testId: 'file-explorer-error-toast', id: 'file-explorer-pull',
                });
            }
            closeContextMenu();
        }
    };

    const handleFolder = (aHandle: boolean, aEvent: any, aIsGit: boolean) => {
        if (aEvent) {
            aEvent.stopPropagation();
        }
        setIsGit(aIsGit);
        setIsFoldermodal(aHandle);
        closeContextMenu();
    };

    const handleRefresh = () => {
        getFileTree();
    };

    const handleRename = () => {
        if (selectedContextFile !== undefined) {
            setRename(selectedContextFile as any);
        }
        closeContextMenu();
    };

    const handleCopy = async () => {
        const sCopiedFile = await FileCopy(selectedContextFile);
        if (sCopiedFile) {
            CopyFileTree(sCopiedFile);
        }
        closeContextMenu();
    };

    const handleFile = (aEvent: any) => {
        if (aEvent) {
            aEvent.stopPropagation();
        }
        setIsFileModal(true);
        closeContextMenu();
    };

    // dragged down to its name, the open tabs' section is folded too
    const sIsTabsOpen = sCollapseTabs && sSideSizes[0] !== SIDE_SECTION_FOLDED;
    const handleOpenFileArea = () => {
        setCollapseTabs(!sIsTabsOpen);
        if (!sIsTabsOpen && sSideSizes[0] === SIDE_SECTION_FOLDED) setSideSizes(['15%', '85%']);
    };

    return (
        <>
            <Side.Container style={{ display: pDisplay ? '' : 'none' }} splitSizes={sSideSizes} onSplitChange={setSideSizes}>
                <Side.Section folded={!sCollapseTabs}>
                    {/* the panel stays mounted while another is open: its buttons must not */}
                    {pDisplay && (
                        <Side.HeaderActions>
                            <Button.Group>
                                <Button size="side" variant="ghost" isToolTip toolTipContent={t('explorer.new-file-tip.label')} data-testid="file-explorer-new-file" icon={<LuFilePlus2 size={16} />} onClick={(aEvent: any) => handleFile(aEvent)} />
                                <Button
                                    size="side"
                                    variant="ghost"
                                    isToolTip
                                    toolTipContent={t('explorer.new-folder-tip.label')}
                                    data-testid="file-explorer-new-folder"
                                    icon={<LuFolderPlus size={16} />}
                                    onClick={(aEvent: any) => handleFolder(true, aEvent, false)}
                                />
                                <Button
                                    size="side"
                                    variant="ghost"
                                    isToolTip
                                    toolTipContent={t('explorer.git-tip.label')}
                                    data-testid="file-explorer-git-clone"
                                    icon={<LuCloudDownload size={16} />}
                                    onClick={(aEvent: any) => handleFolder(true, aEvent, true)}
                                />
                                <Side.Refresh aria-label={t('explorer.refresh.label')} data-testid="file-explorer-refresh" pLoading={sLoadFileTree} onClick={handleRefresh} />
                            </Button.Group>
                        </Side.HeaderActions>
                    )}
                    <Side.Collapse pCallback={handleOpenFileArea} pCollapseState={sIsTabsOpen}>
                        <span>{t('explorer.open-editors.label')}</span>
                    </Side.Collapse>
                    {sIsTabsOpen && (
                        <Side.List>
                            {tabIds.map(tabId => (
                                <OpenFile tabId={tabId} pSetSelectedTab={selectTab} pOnClose={askToCloseTab} key={tabId} />
                            ))}
                        </Side.List>
                    )}
                </Side.Section>
                <Side.Section folded={!sCollapseTree}>
                    <Side.Collapse pCallback={() => setCollapseTree(!sCollapseTree)} pCollapseState={sCollapseTree}>
                        <span>{t('group-kind.file.many.label')}</span>
                    </Side.Collapse>
                    {sCollapseTree && (
                        <>
                            <Side.State
                                data-testid="file-explorer-load-error"
                                pLoading={sLoadFileTree}
                                pError={sLoadError && (sLoadError.reason ?? t('file-explorer-errors.tree-failed.error'))}
                                pLoadedAt={sLoadedAt}
                                pIsEmpty={!sFileTree.dirs.length && !sFileTree.files.length}
                                pEmpty={t('workspace.controls.no-files.message')}
                                pOnRetry={handleRefresh}
                            />
                            <Side.List>
                                <FileTree
                                    rootDir={rootDir}
                                    selectedFile={selectedFile}
                                    onSelect={onSelect}
                                    onFetchDir={onFetchDir}
                                    onContextMenu={onContextMenu}
                                    onRefresh={handleRefresh}
                                    onSetFileTree={setFileTree}
                                    onRename={onRename}
                                />
                            </Side.List>
                            <ContextMenu isOpen={sIsContextMenu} position={sMenuPosition} onClose={closeContextMenu} data-testid="file-context-menu">
                                {(selectedContextFile as any)?.type === 1 && !(selectedContextFile as any)?.virtual ? (
                                    <>
                                        <ContextMenu.Item onClick={(aEvent: any) => handleFile(aEvent)} data-testid="new-file">
                                            <VscNewFile size={16} />
                                            <span>{t('explorer.new-file.label')}</span>
                                        </ContextMenu.Item>
                                        <ContextMenu.Item onClick={(aEvent: any) => handleFolder(true, aEvent, false)} data-testid="new-folder">
                                            <TbFolderPlus size={16} />
                                            <span>{t('explorer.new-folder.label')}</span>
                                        </ContextMenu.Item>
                                        <ContextMenu.Item onClick={(aEvent: any) => handleFolder(true, aEvent, true)} data-testid="git-clone">
                                            <TbCloudDown size={16} />
                                            <span>{t('explorer.git.label')}</span>
                                        </ContextMenu.Item>
                                    </>
                                ) : null}
                                {(selectedContextFile as any)?.type === 0 &&
                                    !isImage((selectedContextFile as any).name as string) &&
                                    EXTENSION_SET.has(extractionExtension((selectedContextFile as any)?.id)) && (
                                        <ContextMenu.Item onClick={handleCopy} data-testid="duplicate">
                                            <VscCopy />
                                            <span>{t('explorer.duplicate.label')}</span>
                                        </ContextMenu.Item>
                                    )}
                                {!(selectedContextFile as any)?.readOnly &&
                                    ((selectedContextFile as any)?.type === 1 || EXTENSION_SET.has(extractionExtension((selectedContextFile as any)?.id))) && (
                                        <ContextMenu.Item onClick={handleRename} data-testid="rename">
                                            <Rename />
                                            <span>{t('explorer.rename.label')}</span>
                                        </ContextMenu.Item>
                                    )}
                                {(selectedContextFile as any)?.gitClone ? (
                                    <ContextMenu.Item onClick={updateGitFolder} data-testid="update">
                                        <Update />
                                        <span>{t('explorer.update.label')}</span>
                                    </ContextMenu.Item>
                                ) : null}
                                {!(selectedContextFile as any)?.readOnly &&
                                    ((selectedContextFile as any)?.type === 1 || EXTENSION_SET.has(extractionExtension((selectedContextFile as any)?.id))) && (
                                        <ContextMenu.Item onClick={deleteFile} data-testid="delete">
                                            <Delete />
                                            <span>{t('explorer.delete.label')}</span>
                                        </ContextMenu.Item>
                                    )}
                                {(selectedContextFile as any)?.content ? (
                                    <ContextMenu.Item onClick={downloadFile}>
                                        <Download />
                                        <span>{t('explorer.download.label')}</span>
                                    </ContextMenu.Item>
                                ) : null}
                            </ContextMenu>
                        </>
                    )}
                </Side.Section>
            </Side.Container>
            {sIsFileModal ? <FileModal setIsOpen={setIsFileModal} /> : null}
            {sIsFolderModal ? <FolderModal pIsGit={sIsGit} setIsOpen={handleFolder} /> : null}
            {sIsDeleteModal ? <DeleteModal setIsOpen={setIsDeleteModal} pFileInfo={selectedContextFile} pCallback={handleDeleteFile} /> : null}
            {sIsUrlDownloadModal && <UrlDownloadModal setIsOpen={setIsUrlDownloadModal} pCallback={handleRefresh} />}
        </>
    );
};
