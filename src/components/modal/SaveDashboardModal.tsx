import { projectSeries } from '@/utils/dashboardTypes/seriesSlot';
import { dataScript, exportSeries, resolvePanelStructure, resolvePanelInterval } from '@/utils/dashboardExport';
import { usePanelRollup } from '@/dashboardRuntime/boardStartup';
import { showTranslatedToast } from '@/i18n/LiveText';
import { localizeFileDecision } from '@/utils/localizeFileDecision';
import { useTranslation } from 'react-i18next';
import { getTabSessionRevision, useSelectedTabId, useTabDialog } from '@/features/tabs/runtime';
import { useFileMoveTabs } from '@/hooks/useFileMoveTabs';
import { useState, useEffect, useRef, useMemo } from 'react';
import { getFileList, postFileList } from '@/api/repository/api';
import { gFileTree } from '@/recoil/fileTree';
import './SaveDashboardModal.scss';
import { gRollupTableList } from '@/recoil/rollupTablesAtom';
import { useRecoilState, useRecoilValue } from 'recoil';
import { elapsedTime, elapsedSize, extractionExtension } from '@/utils';
import { FileType, FileTreeType, fileTreeParser } from '@/utils/fileTreeParser';
import { getFiles as getFilesTree, deleteFile as deleteContextFile } from '@/api/repository/fileTree';
import { Menu } from '@/components/contextMenu/Menu';
import useOutsideClick from '@/hooks/useOutsideClick';
import { Toast } from '@/design-system/components';
import { Home, TreeFolder, Delete, Download, Play, Search, Save, ArrowLeft, ArrowRight, TbFolderPlus, Close } from '@/assets/icons/Icon';
import icons from '@/utils/icons';
import { decodeFormatterFunction, setUnitTime } from '@/utils/dashboardUtil';
import { isNumericBaseTimeBlock } from '@/utils/timeFieldColumns';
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
import { getPanelTimeMinMaxSource } from '@/utils/dashboardTimeMinMax';
import { fetchBlockTimeMinMax } from '@/api/repository/machiot';
import { Alert, Button, Modal, Input, FileListHeader, Dropdown } from '@/design-system/components';
import { useLatest } from '@/components/dashboard/useLatest';

export interface SaveDashboardModalProps {
    setIsOpen: any;
    pPanelInfo: any;
    pBoardPanels?: any[];
    pVariables?: Parameters<typeof exportSeries>[3];
    pVariableKeys?: readonly string[];
    pRangePending?: boolean;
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
    const selected = useSelectedTabId();
    const dialog = useTabDialog(props.ownerTabId ?? selected);
    const board = dialog.current();
    const variables = props.pVariables ?? board?.dashboard?.variables;
    const active = board?.type === 'dsh';
    const structure = useMemo(() => resolvePanelStructure(pPanelInfo, variables), [pPanelInfo, variables]);
    const rollup = usePanelRollup(structure, useRecoilValue(gRollupTableList));
    const sRollupTableList = rollup.snapshot;
    const axis = pDashboardTime?.axis ?? (isNumericBaseTimeBlock(structure.blockList?.[0]) ? 'distance' : 'time');
    const [sOutput, setOutput] = useState<'CHART' | 'DATA(JSON)' | 'DATA(CSV)'>('CHART');
    const { start, end, interval, exactMilliseconds } = pDashboardTime;
    const generation = useMemo(() => ({ pPanelInfo, variables, sRollupTableList, axis, start, end, exactMilliseconds,
        unit: interval?.IntervalType, step: interval?.IntervalValue }),
        [pPanelInfo, variables, sRollupTableList, axis, start, end, exactMilliseconds, interval?.IntervalType, interval?.IntervalValue]);
    const pending = useRef<Promise<ReturnType<typeof exportSeries>>>();
    const [resolved, setResolved] = useState<{ generation: object; query: ReturnType<typeof exportSeries> }>();
    const query = resolved?.generation === generation ? resolved.query : undefined;
    const sBlockList = query?.slots.map(slot => ({ ...slot.alias, visible: slot.visible })) ?? [];
    const [sSelectedBlock, setSelectedBlock] = useState<any>({ idx: 0, name: '', value: '' });
    const captureOverwrite = useExternalOverwrite();
    const canRetry = () => !props.pRangePending && rollup.current() && dialog.current()?.type === 'dsh';
    const fileMutations = useFileMoveTabs();
    const { ask: askOverwrite, prompt: sOverwritePrompt } = useOverwritePrompt();
    const [sSaveError, setSaveError] = useState<Extract<OverwriteDecision, { reason: string }> | undefined>(undefined);

    const defaultMinMax = () => {
        const now = Date.now();
        return { min: Math.floor(now - 60 * 60 * 1000), max: Math.floor(now) };
    };

    const fetchTableTimeMinMax = async (): Promise<{ min: number; max: number }> => {
        const keys = props.pVariableKeys ?? props.pVariables?.map(item => item.key);
        const source = getPanelTimeMinMaxSource(structure, props.pBoardPanels, pPanelInfo?.id, keys);
        if (!source) return defaultMinMax();
        const rows = await fetchBlockTimeMinMax(source.block, source.names);
        return convertDashboardMinMaxRows(rows, source.block) ?? defaultMinMax();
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
        const sIntervalInfo = pDashboardTime.interval ?? resolvePanelInterval(structure, min, max, pPanelInfo.w * 50, axis === 'distance');
        const time = { axis, start: min, end: max, interval: sIntervalInfo, ...(axis === 'time' && { exactMilliseconds: pDashboardTime.exactMilliseconds }) };
        return exportSeries(pPanelInfo, sRollupTableList, time, variables);
    };
    const liquid = pPanelInfo.type === 'Liquid fill';
    const selectOne = liquid && sOutput === 'CHART';
    const GetSaveChartText = (query: ReturnType<typeof exportSeries>) => {
        const { slots, injection: sInjectionSrc, time, panel } = query;
        const visible = slots.filter(slot => slot.visible);
        const chosen = visible[sSelectedBlock.idx] ?? visible[0];
        if (!chosen) return;
        const { queries: sParsedQuery, aliases: sAliasList } = projectSeries(liquid ? [chosen] : visible);
        const sParsedChartOption = DashboardChartOptionParser(panel, sAliasList, { startTime: time.start, endTime: time.end });
        const sParsedChartCode = DashboardChartCodeParser(panel.chartOptions, chartTypeConverter(panel.type), sParsedQuery, panel.version, true, undefined, panel.yAxisOptions);
        const sUsePlg: boolean = !!pPanelInfo.plg;
        let sResult: string = `${sInjectionSrc}\n` + `CHART(\n`;
        if (sUsePlg) sResult += `\tplugins('${pPanelInfo.plg}'),\n`;
        sResult +=
            `\ttheme("${pPanelInfo.theme}"),\n` +
            `\tsize("${pPanelInfo.w * 50}px","${pPanelInfo.h * 40}px"),\n` +
            `\tchartOption(${decodeFormatterFunction(JSON.stringify(sParsedChartOption, null, '\t'))}),\n` +
            `\tchartJSCode(${sParsedChartCode})\n` +
            `)`;
        return sResult;
    };
    const GetSaveDataText = (query: ReturnType<typeof exportSeries>) => {
        const { slots, time } = query;
        const slot = slots[sSelectedBlock.idx];
        if (!slot) return;
        return dataScript(slot, sOutput === 'DATA(JSON)' ? 'json' : 'csv', time);
    };
    const choices = selectOne ? sBlockList.filter((item: any) => item.visible) : sBlockList;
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
        const request = pending.current;
        if (!request) return;
        const result = await request.catch(() => undefined);
        if (!result || pending.current !== request || !canRetry()) return;
        const sPayload = sOutput === 'CHART' ? GetSaveChartText(result) : GetSaveDataText(result);
        if (!sPayload) {
            showTranslatedToast(Toast.error, t => t('panel-menu.no-blocks.label'));
            return;
        }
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
        setSaveFileName(`${pPanelInfo.title !== '' ? pPanelInfo.title : 'New chart'}.tql`);
        setFileType('tql');
        getFiles('tql');
    });
    useEffect(() => initialize.current(), [initialize]);

    // The chooser and the saved text must refer to the same resolved extent.
    const loadQuery = useLatest(GetQuery);
    useEffect(() => {
        if (!active || !rollup.ready || props.pRangePending) return;
        const request = loadQuery.current();
        pending.current = request;
        void request.then(query => {
            if (pending.current === request) setResolved({ generation, query });
        }).catch(() => {
            if (pending.current === request) showTranslatedToast(Toast.error, t => t('panel-menu.no-blocks.label'));
        });
        return () => { pending.current = undefined; };
    }, [active, generation, rollup.ready, props.pRangePending, loadQuery]);

    const sIsValidSaveName = rollup.ready && !props.pRangePending && validateName(sSaveFileName, { kind: 'file', type: sFileType }).ok;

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
                        <div className="save-dashboard-modal__option-group" style={sOutput === 'CHART' && !liquid ? { opacity: 0.5, pointerEvents: 'none' } : {}}>
                            <Dropdown.Root
                                label={t('dashboard-save-ui.block.label')}
                                // Keyed by position: the saved query is the parsed block at this index, and two series can share a name.
                                options={choices.map((aAlias: any, aIdx: number) => ({ label: aAlias.name, value: String(aIdx) }))}
                                value={selectOne ? String(sSelectedBlock.idx) : sSelectedBlock.value}
                                fullWidth
                                onChange={(value) => setSelectedBlock({ idx: Number(value), name: choices[Number(value)]?.name ?? '', value })}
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
