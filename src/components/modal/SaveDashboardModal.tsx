import { showTranslatedToast } from '@/i18n/LiveText';
import { localizeFileDecision } from '@/utils/localizeFileDecision';
import { useTranslation } from 'react-i18next';
import { getTabSessionRevision, useSelectedTabId, useTabDialog } from '@/features/tabs/runtime';
import { useFileMoveTabs } from '@/hooks/useFileMoveTabs';
import { useState, useEffect, useRef } from 'react';
import { getFileList, postFileList } from '@/api/repository/api';
import { gFileTree } from '@/recoil/fileTree';
import './SaveDashboardModal.scss';
import { gRollupTableList } from '@/recoil/recoil';
import { useRecoilState, useRecoilValue } from 'recoil';
import { elapsedTime, elapsedSize, extractionExtension } from '@/utils';
import { FileType, FileTreeType, fileTreeParser } from '@/utils/fileTreeParser';
import { getFiles as getFilesTree, deleteFile as deleteContextFile } from '@/api/repository/fileTree';
import { Menu } from '@/components/contextMenu/Menu';
import useOutsideClick from '@/hooks/useOutsideClick';
import { Toast } from '@/design-system/components';
import { Home, TreeFolder, Delete, Download, Play, Search, Save, ArrowLeft, ArrowRight, TbFolderPlus, Close } from '@/assets/icons/Icon';
import icons from '@/utils/icons';
import { calcInterval, CheckObjectKey, decodeFormatterFunction, setUnitTime } from '@/utils/dashboardUtil';
import { isNumericBaseTimeBlock } from '@/utils/timeFieldColumns';
import { DashboardQueryParser, SqlResDataType } from '@/utils/DashboardQueryParser';
import { DashboardChartOptionParser } from '@/utils/DashboardChartOptionParser';
import { DashboardChartCodeParser } from '@/utils/DashboardChartCodeParser';
import { chartTypeConverter } from '@/utils/eChartHelper';
import { validateName } from '@/utils/fileName';
import { isSuccessfulFileWrite } from '@/utils/fileRequestResult';
import { getTypedFileList, resolveOverwrite, type OverwriteDecision } from '@/utils/fileExistence';
import { useExternalOverwrite } from '@/features/tabs/runtime/useExternalOverwrite';
import { useOverwritePrompt } from '@/components/modal/useOverwritePrompt';
import { timeMinMaxConverter } from '@/utils/bgnEndTimeRange';
import { convertDashboardMinMaxRows } from '@/utils/dashboardBlockColumns';
import { pickBlockNameFilterValue, shouldFetchBlockTimeMinMax } from '@/utils/dashboardTimeMinMax';
import { fetchBlockTimeMinMax } from '@/api/repository/machiot';
import { Alert, Button, Modal, Input, FileListHeader, Dropdown } from '@/design-system/components';
import { useLatest } from '@/components/dashboard/useLatest';
import { replaceVariablesInTql } from '@/utils/TqlVariableReplacer';
import { tqlString } from '@/utils/queryText';

export interface SaveDashboardModalProps {
    setIsOpen: any;
    pPanelInfo: any;
    /** The active group, custom panel, or board range, in that order. */
    pDashboardTime: any;
    ownerTabId?: string;
}

export const SaveDashboardModal = (props: SaveDashboardModalProps) => {
    const { t } = useTranslation();
    const { setIsOpen, pPanelInfo, pDashboardTime } = props;
    const [sSelectedDir, setSelectedDir] = useState<string[]>([]);
    const [sDeletePath, setDeletePath] = useState<string[]>([]);
    const [sSelectedFile, setSelectedFile] = useState<any>();
    const [sFileList, setFileList] = useState<any[]>([]);
    const [sFilterFileList, setFilterFileList] = useState<any[]>([]);
    const [sSaveFileName, setSaveFileName] = useState<string>('');
    const [sMenuX, setMenuX] = useState<number>(0);
    const [sMenuY, setMenuY] = useState<number>(0);
    const [sIsContextMenu, setIsContextMenu] = useState<boolean>(false);
    const [sSearchText, setSearchText] = useState<string>('');
    const [sIsSearchMode, setIsSearchMode] = useState<boolean>(false);
    const MenuRef = useRef<HTMLDivElement>(null);
    const [sFileType, setFileType] = useState<string>('');
    const [sFileTree, setFileTree] = useRecoilState(gFileTree);
    const sRollupTableList = useRecoilValue(gRollupTableList);
    const [sOutput, setOutput] = useState<'CHART' | 'DATA(JSON)' | 'DATA(CSV)'>('CHART');
    const [sBlockList, setBlockList] = useState<any>([]);
    const [sSelectedBlock, setSelectedBlock] = useState<any>({ idx: 0, name: '', value: '' });
    const captureOverwrite = useExternalOverwrite();
    const selected = useSelectedTabId();
    const dialog = useTabDialog(props.ownerTabId ?? selected);
    const canRetry = () => dialog.current()?.type === 'dsh';
    const fileMutations = useFileMoveTabs();
    const { ask: askOverwrite, prompt: sOverwritePrompt } = useOverwritePrompt();
    const [sSaveError, setSaveError] = useState<Extract<OverwriteDecision, { reason: string }> | undefined>(undefined);

    const defaultMinMax = () => {
        const now = Date.now();
        return { min: Math.floor(now - 60 * 60 * 1000), max: Math.floor(now) };
    };

    const fetchTableTimeMinMax = async (): Promise<{ min: number; max: number }> => {
        const sTargetTag = pPanelInfo?.blockList?.[0] ?? { tag: '' };
        const customName = pickBlockNameFilterValue(sTargetTag);
        if (shouldFetchBlockTimeMinMax(sTargetTag, customName)) {
            if (sTargetTag.customTable) return defaultMinMax();
            const rows = await fetchBlockTimeMinMax(sTargetTag, customName);
            const res = convertDashboardMinMaxRows(rows, sTargetTag);
            if (!res) return defaultMinMax();
            if (!Number.isFinite(res.min) || !Number.isFinite(res.max)) return defaultMinMax();
            return res;
        }
        return defaultMinMax();
    };

    const resolveTimeRange = async () => {
        const startRaw = pDashboardTime.start;
        const endRaw = pDashboardTime.end;
        if (!isNaN(Number(startRaw)) && !isNaN(Number(endRaw))) return { min: Number(startRaw), max: Number(endRaw) };
        const svr = await fetchTableTimeMinMax();
        const mm = timeMinMaxConverter(startRaw, endRaw, svr) ?? { min: setUnitTime(startRaw), max: setUnitTime(endRaw) };
        return mm;
    };

    const GetQuery = async () => {
        const { min, max } = await resolveTimeRange();
        const sIntervalInfo = pPanelInfo.isAxisInterval ? pPanelInfo.axisInterval : calcInterval(min, max, pPanelInfo.w * 50, isNumericBaseTimeBlock(pPanelInfo.blockList?.[0]));
        const time = { start: min, end: max, interval: sIntervalInfo, exactMilliseconds: pDashboardTime.exactMilliseconds };
        const [queries, aliases, injection] = DashboardQueryParser(
            chartTypeConverter(pPanelInfo.type),
            SqlResDataType(pPanelInfo.type),
            pPanelInfo.blockList,
            pPanelInfo.transformBlockList,
            sRollupTableList,
            pPanelInfo.xAxisOptions,
            time,
            undefined,
            true
        );

        return { queries, aliases, injection, time };
    };
    const GetSaveChartText = async () => {
        const { queries: sParsedQuery, aliases: sAliasList, injection: sInjectionSrc, time } = await GetQuery();
        const sParsedChartOption = DashboardChartOptionParser(pPanelInfo, sAliasList, { startTime: time.start, endTime: time.end });
        const sParsedChartCode = DashboardChartCodeParser(pPanelInfo.chartOptions, chartTypeConverter(pPanelInfo.type), sParsedQuery, pPanelInfo.version, true, undefined, pPanelInfo.yAxisOptions);
        const sUsePlg: boolean = !!pPanelInfo.plg;
        let sResult: string = `${sInjectionSrc}\n` + `CHART(\n`;
        if (sUsePlg) sResult += `\tplugins('${pPanelInfo.plg}'),\n`;
        sResult +=
            `\ttheme("${pPanelInfo.theme}"),\n` +
            `\tsize("${pPanelInfo.w * 50}px","${pPanelInfo.h * 40}px"),\n` +
            `\tchartOption(${decodeFormatterFunction(JSON.stringify(sParsedChartOption, null, '\t'))}),\n` +
            `\tchartJSCode(${sParsedChartCode})\n` +
            `)`;
        return time.exactMilliseconds ? replaceVariablesInTql(sResult, [], time) : sResult;
    };
    const GetSaveDataText = async () => {
        const { queries: sParsedQuery, time } = await GetQuery();
        const sOutputStr: string = sOutput === 'CHART' ? `${sOutput}()` : sOutput === 'DATA(JSON)' ? 'JSON()' : 'CSV()';
        const sTargetItem = sParsedQuery[sSelectedBlock.idx];
        let sResult = '';
        if (CheckObjectKey(sTargetItem, 'trx')) {
            sResult = sTargetItem.sql + '\n' + sOutputStr;
        } else sResult = `SQL(${tqlString(sTargetItem.sql)})\n` + sOutputStr;
        return time.exactMilliseconds ? replaceVariablesInTql(sResult, [], time) : sResult;
    };
    const SetBlockAliasList = async () => {
        const { aliases } = await GetQuery();
        setBlockList(aliases);
    };
    const handleClose = () => {
        dialog.dismiss();
        setIsOpen(false);
    };

    const getFiles = async (aType: string, aPathArr?: any) => {
        // r19: type filter applied client-side, case-insensitive (the server ?filter= drops `X.TQL`)
        const sData = await getTypedFileList(aType, aPathArr ? aPathArr.join('/') : sSelectedDir.join('/'));
        setFileList(sData.data?.children ?? []);
        setFilterFileList(sData.data.children ?? []);
    };

    const changeSaveFileName = (aEvent: React.ChangeEvent<HTMLInputElement>) => {
        setSaveFileName(aEvent.target.value);
    };

    const changeSearchText = (aEvent: React.ChangeEvent<HTMLInputElement>) => {
        const sText = aEvent.target.value;
        setSearchText(sText);
        const sCopyList = JSON.parse(JSON.stringify(sFileList));
        const sFilterList = sCopyList.filter((aItem: any) => aItem.name.toLowerCase().includes(sText.toLowerCase()));
        setFilterFileList(sFilterList);
    };

    const handleSelectFile = (aEvent: React.MouseEvent<HTMLDivElement>, aItem: any) => {
        setSelectedFile(aItem);
        switch (aEvent.detail) {
            case 1:
                aItem.type !== 'dir' ? setSaveFileName(aItem.name) : null;
                break;
            case 2:
                handleForwardPath(aItem.name, true);
                if (aItem.type !== 'dir') setFilterFileList(sFileList);
                break;
            default:
                break;
        }
    };

    const handleBackPath = () => {
        setSelectedFile(null);
        setSearchText('');
        setIsSearchMode(false);
        const currentPath = JSON.parse(JSON.stringify(sSelectedDir));
        const deletePath = JSON.parse(JSON.stringify(sDeletePath));
        if (currentPath.length > 0) {
            deletePath.push(currentPath.pop());
            setSelectedDir(currentPath);
            setDeletePath(deletePath);
            getFiles(sFileType, currentPath);
        }
    };

    const handleForwardPath = async (aName: string, aIsDoubleClick?: boolean) => {
        setSelectedFile(null);
        setSearchText('');
        setIsSearchMode(false);
        const currentPath = JSON.parse(JSON.stringify(sSelectedDir));
        let deletePath = JSON.parse(JSON.stringify(sDeletePath));
        if (aIsDoubleClick && deletePath[deletePath.length - 1] !== aName) {
            deletePath = [];
            setDeletePath([]);
        }
        // extension compared via extractionExtension (lower-case): `X.TQL` is a file, not a folder to enter
        const sIsTypeFile = !!sFileType && extractionExtension(aName) === sFileType.toLowerCase();
        if (aName && !sIsTypeFile) {
            currentPath.push(aName);
            setSelectedDir([...currentPath]);
            if (deletePath.length > 0) {
                deletePath.pop();
                setDeletePath(deletePath);
                const sData = await getTypedFileList(sFileType, currentPath.join('/'));
                setFileList(sData.data?.children ?? []);
                setFilterFileList(sData.data.children ?? []);
            } else {
                getFiles(sFileType, currentPath);
            }
        }
    };

    const saveFile = async () => {
        if (!canRetry()) return;
        let sPayload: any = undefined;
        if (sOutput === 'CHART') sPayload = await GetSaveChartText();
        else sPayload = await GetSaveDataText();
        // shared check: unfiltered re-query right before saving (the listed folder may have changed since), case-insensitive name, ConfirmModal
        const sDir = sSelectedDir.length > 0 ? '/' + sSelectedDir.join('/') + '/' : '/';
        setSaveError(undefined);
        if (!canRetry()) return;
        const sDecision = await resolveOverwrite(sDir, sSaveFileName, name => canRetry() ? askOverwrite(name) : Promise.resolve(false));
        if (!canRetry()) return;
        if (sDecision.status === 'folder' || sDecision.status === 'failed') {
            // in-modal error (r13), like FileModal
            setSaveError(sDecision);
            return;
        }
        if (sDecision.status === 'cancel') return;
        // r20 M1: written under the typed name; the server's file system decides about a case-only difference
        const sFileName = sSaveFileName;

        const publish = captureOverwrite(sDir, sFileName, sDecision.status === 'confirmed');
        const sResult = await postFileList(sPayload, sSelectedDir.join('/'), sFileName, { canRetry });
        if (isSuccessfulFileWrite(sResult)) {
            // A sent export still belongs to the target file after its dialog closes.
            publish(sPayload);
            if (canRetry()) handleClose();
            if (dialog.sessionRevision === getTabSessionRevision()) updateFileTree('/');
        }
    };

    const updateFileTree = async (aPath: any) => {
        if (aPath === '/') {
            const sResponseData = await getFileList('', '/', '');
            if (dialog.sessionRevision !== getTabSessionRevision()) return;
            const sParedData = fileTreeParser(sResponseData.data, '/', 0, '0');
            setFileTree(sParedData as any);
        } else {
            const sPath = sSelectedDir.filter((_, aIdx: number) => aIdx + 1 !== sSelectedDir.length).join('/');
            const sResponseData = await getFileList('', sPath ? '/' + sPath + '/' : '/', sSelectedDir.at(-1) as string);
            const sParedData = fileTreeParser(sResponseData.data, '/' + sSelectedDir.join('/') + '/', sSelectedDir.length, sSelectedDir.at(-1) as string);
            sParedData.parentId = sPath.split('/').at(-1);
            sParedData.path = '/' + sPath + '/';
            const sTmpDir = findDir(sFileTree as FileTreeType, sParedData);
            const sResult = JSON.parse(JSON.stringify(sFileTree));
            sResult.dirs = sTmpDir;
            setFileTree(sResult);
        }
    };

    const findDir = (aOriginDir: FileTreeType, aParedData: FileTreeType): FileTreeType[] => {
        return aOriginDir.dirs.map((aDir: FileTreeType) => {
            if (aDir.name === aParedData.name) {
                return { ...aParedData, parentId: aParedData.path.replaceAll('/', '') };
            } else if (aParedData.path.includes(aDir.name)) {
                return { ...aDir, dirs: findDir(aDir, aParedData) };
            } else return aDir;
        });
    };

    const makeFolder = () => {
        const sFilterList = sFileList.filter((aItem) => aItem.isDir && aItem.name.startsWith('new'));
        const sPath = sSelectedDir.length > 0 ? '/' + sSelectedDir.join('/') + '/' : '/';

        if (sFilterList.length === 0) {
            postFileList(undefined, sPath, `new`);
        } else {
            const sSortData = sFilterList
                .map((aItem) => {
                    return aItem.name;
                })
                .sort();

            const sData = sSortData.map((aItem, aIdx) => {
                if (aIdx === 0 && aItem === 'new') return true;
                if (aItem.split('-')[1] === String(aIdx)) {
                    return true;
                } else {
                    return false;
                }
            });

            const sIdx = sData.findIndex((aItem) => !aItem);
            if (sIdx === 0) {
                postFileList(undefined, sPath, `new`);
            } else if (sIdx !== -1) {
                postFileList(undefined, sPath, `new-${sIdx}`);
            } else {
                postFileList(undefined, sPath, `new-${sSortData.length}`);
            }
        }
        getFiles(sFileType);
        updateFileTree('/');
    };

    const onContextMenu = (e: React.MouseEvent, file: FileType | FileTreeType) => {
        e.preventDefault();
        setMenuX(e.pageX);
        setMenuY(e.pageY);
        setIsContextMenu(true);
        setSelectedFile(file);
    };

    const closeContextMenu = () => {
        setIsContextMenu(false);
    };

    const deleteFile = async () => {
        const sConfirm = confirm(t('dashboard-save-ui.delete-confirm.body', { name: sSelectedFile?.name }));
        if (sConfirm && sSelectedFile !== undefined && canRetry()) {
            const sResult: any = await deleteContextFile(sSelectedDir.join('/'), sSelectedFile.name, { recursive: false, handlers: fileMutations('/' + [...sSelectedDir, sSelectedFile.name].join('/')) });
            if (sResult.reason === 'success') {
                getFiles(sFileType);
                const sPath = sSelectedDir.length > 0 ? '/' + sSelectedDir.join('/') + '/' : '/';
                updateFileTree(sPath);
            } else {
                showTranslatedToast(Toast.error, t => t('dashboard-save-ui.delete-failed.error'));
            }
        }
        closeContextMenu();
    };

    const downloadFile = async () => {
        if (sSelectedFile !== undefined) {
            const sData: any = await getFilesTree(`${sSelectedDir.join('/')}${sSelectedFile.name}`);
            const sBlob = new Blob([sData], { type: `text/plain` });
            const sLink = document.createElement('a');
            sLink.href = URL.createObjectURL(sBlob);
            sLink.setAttribute('download', sSelectedFile.name);
            sLink.click();
            URL.revokeObjectURL(sLink.href);
            closeContextMenu();
        }
    };
    const HandleOutput = (aValue: 'CHART' | 'DATA(JSON)' | 'DATA(CSV)') => {
        if (aValue === 'CHART') setSelectedBlock({ idx: 0, name: '', value: '' });
        else setSelectedBlock(sBlockList[0] ? { idx: 0, name: sBlockList[0].name, value: '0' } : '');
        setOutput(aValue);
    };

    const initialize = useLatest(() => {
        SetBlockAliasList();
        setSaveFileName(`${pPanelInfo.title !== '' ? pPanelInfo.title : 'New chart'}.tql`);
        setFileType('tql');
        getFiles('tql');
    });
    useEffect(() => initialize.current(), [initialize]);

    const sIsValidSaveName = validateName(sSaveFileName, { kind: 'file', type: sFileType }).ok;

    useOutsideClick(MenuRef, () => setIsContextMenu(false));

    return (
        <>
            <Modal.Root isOpen={true} onClose={handleClose} size="md" style={{ height: '55vh' }} data-testid="dashboard-save-tql-modal">
                <Modal.Header>
                    <Modal.Title>
                        <Save />
                        <span>{t('save-dialog.save.label')}</span>
                    </Modal.Title>
                    <Modal.Close />
                </Modal.Header>

                {/* Navigation Bar */}
                <div className="save-dashboard-modal__nav">
                    <Button
                        size="sm"
                        variant="ghost"
                        active={sSelectedDir.length > 0}
                        isToolTip
                        toolTipContent={t('dashboard-save-ui.back.label')}
                        icon={<ArrowLeft size={16} />}
                        onClick={() => handleBackPath()}
                    />
                    <Button
                        size="sm"
                        variant="ghost"
                        active={sDeletePath.length > 0}
                        isToolTip
                        toolTipContent={t('dashboard-save-ui.forward.label')}
                        icon={<ArrowRight size={16} />}
                        onClick={() => handleForwardPath(sDeletePath[sDeletePath.length - 1])}
                    />
                    <div style={{ display: 'flex', flex: 1 }}>
                        {sIsSearchMode ? (
                            <Input
                                leftIcon={<Search size={14} />}
                                value={sSearchText}
                                fullWidth
                                onChange={changeSearchText}
                                rightIcon={
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        isToolTip
                                        toolTipContent={t('dashboard-save-ui.cancel-search.label')}
                                        icon={<Close size={14} />}
                                        onClick={() => setIsSearchMode(!sIsSearchMode)}
                                    />
                                }
                            />
                        ) : (
                            <Input
                                leftIcon={
                                    <>
                                        <Home size={14} />
                                        <Play size={14} />
                                    </>
                                }
                                fullWidth
                                value={sSelectedDir.join(' / ')}
                                readOnly
                                rightIcon={
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        isToolTip
                                        toolTipContent={t('dashboard-save-ui.search.label')}
                                        icon={<Search size={14} />}
                                        onClick={() => setIsSearchMode(!sIsSearchMode)}
                                    />
                                }
                            />
                        )}
                    </div>
                    <Button size="sm" variant="ghost" isToolTip toolTipContent={t('dashboard-save-ui.new-folder.label')} icon={<TbFolderPlus size={16} />} onClick={makeFolder} />
                </div>

                <FileListHeader />

                {/* File List */}
                <Modal.Body style={{ padding: 0 }}>
                    <div className="save-dashboard-modal__file-list">
                        {sFilterFileList &&
                            sFilterFileList.map((aItem, aIdx) => {
                                const isSelected = sSelectedFile?.name === aItem.name;
                                return (
                                    <div
                                        key={aItem.name + aIdx}
                                        className={`save-dashboard-modal__file-row ${isSelected ? 'save-dashboard-modal__file-row--selected' : ''}`}
                                        onContextMenu={(aEvent) => onContextMenu(aEvent, aItem)}
                                        onClick={(aEvent) => handleSelectFile(aEvent, aItem)}
                                    >
                                        <div className="save-dashboard-modal__file-name">
                                            {aItem.type === 'dir' ? (
                                                aItem.gitClone ? (
                                                    <Button forceOpacity disabled size="sm" variant="none" icon={icons('gitClosedDirectory')} />
                                                ) : (
                                                    <Button forceOpacity disabled size="sm" variant="none" icon={<TreeFolder />} />
                                                )
                                            ) : (
                                                <Button forceOpacity disabled size="sm" variant="none" icon={icons(aItem.type.replace('.', ''))} />
                                            )}
                                            <span>{aItem.name}</span>
                                        </div>
                                        <span className="save-dashboard-modal__file-modified">{elapsedTime(aItem.lastModifiedUnixMillis, t)}</span>
                                        <span className="save-dashboard-modal__file-size">{elapsedSize(aItem.size)}</span>
                                    </div>
                                );
                            })}
                    </div>
                </Modal.Body>

                {/* Footer */}
                {sSaveError ? (
                    <div data-testid="save-dashboard-error">
                        <Alert variant="error" message={localizeFileDecision(sSaveError, t)} />
                    </div>
                ) : null}
                <Modal.Footer style={{ flexDirection: 'column', gap: '16px' }}>
                    <div className="save-dashboard-modal__options">
                        <div className="save-dashboard-modal__option-group">
                            <Input label={t('dashboard-save-ui.file-name.label')} labelPosition="top" value={sSaveFileName} onChange={changeSaveFileName} autoFocus data-testid="file-name" />
                        </div>
                        <div className="save-dashboard-modal__option-group">
                            <Dropdown.Root
                                label={t('dashboard-save-ui.output.label')}
                                labelPosition="top"
                                options={[
                                    { label: t('dashboard-save-ui.data-output.label', { format: 'JSON' }), value: 'DATA(JSON)' },
                                    { label: t('dashboard-save-ui.data-output.label', { format: 'CSV' }), value: 'DATA(CSV)' },
                                    { label: t('dashboard-save-ui.chart-output.label'), value: 'CHART' },
                                ]}
                                value={sOutput}
                                fullWidth
                                onChange={(value) => HandleOutput(value as 'CHART' | 'DATA(JSON)' | 'DATA(CSV)')}
                            >
                                <Dropdown.Trigger data-testid="output" />
                                <Dropdown.Menu data-testid="dashboard-save-tql-output-menu">
                                    <Dropdown.List />
                                </Dropdown.Menu>
                            </Dropdown.Root>
                        </div>
                        <div className="save-dashboard-modal__option-group" style={sOutput === 'CHART' ? { opacity: 0.5, pointerEvents: 'none' } : {}}>
                            <Dropdown.Root
                                label={t('dashboard-save-ui.block.label')}
                                // Keyed by position: the saved query is the parsed block at this index, and two series can share a name.
                                options={sBlockList.map((aAlias: any, aIdx: number) => ({ label: aAlias.name, value: String(aIdx) }))}
                                value={sSelectedBlock.value}
                                fullWidth
                                onChange={(value) => setSelectedBlock({ idx: Number(value), name: sBlockList[Number(value)]?.name ?? '', value })}
                            >
                                <Dropdown.Trigger data-testid="block" />
                                <Dropdown.Menu data-testid="dashboard-save-tql-block-menu">
                                    <Dropdown.List />
                                </Dropdown.Menu>
                            </Dropdown.Root>
                        </div>
                    </div>
                    <Button.Group style={{ display: 'flex', width: '100%', justifyContent: 'end' }}>
                        <Modal.Confirm
                            data-testid="ok"
                            disabled={!sIsValidSaveName}
                            onClick={sIsValidSaveName ? saveFile : () => null}
                        >
                            {t('common.ok.label')}
                        </Modal.Confirm>
                        <Modal.Cancel>{t('common.cancel.label')}</Modal.Cancel>
                    </Button.Group>
                </Modal.Footer>
                {sOverwritePrompt}
            </Modal.Root>

            {/* Context Menu */}
            <div ref={MenuRef} className="save-dashboard-modal__context-menu" style={{ top: sMenuY, left: sMenuX }}>
                <Menu isOpen={sIsContextMenu}>
                    <Menu.Item onClick={deleteFile}>
                        <Delete />
                        <span>{t('save-dialog.delete.label')}</span>
                    </Menu.Item>
                    <Menu.Item onClick={downloadFile}>
                        <Download />
                        <span>{t('save-dialog.download.label')}</span>
                    </Menu.Item>
                </Menu>
            </div>
        </>
    );
};
