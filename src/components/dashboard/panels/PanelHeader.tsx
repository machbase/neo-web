import { openBoard } from '@machbase/neo-web';
import { usePanelTime } from '../extensions/usePanelTime';
import { removeDashboardPanel } from '@/utils/dashboardSyncGroups';
import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { refreshTimeLabel } from '@/i18n/refreshOptions';
import moment from 'moment';
import { Delete, GearFill, VscRecord, GoGrabber, VscGraphScatter, Download, Duplicate, ZoomPan, Checkmark, MdLink } from '@/assets/icons/Icon';
import { gRollupTableList } from '@/recoil/recoil';
import { type GBoardListType, useSelectedTabId, useTabOwner, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { useRecoilValue } from 'recoil';
import './PanelHeader.scss';
import { Tooltip } from 'react-tooltip';
import { generateRandomString, generateUUID } from '@/utils';
import { Button, Menu, Toast } from '@/design-system/components';
import { memo, useEffect, useMemo, useState } from 'react';
import { ChartThemeTextColor } from '@/utils/constants';
import { ChartTheme } from '@/type/eChart';
import { MuiTagAnalyzerGray } from '@/assets/icons/Mui';
import { SaveDashboardModal } from '@/components/modal/SaveDashboardModal';
import { ConfirmModal } from '@/components/modal/ConfirmModal';
import { VariableParserForTql } from '@/utils/DashboardQueryParser';
import { VARIABLE_REGEX } from '@/utils/CheckDataCompatibility';
import { fetchBlockTimeMinMax } from '@/api/repository/machiot';
import { useBoardFileSave } from '@/hooks/useBoardFileSave';
import { calcInterval, CheckObjectKey, setUnitTime } from '@/utils/dashboardUtil';
import { timeMinMaxConverter } from '@/utils/bgnEndTimeRange';
import { pickBlockNameFilterValue, shouldFetchBlockTimeMinMax } from '@/utils/dashboardTimeMinMax';
import { convertDashboardMinMaxRows } from '@/utils/dashboardBlockColumns';
import { isNonDateTimeBaseTimeColumn, isNumericBaseTimeBlock } from '@/utils/timeFieldColumns';
import { DashboardQueryParser, SqlResDataType } from '@/utils/DashboardQueryParser';
import { chartTypeConverter } from '@/utils/eChartHelper';
import { sqlOriginDataDownloader, DOWNLOADER_EXTENSION } from '@/utils/sqlOriginDataDownloader';
import { fixedEncodeURIComponent } from '@/utils/utils';
import { replaceVariablesInTql } from '@/utils/TqlVariableReplacer';
import { createTagAnalyzerColumnInfoFromDashboardBlock, hasTagAnalyzerEligibleBlock, isTagAnalyzerEligibleBlock } from '@/utils/tagAnalyzerFields';
import { createTagAnalyzerBoardFromDashboard } from '@/components/tagAnalyzer/application/adapters';
import { qualifyTableName } from '@/utils/qualifiedTableName';
import { insertPanelAfterSource } from '@/utils/dashboardPanelLayout';
import AutoRefreshControl from '@/components/dashboard/AutoRefreshControl';
import { tqlString } from '@/utils/queryText';
import { literalReplacement } from '@/utils/dashboardVariableText';

const PanelMenu = ({ pShowEditPanel, pType, pPanelInfo, pBoardInfo, pBoardId = pBoardInfo?.id, onPanelEdited, pResolvedTheme, pRefreshCycleId, zoomEnabled, onToggleZoom }: any) => {
    const { t } = useTranslation();
    const owner = useTabOwner(pBoardId);
    const { appendAndSelectTab, allocateTabId, updateTabs } = useTabRuntimeCommands();
    const saveBoard = useBoardFileSave({ onSaveFailed: () => showTranslatedToast(Toast.error, t => t('markdown-copy.save-failed.error')) });
    const numericAxis = isNumericBaseTimeBlock(pPanelInfo.blockList?.[0]);
    const groupRange = usePanelTime(pPanelInfo.id, !!pType || numericAxis || pPanelInfo.type === 'Extension')?.range;
    const activeTimeRange = groupRange ?? (pPanelInfo.useCustomTime ? pPanelInfo.timeRange : pBoardInfo?.dashboard?.timeRange);
    const childBoard = typeof pPanelInfo.childBoard === 'string' ? pPanelInfo.childBoard : '';
    const hasChartDataActions = !['Tql chart', 'Geomap', 'Text', 'Extension'].includes(pPanelInfo.type);
    const active = useSelectedTabId() === owner.ownerTabId;
    const sRollupTableList = useRecoilValue(gRollupTableList);
    const [sDownloadModal, setDownloadModal] = useState<boolean>(false);
    const [sIsDeleteModal, setIsDeleteModal] = useState<boolean>(false);

    useEffect(() => {
        if (!active) setIsDeleteModal(false);
    }, [active]);

    const updatePanels = (edit: (panels: any[]) => any[]) => {
        let updated: GBoardListType | undefined;
        updateTabs((boards, activeId, meta) => {
            if (activeId !== owner.ownerTabId || !owner.matches(meta)) return {};
            return { boards: boards.map(board => {
                if (board.id !== owner.ownerTabId) return board;
                updated = { ...board, dashboard: { ...board.dashboard, panels: edit(board.dashboard.panels) } };
                return updated;
            }) };
        });
        return updated;
    };

    // The panel's own auto-refresh interval, set and shown right here. Drawn wherever it can actually
    // run: the editor's preview never auto-refreshes (`pType` is set there, and LineChart returns no
    // interval for create/edit), and a Geomap only honours the interval when its own useAutoRefresh is
    // on — a control on a panel that will not refresh would be a switch wired to nothing.
    //
    // Only on panels that are actually refreshing: one with no interval of its own has nothing to
    // report, and a ring on every panel is noise. Turning one on is the panel editor's job; from here
    // the interval can be changed or switched off.
    const sPanelRefresh = pPanelInfo?.timeRange?.refresh ?? 'Off';
    const sHonorsPanelRefresh = pPanelInfo?.type !== 'Geomap' || !!pPanelInfo?.chartOptions?.useAutoRefresh;
    const sShowPanelRefresh = pPanelInfo.type !== 'Extension' && sPanelRefresh !== 'Off' && sHonorsPanelRefresh && pType === undefined;

    // The Tag Analyzer charts one series per tag name, so a panel with nothing it can name has no
    // door to walk through. The v8.7 tagless types are the case that made this visible: a view or
    // transaction block never survives the hand-off's filter, so the entry was always drawn and
    // always answered with an error toast. Same predicate as `handleMoveTagz`, so the menu and the
    // action cannot drift apart again.
    const sCanShowTagAnalyzer = useMemo(() => hasTagAnalyzerEligibleBlock(pPanelInfo?.blockList), [pPanelInfo?.blockList]);

    // Panel-level, so it goes in the panel rather than in the board — the same field the panel
    // editor's Time/Distance tab writes, kept in sync by editing the same board list entry.
    const changePanelRefresh = (aRefresh: string) => {
        updatePanels(panels => panels.map(panel =>
            panel.id === pPanelInfo.id ? { ...panel, timeRange: { ...panel.timeRange, refresh: aRefresh } } : panel
        ));
    };

    const removePanel = () => owner.update(board => ({ ...board, dashboard: removeDashboardPanel(board.dashboard, pPanelInfo.id) }), true);
    const handleDeleteOnMenu = () => {
        removePanel();
    };
    const handleDelete = () => {
        if (owner.read(true)) setIsDeleteModal(true);
    };
    const handleMoveEditOnMenu = (aPanelId: string) => {
        if (owner.read(true)) pShowEditPanel('edit', aPanelId);
    };
    const handleMoveTagz = () => {
        const sBoard = owner.read(true);
        if (!sBoard) return;
        const sTags: Parameters<typeof createTagAnalyzerBoardFromDashboard>[0]['seriesList'] = pPanelInfo.blockList
            .filter(isTagAnalyzerEligibleBlock)
            .map((aPanel: any) => ({
                sourceTagName: aPanel.tag,
                // The block keeps `table` and `userName` apart and joins them at query time
                // (`getBlockTableName`); handing the raw field over skipped that, so a board saved
                // before v8.7 arrived in the Tag Analyzer as a bare `SENSOR` and resolved against
                // whichever database the session happened to be in.
                table: qualifyTableName(aPanel.userName, aPanel.table),
                alias: aPanel.alias ?? '',
                sourceColumns: createTagAnalyzerColumnInfoFromDashboardBlock(aPanel),
            }));

        if (sTags.length > 0) {
            const sTime = activeTimeRange;
            let sSeriesList = sTags;

            if (sBoard.dashboard.variables?.length > 0) {
                const sParsedVar = VariableParserForTql(sBoard.dashboard.variables);
                sSeriesList = sTags.map((aTag) => {
                    if (aTag.sourceTagName.match(VARIABLE_REGEX)) {
                        const sTargetVar = sParsedVar.find((parsedItem) => aTag.sourceTagName.match(parsedItem.regEx));
                        return {
                            ...aTag,
                            sourceTagName: sTargetVar ? aTag.sourceTagName.replaceAll(sTargetVar.regEx, literalReplacement(sTargetVar.value)) : aTag.sourceTagName,
                        };
                    }

                    return aTag;
                });
            }

            const sTazBoard = createTagAnalyzerBoardFromDashboard({
                name: pPanelInfo.title,
                seriesList: sSeriesList,
                timeRange: sTime,
            });
            appendAndSelectTab({ ...sTazBoard, id: allocateTabId() } as unknown as GBoardListType);
        } else {
            showTranslatedToast(Toast.error, t => t('panel-menu.no-tag.error'), { testId: 'dashboard-panel-toast' });
        }
    };
    const HandleDownload = () => {
        if (owner.read(true)) setDownloadModal(true);
    };
    // Helper functions for data download (moved from PanelDataDownloadModal)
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
        const startRaw = activeTimeRange?.start ?? '';
        const endRaw = activeTimeRange?.end ?? '';

        // If both are numeric, return directly
        if (!isNaN(Number(startRaw)) && !isNaN(Number(endRaw))) return { min: Number(startRaw), max: Number(endRaw) };

        // Fetch dataset min/max so 'last-*' can anchor to data's last timestamp
        const svr = await fetchTableTimeMinMax();
        const mm = timeMinMaxConverter(startRaw, endRaw, svr) ?? { min: setUnitTime(startRaw), max: setUnitTime(endRaw) };
        return mm;
    };

    const GetQuery = async () => {
        const { min, max } = await resolveTimeRange();
        const sIntervalInfo = pPanelInfo.isAxisInterval ? pPanelInfo.axisInterval : calcInterval(min, max, pPanelInfo.w * 50, isNumericBaseTimeBlock(pPanelInfo.blockList?.[0]));
        const time = { interval: sIntervalInfo, start: min, end: max, exactMilliseconds: !!groupRange };
        const [queries, aliases] = DashboardQueryParser(
            chartTypeConverter(pPanelInfo.type), SqlResDataType(pPanelInfo.type), pPanelInfo.blockList,
            pPanelInfo.transformBlockList, sRollupTableList, pPanelInfo.xAxisOptions, time, undefined, true
        );
        return { queries, aliases, time };
    };

    const GetSaveDataText = (blockIndex: number, query: Awaited<ReturnType<typeof GetQuery>>) => {
        const { queries: sParsedQuery, aliases: sAliasList, time } = query;
        const sTargetItem = sParsedQuery[blockIndex];
        const sBlockInfo = sAliasList[blockIndex];
        let sResult = '';

        const processedSql = replaceVariablesInTql(sTargetItem.sql, pBoardInfo?.dashboard?.variables ?? [], time);

        // Get actual tag name from block info (alias name or original name)
        const tagName = sBlockInfo?.name || 'UNKNOWN';
        const sSourceBlock = pPanelInfo?.blockList?.[blockIndex] ?? pPanelInfo?.blockList?.[0];
        const sTimeValueMapper = isNonDateTimeBaseTimeColumn(sSourceBlock?.tableInfo, sSourceBlock?.time)
            ? `MAPVALUE(1, value(1), 'TIME')`
            : `MAPVALUE(1, round(value(1) * 1000) / 1000000, 'TIME')`;

        if (CheckObjectKey(sTargetItem, 'trx')) {
            sResult = processedSql + '\n' + `PUSHVALUE(0, ${tqlString(tagName)}, 'NAME')\n` + `${sTimeValueMapper}\n` + `CSV(header(true))`;
        } else {
            sResult = `SQL(${tqlString(processedSql)})\n` + `PUSHVALUE(0, ${tqlString(tagName)}, 'NAME')\n` + `${sTimeValueMapper}\n` + `CSV(header(true))`;
        }
        return sResult;
    };

    const HandleDataDownload = async () => {
        if (!owner.read(true)) return;
        try {
            const query = await GetQuery();
            if (!owner.read(true)) return;
            const sBlockList = query.aliases as any[];

            if (sBlockList.length === 0) {
                showTranslatedToast(Toast.error, t => t('panel-menu.no-blocks.label'), { testId: 'dashboard-panel-toast' });
                return;
            }

            const blocksToDownload = Array.from({ length: sBlockList.length }, (_, index) => index).filter((index) => sBlockList?.[index]?.useQuery === true);

            if (blocksToDownload.length === 0) {
                showTranslatedToast(Toast.error, t => t('panel-menu.no-blocks.label'), { testId: 'dashboard-panel-toast' });
                return;
            }

            const url = window.location.origin + '/web/api/tql-exec';
            const token = localStorage.getItem('accessToken');

            // Single block - direct download
            if (blocksToDownload.length === 1) {
                const blockIndex = blocksToDownload[0];
                const tqlQuery = GetSaveDataText(blockIndex, query);
                if (!tqlQuery || !owner.read(true)) return;
                const blockInfo = sBlockList[blockIndex];
                const encodedQuery = fixedEncodeURIComponent(tqlQuery);
                const downloadUrl = `${url}?$=${encodedQuery}&$token=${token}`;
                const filename = (blockInfo.name || 'panel_data').replace(/[^a-zA-Z0-9_-]/g, '_');
                sqlOriginDataDownloader(downloadUrl, DOWNLOADER_EXTENSION.CSV, filename);
                return;
            }

            // Multiple blocks - merge via SCRIPT + $.request()
            const subQueries: { tql: string; name: string }[] = [];
            for (const blockIndex of blocksToDownload) {
                const tql = GetSaveDataText(blockIndex, query);
                if (!tql || !owner.read(true)) return;
                const blockInfo = sBlockList[blockIndex];
                subQueries.push({ tql, name: blockInfo.name || `block_${blockIndex + 1}` });
            }

            // Build wrapper TQL using SCRIPT that calls each sub-TQL via $.request()
            let scriptBody = '';
            subQueries.forEach((q, i) => {
                const encodedTql = fixedEncodeURIComponent(q.tql);
                const reqUrl = `${window.location.origin}/web/api/tql-exec?$=${encodedTql}&$token=${token}`;
                scriptBody += `    var _h${i} = true;\n`;
                scriptBody += `    $.request("${reqUrl}")\n`;
                scriptBody += `     .do(function(rsp) {\n`;
                scriptBody += `        rsp.csv(function(row) {\n`;
                scriptBody += `            if (_h${i}) { _h${i} = false; }\n`;
                scriptBody += `            else { $.yield(row[0], row[1], row[2]); }\n`;
                scriptBody += `        })\n`;
                scriptBody += `    })\n\n`;
            });

            const wrapperTql = `SCRIPT({\n    $.yield('NAME', 'TIME', 'VALUE');\n\n${scriptBody}})\nCSV()`;

            const encodedWrapper = fixedEncodeURIComponent(wrapperTql);
            const downloadUrl = `${url}?$=${encodedWrapper}&$token=${token}`;
            const datePrefix = moment(new Date()).format('YYYY_MM_DD_HHmmss');
            const titlePart = (pPanelInfo.title || 'panel_data').replace(/[^a-zA-Z0-9_-]/g, '_');
            const filename = `${datePrefix}_${titlePart}`;
            sqlOriginDataDownloader(downloadUrl, DOWNLOADER_EXTENSION.CSV, filename);
        } catch (error) {
            if (!owner.read(true)) return;
            showTranslatedToast(Toast.error, t => t('panel-download.failed.error'), { testId: 'dashboard-panel-toast' });
        }
    };
    // Writes a panel-menu change to the board's file, as saving a panel does; a board that has no
    // file yet only keeps the change and stays unsaved.
    const savePanelList = (aUpdatePanels: (aPanels: any[]) => any[]) => {
        const target = updatePanels(aUpdatePanels);
        if (target?.path && owner.read()) void saveBoard(target);
    };
    const handleCopyPanel = (aPanelInfo: any) => {
        // The copy keeps the source's x/y/w/h and goes right after it in the panel list, so the
        // board's vertical compaction drops it into the slot directly below its source. Forcing
        // (0, 0) here sent every copy to the left column instead - see insertPanelAfterSource.
        const sTmpPanel = JSON.parse(JSON.stringify(aPanelInfo));
        sTmpPanel.id = generateUUID();
        savePanelList((aPanels) => insertPanelAfterSource(aPanels, aPanelInfo.id, sTmpPanel));
    };
    const handleGeomapZoom = () => {
        if (!owner.read(true)) return;
        if (onToggleZoom) return onToggleZoom();
        const target = updatePanels(panels => panels.map(panel => panel.id === pPanelInfo.id
            ? { ...panel, chartOptions: { ...panel.chartOptions, useZoomControl: !panel.chartOptions.useZoomControl } }
            : panel));
        if (target) onPanelEdited?.(pPanelInfo.id);
    };

    return (
        <>
            <div className={`draggable-panel-header ${pType !== undefined ? 'display-none' : ''}`} data-testid="toolbar">
                {/* The panel's own refresh interval, in the same countdown ring the board header
                    uses and with the same menu — until now the setting existed only inside the
                    panel editor, so a panel refreshing on its own schedule looked identical to one
                    that never did, and changing it meant opening the editor. */}
                {sShowPanelRefresh && (
                    <div className="draggable-panel-header-refresh">
                        <AutoRefreshControl
                            pValue={sPanelRefresh}
                            pOnChange={changePanelRefresh}
                            pCompact
                            pInk={ChartThemeTextColor[(pResolvedTheme ?? pPanelInfo.theme) as ChartTheme]}
                            pCycleId={pRefreshCycleId}
                            pTitle={t('panel-menu.auto-refresh.label', { value: refreshTimeLabel(sPanelRefresh, t) })}
                            pMenuTestIdPrefix="dashboard-panel-"
                        />
                    </div>
                )}
                <div className="draggable-panel-header-menu">
                    <Menu.Root>
                        <Menu.Trigger>
                            <Button
                                size="side"
                                variant="ghost"
                                data-testid="menu-trigger"
                                icon={
                                    <GoGrabber
                                        size={20}
                                        color={
                                            pPanelInfo.type === 'Geomap'
                                                ? pPanelInfo?.titleColor && pPanelInfo?.titleColor !== ''
                                                    ? pPanelInfo?.titleColor
                                                    : '#000000'
                                                : ChartThemeTextColor[(pResolvedTheme ?? pPanelInfo.theme) as ChartTheme]
                                        }
                                    />
                                }
                            />
                        </Menu.Trigger>
                        <Menu.Content data-testid="dashboard-panel-menu">
                            <Menu.Item data-testid="setting" onClick={() => handleMoveEditOnMenu(pPanelInfo.id)} icon={<GearFill />}>
                                {t('panel-menu.setting.label')}
                            </Menu.Item>
                            {pPanelInfo.type === 'Geomap' && (
                                <Menu.Item data-testid="geomap-zoom" onClick={handleGeomapZoom} icon={<ZoomPan />} rightIcon={zoomEnabled ? <Checkmark /> : undefined}>
                                    {t('panel-menu.zoom-control.label')}
                                </Menu.Item>
                            )}
                            {childBoard.trim() && (
                                <Menu.Item data-testid="child-board" onClick={() => { if (owner.read(true)) openBoard(childBoard); }}>
                                    {t('extension-ui.open-linked.label')}
                                </Menu.Item>
                            )}
                            <Menu.Item data-testid="duplicate" onClick={() => handleCopyPanel(pPanelInfo)} icon={<Duplicate />}>
                                {t('panel-menu.duplicate.label')}
                            </Menu.Item>
                            {sCanShowTagAnalyzer && hasChartDataActions && (
                                <Menu.Item data-testid="tag-analyzer" onClick={handleMoveTagz} icon={<MuiTagAnalyzerGray className="mui-svg-hover" width={13} />}>
                                    {t('panel-menu.tag-analyzer.label')}
                                </Menu.Item>
                            )}
                            {hasChartDataActions && (
                                <Menu.Item data-testid="download-data" onClick={HandleDataDownload} icon={<Download />}>
                                    {t('panel-menu.download.label')}
                                </Menu.Item>
                            )}
                            <Menu.Item data-testid="delete" onClick={handleDelete} icon={<Delete />}>
                                {t('panel-menu.delete.label')}
                            </Menu.Item>
                            {hasChartDataActions && (
                                <Menu.Item data-testid="save-to-tql" onClick={HandleDownload} icon={<VscGraphScatter />}>
                                    {t('panel-menu.save-tql.label')}
                                </Menu.Item>
                            )}
                        </Menu.Content>
                    </Menu.Root>
                </div>
            </div>
            {sDownloadModal && <SaveDashboardModal ownerTabId={owner.ownerTabId} pDashboardTime={groupRange ? { ...groupRange, exactMilliseconds: true } : activeTimeRange} setIsOpen={setDownloadModal} pPanelInfo={pPanelInfo} />}
            {sIsDeleteModal && active && (
                <ConfirmModal
                    pIsDarkMode
                    data-testid="dashboard-panel-delete-confirm"
                    setIsOpen={setIsDeleteModal}
                    pCallback={handleDeleteOnMenu}
                    pContents={<div className="body-content">{t('taz-board.delete-confirm.body')}</div>}
                />
            )}
        </>
    );
};

const PanelHeader = (props: any) => {
    const { pIsView, pIsHeader, pPanelInfo, pResolvedTheme, pType } = props;
    const { t } = useTranslation();
    const childBoard = typeof pPanelInfo.childBoard === 'string' ? pPanelInfo.childBoard : '';
    const sHeaderId = generateRandomString();
    return (
        <>
            {!pIsView && <PanelMenu {...props} />}
            {pIsView && pType === undefined && childBoard.trim() && (
                <div className="draggable-panel-header" data-testid="readonly-toolbar">
                    <div className="draggable-panel-header-menu">
                        <Button
                            size="side"
                            variant="ghost"
                            data-testid="child-board"
                            aria-label={t('extension-ui.open-linked.label')}
                            isToolTip
                            toolTipContent={t('extension-ui.open-linked.label')}
                            onClick={() => openBoard(childBoard)}
                            icon={<MdLink size={16} color={ChartThemeTextColor[(pResolvedTheme ?? pPanelInfo.theme) as ChartTheme]} />}
                        />
                    </div>
                </div>
            )}
            <div
                className={`board-panel-header${!pIsHeader ? ' display-none' : ''}${pPanelInfo.type !== 'Extension' && (pResolvedTheme ?? pPanelInfo.theme) !== 'dark' ? ' panel-theme-white' : ''}${
                    pType === undefined ? ' cursor-grab' : ''
                }`}
                data-testid="header"
            >
                {pPanelInfo.type === 'Extension' && <div className="extension-panel-title">{typeof pPanelInfo.title === 'string' ? pPanelInfo.title : ''}</div>}
                <div className={`panel-header-navigator ${pType !== undefined ? 'display-none' : ''}`}>
                    {/* The dot marks a panel on its own range. A distance panel's window is numeric and
                        lives in its own field, so the tooltip has to read that one — `timeRange` is
                        empty there, and printing it would label an overridden panel ` ~ `. */}
                    <a
                        data-tooltip-place="bottom"
                        className={`panel-header-time-range${!pPanelInfo.useCustomTime && !pPanelInfo.useCustomDistance ? ' display-none' : ''}`}
                        id={sHeaderId}
                        data-testid="custom-range-dot"
                    >
                        <VscRecord color="var(--neo-success-text, #9df486)" />
                        <Tooltip
                            className="tooltip"
                            anchorSelect={'#' + sHeaderId}
                            content={
                                pPanelInfo.useCustomDistance
                                    ? `${pPanelInfo.distanceRange?.start ?? ''} ~ ${pPanelInfo.distanceRange?.end ?? ''} , ${pPanelInfo.timeRange?.refresh ?? 'Off'}`
                                    : `${pPanelInfo.timeRange?.start ?? ''} ~ ${pPanelInfo.timeRange?.end ?? ''} , ${pPanelInfo.timeRange?.refresh ?? 'Off'}`
                            }
                        />
                    </a>
                </div>
            </div>
        </>
    );
};
export default memo(PanelHeader);
