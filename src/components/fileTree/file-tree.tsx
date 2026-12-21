import { showTranslatedToast } from '@/i18n/LiveText';
import { localizeFileDecision } from '@/utils/localizeFileDecision';
import { filePathOf } from '@/features/tabs/runtime/hooks';
import React, { useState, useEffect, useRef } from 'react';
import styled from '@emotion/styled';
import icons from '@/utils/icons';
import { FileTreeType, FileType, sortDir, sortFile } from '@/utils/fileTreeParser';
import { useRecoilState, useSetRecoilState, useRecoilCallback } from 'recoil';
import { getRequestSession } from '@/api/core/requestSession';
import { isSameFilePath } from '@/utils/fileIdentity';
import { useTabSelector } from '@/features/tabs/runtime';
import { gDeleteFileList, gFileTree, gRecentDirectory, gRenameFile } from '@/recoil/fileTree';
import { extractionExtension } from '@/utils';
import { getFileNameAndExtension, getFileNameOnly } from '@/utils/fileNameUtils';
import { BiDownload } from '@/assets/icons/Icon';
import { ErrorBoundary } from '@/design-system/components/ErrorBoundary';
import { postFileList } from '@/api/repository/api';
import { findItemByUniqueKey, findParentDirByUniqueKey } from '@/utils/file-manager';
import useThrottle from '@/hooks/useThrottle';
import { useFileMutationTabs } from '@/hooks/useFileMoveTabs';
import { moveFile } from '@/api/repository/fileTree';
import { resolveCloneTarget } from '@/utils/fileExistence';
import { useClonePrompt } from '@/components/modal/useOverwritePrompt';
import { isTypingName, validateName } from '@/utils/fileName';
import { isInDropSection, isMultiSelectClick } from './fileTreePath';
import { fileMutationMessage, getFileMutationFailure, type FileMutationFailure } from '@/utils/fileMutationFailure';
import { Toast } from '@/design-system/components';
import { Tooltip } from 'react-tooltip';
import { EXTENSION_SET } from '@/utils/constants';
import { Input } from '@/design-system/components';

interface FileTreeProps {
    rootDir: FileTreeType;
    selectedFile: FileType | undefined;
    onSelect: (file: FileType) => void;
    onFetchDir: (item: FileTreeType, isOpen: boolean) => void;
    onContextMenu: (e: React.MouseEvent<HTMLDivElement>, file: FileType | FileTreeType) => void;
    onRefresh?: (e?: React.MouseEvent<HTMLDivElement>) => void;
    onSetFileTree: (fileTree: any) => void;
    onRename: (item: any, name: string) => void;
}

const FileTreeKeyList = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'];

export const FileTree = (props: FileTreeProps) => {
    const moveTabs = useFileMutationTabs();
    const setRecentDirectory = useSetRecoilState(gRecentDirectory);
    const [sEnterItem, setEnterItem] = useState<any>(null);
    const [sDeleteFileList, setDeleteFileList] = useRecoilState(gDeleteFileList);
    const [sIsDnd, setIsDnd] = useState<boolean>(false);
    const getFileTree = useRecoilCallback(({snapshot}) => () => snapshot.getLoadable(gFileTree).getValue(), []);
    const [sIsDropZone, setIsDropZone] = useState<boolean>(false);
    const sTreeRef = useRef<any>(null);
    const [sKeyItem, setKeyItem] = useState<string>('');
    const [sDragOverItem, setDragOverItem] = useState<string>('');
    const HandleRootClick = (e: any) => {
        if (isMultiSelectClick(e)) return;
        setKeyItem('');
        setDeleteFileList(undefined);
        setEnterItem(null);
        setRecentDirectory('/');
    };
    const DndClear = () => {
        setDeleteFileList(undefined);
        setEnterItem(null);
        setIsDnd(false);
    };
    const modifyDepth = (aDir: any) => {
        const abc = JSON.parse(JSON.stringify(aDir));
        if (aDir.dirs.length > 0) {
            abc.dirs = aDir.dirs.map((bDir: any) => {
                if (bDir.dirs.length > 0 || bDir.files.length > 0) {
                    return modifyDepth({ ...bDir, depth: aDir.depth + 1, path: aDir.path + aDir.name + '/' });
                } else return { ...bDir, depth: aDir.depth + 1, path: aDir.path + aDir.name + '/' };
            });
        }
        if (aDir.files.length > 0) {
            abc.files = aDir.files.map((aFile: any) => {
                return { ...aFile, depth: aDir.depth + 1, path: aDir.path + aDir.name + '/' };
            });
        }
        return abc;
    };
    const removeFile = (aRoot: any, aItem: any) => {
        const sPath = aItem.path.split('/').filter((aPath: string) => !!aPath);
        if (sPath && sPath.length > 0) {
            const sTmpDir = removeTargetFile(aRoot, aItem);
            aRoot.dirs = sTmpDir;
            return aRoot;
        } else {
            const sTmpFile = aRoot.files.filter((aFile: any) => !(aFile.name === aItem.name && aFile.path === aItem.path && aFile.depth === aItem.depth));
            aRoot.files = sTmpFile;
            return aRoot;
        }
    };
    const removeTargetFile = (aOriginDir: FileTreeType, aParedData: FileTreeType): any => {
        return aOriginDir.dirs.map((aDir: FileTreeType) => {
            if (aDir.path + aDir.name + '/' === aParedData.path && aDir.depth === aParedData.depth - 1) {
                const tmpFiles = aDir.files.filter((aFiles: any) => !(aFiles.name === aParedData.name && aFiles.path === aParedData.path && aFiles.depth === aFiles.depth));
                return { ...aDir, files: tmpFiles };
            } else if (aParedData.path.includes(aDir.name)) {
                return { ...aDir, dirs: removeTargetFile(aDir, aParedData) };
            } else return aDir;
        });
    };
    const addTargetFile = (aOriginDir: FileTreeType, aParedData: FileTreeType, aAddTargetPath: string): any => {
        return aOriginDir.dirs.map((aDir: any) => {
            if (
                sEnterItem.type === 0
                    ? aDir.depth + 1 === sEnterItem.depth && aDir.path + aDir.name + '/' === sEnterItem.path
                    : aDir.depth === sEnterItem.depth && aDir.name === sEnterItem.name && aDir.path === sEnterItem.path
            ) {
                // A newer listing may already contain the completed move.
                if (aDir.files.some((file: FileType) => isSameFilePath(file.path + file.name, aAddTargetPath + aParedData.name))) return aDir;
                return {
                    ...aDir,
                    files: [
                        ...aDir.files,
                        {
                            ...aParedData,
                            depth: sEnterItem.type === 0 ? sEnterItem.depth : sEnterItem.depth + 1,
                            parentId: sEnterItem.type === 0 ? sEnterItem.parentId : aDir.id,
                            path: sEnterItem.type === 0 ? sEnterItem.path : sEnterItem.path + sEnterItem.name + '/',
                        },
                    ],
                };
            } else if (sEnterItem.path.includes(aDir.name)) {
                return { ...aDir, dirs: addTargetFile(aDir, aParedData, aAddTargetPath) };
            } else return aDir;
        });
    };
    const removeDir = (aRoot: any, aItem: any) => {
        const sPath = aItem.path.split('/').filter((aPath: string) => !!aPath);
        if (sPath && sPath.length > 0) {
            const sTmpDir = removeTargetDir(aRoot, aItem);
            aRoot.dirs = sTmpDir;
            return aRoot;
        } else {
            const sTmpDir = aRoot.dirs.filter((aDir: any) => !(aDir.name === aItem.name && aDir.path === aItem.path && aDir.depth === aItem.depth));
            aRoot.dirs = sTmpDir;
            return aRoot;
        }
    };
    const removeTargetDir = (aOriginDir: FileTreeType, aParedData: FileTreeType): any => {
        return aOriginDir.dirs.map((aDir: FileTreeType) => {
            if (aDir.depth + 1 === aParedData.depth && aDir.path + aDir.name + '/' === aParedData.path) {
                const tmpDir = aDir.dirs.filter((aDir: any) => !(aDir.name === aParedData.name && aDir.path === aParedData.path && aDir.depth === aParedData.depth));
                return { ...aDir, dirs: tmpDir };
            } else if (aParedData.path.includes(aDir.name)) {
                return { ...aDir, dirs: removeTargetDir(aDir, aParedData) };
            } else return aDir;
        });
    };
    const addTargetDir = (aOriginDir: FileTreeType, aParedData: FileTreeType, aAddTargetPath: string): any => {
        return aOriginDir.dirs.map((aDir: any) => {
            if (
                sEnterItem.type === 0
                    ? aDir.depth + 1 === sEnterItem.depth && aDir.path + aDir.name + '/' === sEnterItem.path
                    : aDir.depth === sEnterItem.depth && aDir.name === sEnterItem.name && aDir.path === sEnterItem.path
            ) {
                if (aDir.dirs.some((dir: FileTreeType) => isSameFilePath(dir.path + dir.name, aAddTargetPath + aParedData.name))) return aDir;
                const sTmp = {
                    ...aDir,
                    dirs: [
                        ...aDir.dirs,
                        {
                            ...aParedData,
                            depth: sEnterItem.type === 0 ? sEnterItem.depth : sEnterItem.depth + 1,
                            parentId: sEnterItem.type === 0 ? sEnterItem.parentId : aDir.id,
                            path: sEnterItem.type === 0 ? sEnterItem.path : sEnterItem.path + sEnterItem.name + '/',
                        },
                    ],
                };
                const sFixedDepthDirs = modifyDepth(sTmp);
                return sFixedDepthDirs;
            } else if (sEnterItem.path.includes(aDir.name)) {
                return { ...aDir, dirs: addTargetDir(aDir, aParedData, aAddTargetPath) };
            } else return aDir;
        });
    };
    const handleKeyDown = (e: any) => {
        if (!FileTreeKeyList.includes(e.code)) return;
        if (!sKeyItem) {
            setKeyItem(sTreeRef.current.childNodes[0].id);
            return;
        }
        const TreeNodeIdList = Array.from(sTreeRef.current.childNodes).map((aChild: any) => {
            return aChild.id;
        });
        const TargetChildIndex = TreeNodeIdList.indexOf(sKeyItem);
        switch (e.code) {
            case 'ArrowUp':
                {
                    e.stopPropagation();
                    if (TargetChildIndex === 0) {
                        setKeyItem(TreeNodeIdList[0]);
                        break;
                    } else setKeyItem(TreeNodeIdList[TargetChildIndex - 1]);
                }
                break;
            case 'ArrowDown':
                {
                    e.stopPropagation();
                    if (TargetChildIndex === TreeNodeIdList.length - 1) {
                        setKeyItem(TreeNodeIdList[TreeNodeIdList.length - 1]);
                        break;
                    } else setKeyItem(TreeNodeIdList[TargetChildIndex + 1]);
                }
                break;
            case 'Enter':
                {
                    e.stopPropagation();
                    if (!sKeyItem) break;
                    const sTargetItem = findItemByUniqueKey(props.rootDir, sKeyItem);
                    if (sTargetItem.virtual) break;
                    if (!sTargetItem) break;
                    sTargetItem.type === 0
                        ? (props.onSelect(sTargetItem), setKeyItem(''))
                        : sTargetItem.isOpen
                        ? props.onFetchDir(sTargetItem, false)
                        : props.onFetchDir(sTargetItem, true);
                }
                break;
            case 'ArrowRight':
                {
                    e.stopPropagation();
                    if (!sKeyItem) break;
                    const sTargetItem = findItemByUniqueKey(props.rootDir, sKeyItem);
                    if (!sTargetItem) break;
                    if (sTargetItem.virtual) break;
                    if (sTargetItem.type === 1) {
                        if (sTargetItem.dirs.length === 0 && sTargetItem.files.length === 0) {
                            sTargetItem.isOpen ? null : props.onFetchDir(sTargetItem, true);
                            break;
                        }
                        sTargetItem.isOpen ? setKeyItem(TreeNodeIdList[TargetChildIndex + 1]) : props.onFetchDir(sTargetItem, true);
                    }
                }
                break;
            case 'ArrowLeft':
                {
                    e.stopPropagation();
                    if (!sKeyItem) break;
                    const sTargetItem = findItemByUniqueKey(props.rootDir, sKeyItem);
                    if (!sTargetItem) break;
                    if (sTargetItem.type === 1 && !sTargetItem.isOpen && sTargetItem.path == '/') break;
                    if (sTargetItem.type === 1 && sTargetItem.isOpen) {
                        props.onFetchDir(sTargetItem, false);
                        break;
                    }
                    const sParentUniqueKey = findParentDirByUniqueKey(props.rootDir, sKeyItem);
                    if (sParentUniqueKey !== '/\\-0') setKeyItem(sParentUniqueKey);
                }
                break;
        }
    };
    const handleRename = async (aFile: any, aName: string) => {
        let sExpand: string = '';
        if (aFile.type === 0) {
            const { extension } = getFileNameAndExtension(aFile.name);
            sExpand = extension ? '.' + extension : '';
        }
        if (getFileNameOnly(aFile.name) === aName) return;
        const sOldName = aFile.path + aFile.name;
        const sCurName = aFile.path + aName + sExpand;
        const handlers = moveTabs(sOldName);
        const sRenameResult: any = await moveFile(sOldName, sCurName, {...handlers, onMoved: async context => {
            await handlers.onMoved?.(context);
            if (context.isCurrent()) props.onRename(aFile, aName + sExpand);
        }});
        const sFailure = getFileMutationFailure(sRenameResult);
        if (sFailure) showTranslatedToast(Toast.error, t => fileMutationMessage(sFailure, t, t('file-explorer-errors.rename-failed.error')), {
            testId: 'file-explorer-error-toast', id: 'file-explorer-rename',
        });
    };
    const handleDragOver: any = () => {
        const sTargetItem = findItemByUniqueKey(props.rootDir, sDragOverItem);
        if (sTargetItem && sTargetItem.type === 1) {
            props.onFetchDir(sTargetItem, true);
        }
        if (sDragOverItem !== '') setDragOverItem('');
    };

    useThrottle(sDragOverItem, handleDragOver, 1000);

    useEffect(() => {
        if (sIsDnd) {
            if (!sEnterItem && !sIsDropZone) {
                DndClear();
                return;
            }
            let sParsedList: any = [];
            let sAddTargetPath: string = '';
            // ROOT (DROP ZONE)
            if (sIsDropZone) {
                sAddTargetPath = '/';
                sParsedList = (sDeleteFileList as any).filter((aTarget: any) => aTarget.path !== '/');
                setIsDropZone(false);
            } else {
                // FILE
                if (sEnterItem.type === 0) {
                    sAddTargetPath = sEnterItem.path;
                    sParsedList = (sDeleteFileList as any).filter((aTarget: any) => aTarget.path !== sEnterItem.path);
                }
                // DIR
                else {
                    sAddTargetPath = sEnterItem.path + sEnterItem.name + '/';
                    sParsedList = (sDeleteFileList as any).filter((aTarget: any) => aTarget.path !== sEnterItem.path + sEnterItem.name + '/' && aTarget.name !== sEnterItem.name);
                }
            }
            if (!sParsedList.length || !sAddTargetPath) {
                DndClear();
                return;
            }

            (async () => {
                const sFailedMoves: Array<{ name: string; failure: FileMutationFailure }> = [];

                const session = getRequestSession();
                const isCurrent = () => session === getRequestSession();
                let preceding: Promise<void> = Promise.resolve();
                // Like multiDelete, register the whole gesture now. Queued items
                // retain this login and cannot become new-login operations later.
                const pending = sParsedList.map((aItem: any) => {
                    const sOldPath = aItem.path + aItem.name;
                    const sDestinationPath = sIsDropZone ? '/' + aItem.name : sEnterItem.path + (sEnterItem.type === 0 ? '' : sEnterItem.name + '/') + aItem.name;
                    const wait = preceding, handlers = moveTabs(sOldPath);
                    const moving = moveFile(sOldPath, sDestinationPath, {...handlers,
                        prepare: async (context, paths) => {
                            await handlers.prepare?.(context, paths);
                            context.scope.capture();
                            await wait;
                        },
                    }).then((aResult: any) => {
                        if (!isCurrent()) return;
                        const sFailure = getFileMutationFailure(aResult);
                        if (sFailure) {
                            sFailedMoves.push({ name: aItem.name, failure: sFailure });
                            return;
                        }
                        // Apply each completed move to today's tree, keeping
                        // unrelated file changes made while this gesture waited.
                        let tree = JSON.parse(JSON.stringify(getFileTree()));
                        tree = aItem.type === 0 ? removeFile(tree, aItem) : removeDir(tree, aItem);
                        if (sAddTargetPath === '/') {
                            if (aItem.type === 1) {
                                if (!tree.dirs.some((dir: FileTreeType) => isSameFilePath(dir.path + dir.name, sDestinationPath))) {
                                    const dir = {...aItem, depth: 1, parentId: '0', path: '/'};
                                    tree.dirs.push(modifyDepth(dir));
                                }
                            } else if (!tree.files.some((file: FileType) => isSameFilePath(file.path + file.name, sDestinationPath))) {
                                tree.files.push({...aItem, depth: 1, parentId: '0', path: '/'});
                            }
                        } else if (aItem.type === 0) tree.dirs = addTargetFile(tree, aItem, sAddTargetPath);
                        else tree.dirs = addTargetDir(tree, aItem, sAddTargetPath);
                        props.onSetFileTree(tree);
                    });
                    preceding = moving.then(() => undefined, () => undefined);
                    return moving;
                });
                await Promise.all(pending);
                if (!isCurrent()) return;
                if (sFailedMoves.length > 0) {
                    showTranslatedToast(
                        Toast.error,
                        t => sFailedMoves.map(({ name, failure }) => `${name}: ${fileMutationMessage(failure, t, t('file-explorer-errors.move-failed.error'))}`).join('\n'),
                        { testId: 'file-explorer-error-toast', id: 'file-explorer-move' },
                    );
                }
                DndClear();
            })();
        }
    }, [sIsDnd]);

    return (
        <div tabIndex={-1} onBlur={() => setKeyItem('')} onKeyDown={handleKeyDown} onClick={HandleRootClick} data-testid="file-tree">
            <div ref={sTreeRef}>
                <SubTree
                    directory={props.rootDir}
                    {...props}
                    sEnterItem={sEnterItem}
                    setEnterItem={setEnterItem}
                    sDndTargetList={sDeleteFileList}
                    setDndTargetList={setDeleteFileList}
                    setIsDnd={setIsDnd}
                    sKeyItem={sKeyItem}
                    sIsDropzone={sIsDropZone}
                    onRename={handleRename}
                    onDragOver={setDragOverItem}
                />
            </div>
            <div
                className="rootdropzone"
                onDragOver={(e) => {
                    setIsDropZone(true);
                    setDragOverItem('');
                    e.preventDefault();
                }}
                onDragLeave={(e) => {
                    setIsDropZone(false);
                    e.preventDefault();
                }}
                style={{ flexGrow: '1', width: '100%', backgroundColor: 'transparent' }}
            />
            <Tooltip
                id="shared-file-tooltip"
                className="file-tree-tooltip"
                place="top"
                positionStrategy="absolute"
                delayShow={500}
                style={{
                    borderRadius: 'calc(4px * var(--neo-radius-scale, 1))',
                    fontSize: '12px',
                    maxWidth: '300px',
                    wordBreak: 'break-all',
                    wordWrap: 'break-word',
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'break-word',
                    zIndex: 9999,
                }}
            />
        </div>
    );
};

interface SubTreeProps {
    directory: FileTreeType;
    selectedFile: FileType | undefined;
    setIsDnd: (status: boolean) => void;
    sDndTargetList: any;
    setDndTargetList: (item: any) => void;
    sEnterItem: any;
    setEnterItem: (item: any) => void;
    sIsDropzone: boolean;
    sKeyItem: string;
    onSelect: (file: FileType) => void;
    onFetchDir: (item: FileTreeType, isOpen: boolean) => void;
    onContextMenu: (e: React.MouseEvent<HTMLDivElement>, file: FileType | FileTreeType) => void;
    onRefresh?: (e?: React.MouseEvent<HTMLDivElement>) => void;
    onRename: (file: any, name: string) => void;
    onDragOver: (key: string) => void;
}

const ROW_FALLBACK = { height: 22 };

const SubTree = (props: SubTreeProps) => {
    const [sDir, setDir] = useState([...props.directory.dirs]);
    const [sFile, setFile] = useState([...props.directory.files]);
    useEffect(() => {
        setDir([...props.directory.dirs]);
        setFile([...props.directory.files]);
    }, [props.directory]);
    return (
        <>
            {sDir.length > 0 ? (
                sDir.sort(sortDir).map((dir, idx: number) => (
                    // One row that cannot be drawn stays one row (#1547); the rest of the tree is still there.
                    <ErrorBoundary key={'' + dir.depth + dir.id + idx.toString()} name={`file-row:${dir.path ?? ''}${dir.name ?? ''}`} variant="inline" resetKeys={[dir]} fallbackStyle={ROW_FALLBACK}>
                        <DirDiv
                            directory={dir}
                            selectedFile={props.selectedFile}
                            onSelect={props.onSelect}
                            onSelectDir={props.onFetchDir}
                            onContextMenu={props.onContextMenu}
                            onRefresh={props.onRefresh}
                            pEnterItem={props.sEnterItem}
                            onSetEnterItem={props.setEnterItem}
                            pDndTargetList={props.sDndTargetList}
                            onSetDndTargetList={props.setDndTargetList}
                            onSetIsDnd={props.setIsDnd}
                            pKeyItem={props.sKeyItem}
                            onRename={props.onRename}
                            onDragOver={props.onDragOver}
                            pIsDropzone={props.sIsDropzone}
                        />
                    </ErrorBoundary>
                ))
            ) : (
                <></>
            )}
            {sFile.length > 0 ? (
                sFile.sort(sortFile).map((file, idx: number) => (
                    <ErrorBoundary key={'' + file.depth + file.id + idx.toString()} name={`file-row:${file.path ?? ''}${file.name ?? ''}`} variant="inline" resetKeys={[file]} fallbackStyle={ROW_FALLBACK}>
                        <FileDiv
                            file={file}
                            selectedFile={props.selectedFile}
                            onClick={() => props.onSelect(file)}
                            onContextMenu={props.onContextMenu}
                            pEnterItem={props.sEnterItem}
                            onSetEnterItem={props.setEnterItem}
                            pDndTargetList={props.sDndTargetList}
                            onSetDndTargetList={props.setDndTargetList}
                            onSetIsDnd={props.setIsDnd}
                            pKeyItem={props.sKeyItem}
                            onRename={props.onRename}
                            onDragOver={props.onDragOver}
                            pIsDropzone={props.sIsDropzone}
                        />
                    </ErrorBoundary>
                ))
            ) : (
                <></>
            )}
        </>
    );
};

export const handleGit = async (aFile: FileTreeType, aRefreshCallback: any, e?: React.MouseEvent, aAskClone?: (aName: string) => Promise<boolean>) => {
    if (e) e.stopPropagation();

    switch (aFile.virtual) {
        case true:
            {
                // r15: the same rule as every clone entry point — a same-name folder in the PARENT listing
                // (case-insensitive, the virtual item itself excluded) is asked about; a same-name file is an error.
                const sDecision = await resolveCloneTarget(aFile.path, aFile.name, aAskClone ?? (() => Promise.resolve(false)));
                if (sDecision.status === 'failed' || sDecision.status === 'file') {
                    showTranslatedToast(Toast.error, t => localizeFileDecision(sDecision, t), { testId: 'file-explorer-error-toast', id: 'file-explorer-clone' });
                    return;
                }
                if (sDecision.status === 'cancel') return;
                // r20 M1: cloned under the item's own name, even after a case-insensitive match was confirmed
                const sName = aFile.name;
                const sPayload: { url: string; command: string } = { url: aFile.gitUrl as string, command: 'clone' };
                const sPath = (aFile.path + sName)
                    .split('/')
                    .filter((aDir: string) => aDir)
                    .join('/');
                const sResult: any = await postFileList(sPayload, sPath, '');
                const sFailure = getFileMutationFailure(sResult);
                if (!sFailure) {
                    aRefreshCallback();
                } else {
                    showTranslatedToast(Toast.error, t => fileMutationMessage(sFailure, t, t('file-create.clone-failed.error')), {
                        testId: 'file-explorer-error-toast', id: 'file-explorer-clone',
                    });
                }
            }
            break;
        case false:
            break;
    }
};

export const GitIcon = ({ aFile, aRefreshCallback }: { aFile: FileTreeType; aRefreshCallback: any }) => {
    const { ask: askClone, prompt: sClonePrompt } = useClonePrompt();
    const GitDiv = styled.div`
        display: flex;
        width: 18px;
        height: 18px;
        justify-content: center;
        align-items: center;

        :hover {
            cursor: pointer;
            background-color: var(--neo-toolbar-hover-bg, rgba(255, 255, 255, 0.13));
            border-radius: calc(4px * var(--neo-radius-scale, 1));
        }
    `;

    const GitStatusIcon = () => {
        if (aFile.virtual)
            return (
                <GitDiv>
                    <BiDownload />
                </GitDiv>
            );
        else return <></>;
    };

    return (
        <>
            <div data-testid="git-clone" style={{ display: 'flex', alignItems: 'center', marginRight: '16px', width: '22px', height: '22px' }} onClick={(e) => handleGit(aFile, aRefreshCallback, e, askClone)}>
                {GitStatusIcon()}
            </div>
            {/* the dialog is portaled, but React events still bubble through this tree row: keep its clicks here */}
            {sClonePrompt ? (
                <span onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                    {sClonePrompt}
                </span>
            ) : null}
        </>
    );
};

// a name the editor can't open is dimmed, except on a selected row: there it takes the selected text colour
const FileNameWithTooltip = ({ file, onSelection }: { file: FileType | FileTreeType; onSelection: boolean }) => {
    return (
        <span
            data-tooltip-id="shared-file-tooltip"
            data-tooltip-content={file.name}
            style={{
                marginLeft: 1,
                fontSize: '13px',
                whiteSpace: 'nowrap',
                textOverflow: 'ellipsis',
                overflow: 'hidden',
                color: file.type === 1 || (file.type === 0 && EXTENSION_SET.has(extractionExtension(file.name)))
                    ? ''
                    : onSelection
                      ? 'var(--neo-selected-text, rgb(243, 243, 243))'
                      : 'var(--neo-side-text-muted, var(--neo-text-muted, #818181))',
            }}
        >
            {file.name}
        </span>
    );
};

const FileDiv = ({
    file,
    icon,
    onSetIsDnd,
    pDndTargetList,
    onSetDndTargetList,
    pEnterItem,
    onSetEnterItem,
    onClick,
    onContextMenu,
    onRefresh,
    pKeyItem,
    onRename,
    onDragOver,
    pIsDropzone,
}: {
    file: FileType | FileTreeType;
    icon?: string;
    onSetIsDnd: (status: boolean) => void;
    selectedFile: FileType | undefined;
    pDndTargetList: any;
    onSetDndTargetList: (item: any) => void;
    pEnterItem: any;
    onSetEnterItem: (item: any) => void;
    pKeyItem: string;
    pIsDropzone: boolean;
    onClick: () => void;
    onContextMenu: (e: React.MouseEvent<HTMLDivElement>, file: FileType | FileTreeType) => void;
    onRefresh?: (e?: React.MouseEvent<HTMLDivElement>) => void;
    onRename: (file: any, name: string) => void;
    onDragOver: (key: string) => void;
}) => {
    const rowPath = file.path + file.id;
    const isSelected = useTabSelector(({ tabById, activeTabId }) => filePathOf(tabById[activeTabId]!) === rowPath);
    const setRecentDirectory = useSetRecoilState(gRecentDirectory);
    const [sRenameItem, setRenameItem] = useRecoilState(gRenameFile);
    const depth = file.depth;
    const [sIsRename, setIsRename] = useState<boolean>(false);
    const [sName, setName] = useState<string>(getFileNameOnly(file.name));

    const HandleDragStart = (e: any, aData: any) => {
        // const nImg = new Image();
        // nImg.src = 'https://upload.wikimedia.org/wikipedia/commons/thumb/5/52/Free_logo.svg/1200px-Free_logo.svg.png';
        // e.dataTransfer.setDragImage(nImg, -10, -10);
        e.stopPropagation();
        if (pDndTargetList && pDndTargetList.length > 0) {
            if (pDndTargetList.every((v: any) => !(v.path === aData.path && v.name === aData.name))) onSetDndTargetList([...pDndTargetList, aData]);
        } else {
            onSetDndTargetList([aData]);
        }
    };
    const HandleDragEnter = (e: any, aData: any) => {
        onSetEnterItem(aData);
        e.stopPropagation();
    };
    const HandleDragEnd = (e: any) => {
        onDragOver('');
        e.stopPropagation();
        onSetIsDnd(true);
    };
    const HandleMultiDrag = (aFile: any) => {
        if (pDndTargetList && pDndTargetList.length > 0) {
            const tmp = JSON.parse(JSON.stringify(pDndTargetList));
            const sWithoutChildList = tmp.filter((aTarget: any) => !aTarget.path.includes(aFile.path + aFile.name + '/'));
            if (sWithoutChildList.some((c: any) => c.type === 1 && aFile.path.includes(c.path + c.name + '/'))) {
                return;
            }
            if (sWithoutChildList.some((v: any) => v.depth === aFile.depth && v.name === aFile.name && v.path === aFile.path)) {
                sWithoutChildList.splice(
                    sWithoutChildList.findIndex((aItem: any) => aItem.name === aFile.name && aItem.path === aFile.path),
                    1
                );
                onSetDndTargetList(sWithoutChildList);
            } else {
                onSetDndTargetList([...sWithoutChildList, aFile]);
            }
        } else {
            onSetDndTargetList([aFile]);
        }
    };
    const handleOnContextMenu = (e: React.MouseEvent<HTMLDivElement>, afile: FileType | FileTreeType) => {
        onContextMenu(e, afile);
    };
    const checkDndItem = (aFile: any): boolean => {
        if (pDndTargetList && pDndTargetList.length > 0) {
            if (pDndTargetList.findIndex((aTarget: any) => aTarget.type === 0 && aTarget.name === aFile.name && aTarget.path === aFile.path) !== -1) {
                return true;
            } else if (
                pDndTargetList.findIndex(
                    (aTarget: any) => aTarget.type === 1 && ((aTarget.name === aFile.name && aTarget.path === aFile.path) || aFile.path.includes(aTarget.path + aTarget.name + '/'))
                ) !== -1
            ) {
                return true;
            } else return false;
        } else return false;
    };
    const checkDndSection = (aFile: any): boolean => isInDropSection(pEnterItem, aFile);
    const handleClick = (e: any) => {
        if (isMultiSelectClick(e)) return;
        e.stopPropagation();
        onSetDndTargetList(null);
        onSetEnterItem(null);
        if ((file as FileTreeType).virtual) return;
        if (file.type === 0) setRecentDirectory(file.path);
        if (file.type === 1) setRecentDirectory(file.path + file.name + '/');
        onClick();
    };
    const handleKeyDown = (e: any) => {
        if (e.code === 'Enter') {
            e.stopPropagation();
            if (sName && sName.length > 0) {
                if (validateName(sName, { kind: 'folder' }).ok) onRename(file, sName);
                resetRenameValue();
            }
        }
    };
    const resetRenameValue = () => {
        setIsRename(false);
        setRenameItem(undefined);
        setName(getFileNameOnly(file.name));
    };
    const handleBlur = () => {
        if (sName && sName.length > 0) {
            if (validateName(sName, { kind: 'folder' }).ok) onRename(file, sName);
            resetRenameValue();
        } else resetRenameValue();
    };
    const handleDragOver = (e: any) => {
        e.preventDefault();
        if (file.type === 1 && !(file as any).isOpen) onDragOver(file.path + file.name + '-' + file.depth);
        else onDragOver('');
    };

    useEffect(() => {
        if (!!sRenameItem && (sRenameItem as any)?.name === file.name && (sRenameItem as any)?.path === file.path && (sRenameItem as any)?.depth === file.depth) {
            setIsRename(true);
        } else if (sIsRename) setIsRename(false);
    }, [sRenameItem]);

    return (
        <div
            className="dragAndDrop"
            id={file.path + file.name + '-' + file.depth}
            onDragStart={(event) => HandleDragStart(event, file)}
            onDragEnter={(event) => HandleDragEnter(event, file)}
            onDragEnd={HandleDragEnd}
            onClick={() => HandleMultiDrag(file)}
            onKeyDown={sIsRename ? (e) => e.stopPropagation() : () => {}}
            onDragOver={handleDragOver}
            draggable
        >
            <Div
                data-testid={`file-tree-item-${encodeURIComponent(`${file.path}${file.name}`)}`}
                data-selected={checkDndItem(file) ? 'true' : 'false'}
                depth={depth}
                isDndItem={checkDndItem(file)}
                isDndSection={checkDndSection(file)}
                isSelected={isSelected}
                isGit={(file as FileTreeType)?.gitClone || false}
                isDropzone={pIsDropzone}
                onClick={handleClick}
                onContextMenu={(e) => handleOnContextMenu(e, file)}
                isBorder={file.path + file.name + '-' + file.depth === pKeyItem}
            >
                <div
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        overflow: 'hidden',
                        whiteSpace: 'nowrap',
                        textOverflow: 'ellipsis',
                        wordBreak: 'break-all',
                    }}
                >
                    <FileIcon name={icon} extension={extractionExtension(file.name) || ''} />
                    {sIsRename ? (
                        <div onKeyDown={handleKeyDown} onClick={(e) => e.stopPropagation()}>
                            <Input
                                autoFocus
                                type="text"
                                size="sm"
                                data-testid="rename-input"
                                value={sName}
                                onChange={(e) => (isTypingName(e.target.value) ? setName(e.target.value) : null)}
                                onFocus={(e) => e.target.setSelectionRange(0, sName.length)}
                                onBlur={handleBlur}
                            />
                        </div>
                    ) : (
                        <FileNameWithTooltip file={file} onSelection={isSelected || checkDndItem(file) || checkDndSection(file) || pIsDropzone} />
                    )}
                </div>
                {(file as FileTreeType).gitClone && (file as FileTreeType).virtual ? <GitIcon aFile={file as FileTreeType} aRefreshCallback={onRefresh} /> : null}
            </Div>
        </div>
    );
};

const DND_BG = 'var(--neo-selected-bg, rgb(0, 83, 160))';
// the selected row is a selection, the row under the pointer a hover
const ROW_ACTIVE_BG = 'var(--neo-side-selected-bg, var(--neo-selected-bg, rgb(0, 83, 160)))';
const ROW_HOVER_BG = 'var(--neo-side-hover-bg, var(--neo-list-hover-bg, rgba(255, 255, 255, 0.13)))';

const Div = styled.div<{
    depth: number;
    isSelected: boolean;
    isGit: boolean;
    isDndItem: boolean;
    isDndSection: boolean;
    isBorder: boolean;
    isDropzone: boolean;
}>`
    display: flex;
    justify-content: space-between;
    padding-left: ${(props) => props.depth * 16}px;
    // Drag-and-drop marks (the drop zone, the rows being dragged, the folder under the pointer) take
    // selected-bg so a theme shows them in its selection colour; a selected row takes the side panel's selected colour (side-selected-bg), a hovered one its hover (side-hover-bg).
    background-color: ${(props) => (props.isDropzone || props.isDndItem || props.isDndSection ? DND_BG : props.isSelected ? ROW_ACTIVE_BG : 'transparent')};
    word-break: break-all;
    :hover {
        cursor: pointer;
        background-color: ${(props) => (props.isDropzone || props.isDndItem || props.isDndSection ? DND_BG : props.isSelected ? ROW_ACTIVE_BG : ROW_HOVER_BG)};
    }
    border: ${(props) => (props.isBorder ? 'solid 1px var(--neo-border-color-focus, rgb(0, 108, 210))' : 'solid 1px transparent')};
`;

const DirDiv = ({
    directory,
    selectedFile,
    onSetIsDnd,
    pDndTargetList,
    onSetDndTargetList,
    pEnterItem,
    onSetEnterItem,
    onSelect,
    onSelectDir,
    onContextMenu,
    onRefresh,
    pKeyItem,
    onRename,
    onDragOver,
    pIsDropzone,
}: {
    directory: FileTreeType;
    selectedFile: FileType | undefined;
    onSetIsDnd: (status: boolean) => void;
    pDndTargetList: any;
    onSetDndTargetList: (item: any) => void;
    pEnterItem: any;
    onSetEnterItem: (item: any) => void;
    pKeyItem: string;
    pIsDropzone: boolean;
    onSelect: (file: FileType) => void;
    onSelectDir: (item: FileTreeType, isOpen: boolean) => void;
    onContextMenu: (e: React.MouseEvent<HTMLDivElement>, file: FileType | FileTreeType) => void;
    onRefresh?: (e?: React.MouseEvent<HTMLDivElement>) => void;
    onRename: (file: any, name: string) => void;
    onDragOver: (key: string) => void;
}) => {
    const sDirectoryIcon = (): string => {
        const isPublic = directory.name.toLowerCase() === 'public';
        if (directory.isOpen)
            return directory.gitClone
                ? 'gitOpenDirectory'
                : (directory as any)?.readOnly
                  ? 'readOnlyOpenDirectory'
                  : isPublic
                    ? 'publicOpenDirectory'
                    : 'openDirectory';
        else
            return directory.gitClone
                ? 'gitClosedDirectory'
                : (directory as any)?.readOnly
                  ? 'readOnlyClosedDirectory'
                  : isPublic
                    ? 'publicClosedDirectory'
                    : 'closedDirectory';
    };
    return (
        <>
            {
                <FileDiv
                    file={directory}
                    icon={sDirectoryIcon()}
                    selectedFile={selectedFile}
                    onClick={() => {
                        onSelectDir(directory, !directory.isOpen);
                    }}
                    onContextMenu={onContextMenu}
                    onRefresh={onRefresh}
                    pEnterItem={pEnterItem}
                    onSetEnterItem={onSetEnterItem}
                    pDndTargetList={pDndTargetList}
                    onSetDndTargetList={onSetDndTargetList}
                    onSetIsDnd={onSetIsDnd}
                    pKeyItem={pKeyItem}
                    onRename={onRename}
                    onDragOver={onDragOver}
                    pIsDropzone={pIsDropzone}
                />
            }
            {directory.isOpen ? (
                <SubTree
                    directory={directory}
                    selectedFile={selectedFile}
                    onSelect={onSelect}
                    onFetchDir={onSelectDir}
                    onContextMenu={onContextMenu}
                    sDndTargetList={pDndTargetList}
                    setDndTargetList={onSetDndTargetList}
                    sEnterItem={pEnterItem}
                    setEnterItem={onSetEnterItem}
                    setIsDnd={onSetIsDnd}
                    sKeyItem={pKeyItem}
                    onRename={onRename}
                    onDragOver={onDragOver}
                    sIsDropzone={pIsDropzone}
                />
            ) : null}
        </>
    );
};

const FileIcon = ({ extension, name }: { name?: string; extension?: string }) => {
    const icon = icons(name || (extension as string));
    return <Span>{icon}</Span>;
};

const Span = styled.span`
    display: flex;
    width: 16px;
    height: 22px;
    margin-right: 6px;
    justify-content: center;
    align-items: center;
    svg {
        width: 16px;
        height: 16px;
    }
`;
