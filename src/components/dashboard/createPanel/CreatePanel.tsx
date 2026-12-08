import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { IoArrowBackOutline } from '@/assets/icons/Icon';
import { SplitPane, Pane, Page, Button, ErrorBoundary } from '@/design-system/components';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import CreatePanelBody from './CreatePanelBody';
import CreatePanelFooter from './CreatePanelFooter';
import CreatePanelRight from './CreatePanelRight';
import { useSelectedTabId, useTabDialog } from '@/features/tabs/runtime';
import { createDefaultTagTableOption, getChartDefaultWidthSize, getTableType, PanelIdParser, setUnitTime } from '@/utils/dashboardUtil';
import { TableTypeOrderList } from '@/components/side/DBExplorer/utils';
import { getTableList } from '@/api/repository/api';
import { useBoardFileSave } from '@/hooks/useBoardFileSave';
import { decodeJwt, generateUUID, isValidJSON, parseDashboardTables } from '@/utils';
import { DefaultChartOption, getDefaultSeriesOption } from '@/utils/eChartHelper';
import { fetchBlockTimeMinMax } from '@/api/repository/machiot';
import { timeMinMaxConverter } from '@/utils/bgnEndTimeRange';
import moment from 'moment';
import { VARIABLE_REGEX } from '@/utils/CheckDataCompatibility';
import { isBoardQueryPanel, getPanelTimeMinMaxTarget, pickBoardTimeMinMaxPanel, isTableScanTimeMinMaxTarget, pickBlockNameFilterValue, shouldFetchBlockTimeMinMax } from '@/utils/dashboardTimeMinMax';
import { isDashboardSelectableTable } from '@/utils/dashboardTableKind';
import { convertDashboardMinMaxRows } from '@/utils/dashboardBlockColumns';
import { isNumericBaseTimeBlock } from '@/utils/timeFieldColumns';
import { Toast } from '@/design-system/components';
import { upgradeDashboardPanel } from '@/utils/version/utils';
import { useExtensionPanelDraft } from '../extensions/useExtensionPanelDraft';
import type en from '@/i18n/locales/en.json';
import { getFirstMissingTagSelectionBlockId, getPanelEditorIssue, type PanelEditorIssue } from './validation';
import TimeRangeModal from '@/components/modal/TimeRangeModal';
import { useLatest } from '../useLatest';
import RangeChips from '../RangeChips';
import { BoardRangeProvider } from '../extensions/BoardTimeGroups';

type EditorSection = 'panel-block' | 'panel-editor-ui' | 'range-editor';
type EditorKey = { [S in EditorSection]: `${S}.${keyof (typeof en)[S] & string}.error` }[EditorSection];
const issueKeys = {
    'tag-required': 'panel-block.tag-required.error',
    'missing-time': 'panel-editor-ui.missing-time.error',
    'missing-value': 'panel-editor-ui.missing-value.error',
    'start-before-end': 'range-editor.start-before-end.error',
} satisfies Record<PanelEditorIssue['code'], EditorKey>;

const CreatePanel = ({
    pLoopMode,
    pPanelId,
    pSetCreateModal,
    pType,
    pBoardInfo,
    pSetType,
    pModifyState,
    pSetModifyState,
    pOnSaveTimeRange,
    pMoveTimeRange,
    pMoveDistanceRange,
    pSetIsSaveModal,
    pBoardTimeMinMax,
    pChartVariableId,
    pOnAddTimeSource,
    onPanelEdited,
}: {
    onPanelEdited(id: string): void;
    pLoopMode: boolean;
    pPanelId: string;
    pType: 'create' | 'edit' | undefined;
    pSetCreateModal: (aValue: boolean) => void;
    pBoardInfo: any;
    pSetType: any;
    pModifyState: { id: string; state: boolean };
    pSetModifyState: any;
    pMoveTimeRange: any;
    pMoveDistanceRange: any;
    pOnSaveTimeRange: (start: number | string, end: number | string) => void;
    pSetIsSaveModal: any;
    pBoardTimeMinMax: any;
    pChartVariableId: string;
    pOnAddTimeSource: (panels: any[]) => Promise<boolean>;
}) => {
    const { t } = useTranslation();
    const [sSideSizes, setSideSizes] = useState<any>(['75%', '25%']);
    const [sBottomSizes, setBottomSizes] = useState<any>(['50%', '50%']);
    const [sInsetDraging, setInsetDraging] = useState(false);
    const [sPanelOption, setPanelOption] = useState<any>({});
    const [sAppliedPanelOption, setAppliedPanelOption] = useState<any>({});
    const [sTableList, setTableList] = useState<any>([]);
    const dialog = useTabDialog(pBoardInfo.id);
    const isActiveTab = useSelectedTabId() === dialog.ownerTabId;
    const saveBoard = useBoardFileSave({ onSaveFailed: () => showTranslatedToast(Toast.error, t => t('markdown-copy.save-failed.error')) });
    const [sCreateModeTimeMinMax, setCreateModeTimeMinMax] = useState<any>(undefined);
    const [sIsPreview, setIsPreview] = useState<boolean>(false);
    const [sBoardTimeRange, setBoardTimeRange] = useState<any>(undefined);
    const [sMissingTagBlockId, setMissingTagBlockId] = useState<string | number | null>(null);
    const [sRangeModal, setRangeModal] = useState(false);
    const savingRef = useRef(false);

    const savedPanel = pType === 'edit' ? pBoardInfo.dashboard.panels.find((item: any) => item?.id === pPanelId) : undefined;
    const extension = useExtensionPanelDraft(sPanelOption, pBoardInfo, savedPanel, setPanelOption);
    const isExtension = sPanelOption.type === 'Extension';

    // Show newly selected extension defaults immediately in preview when they pass validation; later settings edits still go through Apply/Save validation.
    const initialPreview = isExtension && extension.canPreview && (
        sAppliedPanelOption.type !== 'Extension' ||
        sAppliedPanelOption.extension?.installName !== sPanelOption.extension?.installName ||
        sAppliedPanelOption.extension?.typeId !== sPanelOption.extension?.typeId
    ) ? extension.panel : null;
    useLayoutEffect(() => {
        if (initialPreview) setAppliedPanelOption(initialPreview);
    }, [initialPreview]);

    function validateDraft() {
        return dialog.isOpen() && !!dialog.read(true) && (isExtension ? extension.validate() : validatePanel(sPanelOption));
    }

    function savePanel(panel: any) {
        const current = dialog.current();
        if (!current) return;
        const editing = pType === 'edit';
        const id = editing ? pPanelId : panel.id;
        if (current.dashboard.panels.some((item: any) => item?.id === id) !== editing) return;
        const target = dialog.update(board => {
            const panels = editing
                ? board.dashboard.panels.map((item: any) => item?.id === id ? { ...panel, id } : item)
                : [...board.dashboard.panels, panel];
            return { ...board, dashboard: { ...board.dashboard, panels } };
        }, true);
        if (target?.path && dialog.current()) void saveBoard(target);
        return target && current;
    }

    const addPanel = async () => {
        if (savingRef.current) return;
        if (!validateDraft()) return;
        if (isExtension) {
            if (savePanel(extension.panel)) handleClose();
            return;
        }

        if (sPanelOption.useCustomTime) {
            let sStart: any;
            let sEnd: any;
            if (typeof sPanelOption.timeRange.start === 'string' && (sPanelOption.timeRange.start.includes('now') || sPanelOption.timeRange.start.includes('last'))) {
                sStart = sPanelOption.timeRange.start;
            } else {
                sStart = moment(sPanelOption.timeRange.start).unix() * 1000;
                if (sStart < 0 || isNaN(sStart)) {
                    showTranslatedToast(Toast.error, t => t('panel-editor-ui.invalid-time.error'), { testId: 'dashboard-panel-editor-toast' });
                    return;
                }
            }
            if (typeof sPanelOption.timeRange.end === 'string' && (sPanelOption.timeRange.end.includes('now') || sPanelOption.timeRange.end.includes('last'))) {
                sEnd = sPanelOption.timeRange.end;
            } else {
                sEnd = moment(sPanelOption.timeRange.end).unix() * 1000;
                if (sEnd < 0 || isNaN(sEnd)) {
                    showTranslatedToast(Toast.error, t => t('panel-editor-ui.invalid-time.error'), { testId: 'dashboard-panel-editor-toast' });
                    return;
                }
            }
        }
        savingRef.current = true;
        try {
            const width = getChartDefaultWidthSize(sPanelOption.type, !!sPanelOption.chartOptions?.isPolar);
            const sTmpPanelInfo = upgradeDashboardPanel(checkXAxisInterval({ ...sPanelOption, w: width }));
            const current = savePanel(sTmpPanelInfo);
            if (!current) return;

            // Only a new board time source can change the top picker. A panel's custom
            // or preview range stays with the panel that requested it.
            const panels = [...current.dashboard.panels, sTmpPanelInfo];
            if (pickBoardTimeMinMaxPanel(panels) === sTmpPanelInfo) await pOnAddTimeSource(panels);
            if (!dialog.current()) return;
            pSetModifyState({ id: PanelIdParser(pChartVariableId + '-' + sTmpPanelInfo.id), state: true });
            handleClose();
        } finally {
            savingRef.current = false;
        }
    };
    // Edit
    const editPanel = () => {
        if (!validateDraft()) return;
        if (!savePanel(isExtension ? extension.panel : upgradeDashboardPanel(checkXAxisInterval(sPanelOption)))) return;
        pSetModifyState({ id: '', state: false });
        onPanelEdited(pPanelId);
        handleClose();
    };
    const checkXAxisInterval = (aPanelInfo: any) => {
        if (aPanelInfo?.axisInterval?.IntervalType === '' || aPanelInfo?.axisInterval?.IntervalValue === '')
            return { ...aPanelInfo, axisInterval: { IntervalType: '', IntervalValue: '' }, isAxisInterval: false };
        else return { ...aPanelInfo, isAxisInterval: true };
    };
    const validateTransformAliases = (aPanelInfo: any) => {
        if (aPanelInfo?.transformBlockList && aPanelInfo.transformBlockList.length > 0) {
            for (const transformBlock of aPanelInfo.transformBlockList) {
                if (!transformBlock.alias || transformBlock.alias.trim() === '') {
                    showTranslatedToast(Toast.error, t => t('panel-editor-ui.alias-required.error'), { testId: 'dashboard-panel-editor-toast' });
                    return false;
                }
            }
        }
        return true;
    };
    const validatePanel = (aPanelInfo: any) => {
        if (!validateTransformAliases(aPanelInfo)) return false;
        const issue = getPanelEditorIssue(aPanelInfo);
        setMissingTagBlockId(issue?.code === 'tag-required' ? issue.params.blockId : null);
        if (!issue) return true;
        showTranslatedToast(Toast.error, t => t(issueKeys[issue.code]), { testId: 'dashboard-panel-editor-toast' });
        return false;
    };

    useEffect(() => {
        if (sMissingTagBlockId == null) return;
        if (getFirstMissingTagSelectionBlockId(sPanelOption) !== sMissingTagBlockId) {
            setMissingTagBlockId(null);
        }
    }, [sMissingTagBlockId, sPanelOption]);
    // Preview
    const applyPanel = async (aTime?: any) => {
        if (!validateDraft()) return;
        if (isExtension) {
            setAppliedPanelOption(extension.panel);
            return;
        }

        const sTmpPanelOption = upgradeDashboardPanel(checkXAxisInterval(sPanelOption));

        if (sPanelOption.type === 'Tql chart') {
            if (sTmpPanelOption.useCustomTime) {
                let sStart: any;
                let sEnd: any;
                if (typeof sTmpPanelOption.timeRange.start === 'string' && sTmpPanelOption.timeRange.start.includes('now')) {
                    sStart = sTmpPanelOption.timeRange.start;
                } else {
                    sStart = moment(sTmpPanelOption.timeRange.start).unix() * 1000;
                    if (sStart < 0 || isNaN(sStart)) {
                        showTranslatedToast(Toast.error, t => t('panel-editor-ui.invalid-time.error'), { testId: 'dashboard-panel-editor-toast' });
                        return;
                    }
                }
                if (typeof sTmpPanelOption.timeRange.end === 'string' && sTmpPanelOption.timeRange.end.includes('now')) {
                    sEnd = sTmpPanelOption.timeRange.end;
                } else {
                    sEnd = moment(sTmpPanelOption.timeRange.end).unix() * 1000;
                    if (sEnd < 0 || isNaN(sEnd)) {
                        showTranslatedToast(Toast.error, t => t('panel-editor-ui.invalid-time.error'), { testId: 'dashboard-panel-editor-toast' });
                        return;
                    }
                }
                if (isValidJSON(JSON.stringify(sTmpPanelOption))) {
                    const sTempOption = { ...sTmpPanelOption, timeRange: { ...sTmpPanelOption.timeRange, start: sStart, end: sEnd } };
                    setAppliedPanelOption(sTempOption);
                    pSetModifyState({ id: PanelIdParser('undefined-' + sTmpPanelOption.id), state: true });
                }
            } else {
                setAppliedPanelOption(sPanelOption);
                const sTimeRange = aTime ?? pBoardInfo.dashboard.timeRange;
                const sTimeMinMax = { min: setUnitTime(sTimeRange.start), max: setUnitTime(sTimeRange.end) };
                setCreateModeTimeMinMax(sTimeMinMax);
                setIsPreview(() => true);
                pSetModifyState({ id: PanelIdParser('undefined-' + sTmpPanelOption.id), state: true });
            }
        } else {
            if (sTmpPanelOption.useCustomTime) {
                let sStart: any;
                let sEnd: any;
                if (typeof sTmpPanelOption.timeRange.start === 'string' && (sTmpPanelOption.timeRange.start.includes('now') || sTmpPanelOption.timeRange.start.includes('last'))) {
                    sStart = sTmpPanelOption.timeRange.start;
                } else {
                    sStart = moment(sTmpPanelOption.timeRange.start).unix() * 1000;
                    if (sStart < 0 || isNaN(sStart)) {
                        showTranslatedToast(Toast.error, t => t('panel-editor-ui.invalid-time.error'), { testId: 'dashboard-panel-editor-toast' });
                        return;
                    }
                }
                if (typeof sTmpPanelOption.timeRange.end === 'string' && (sTmpPanelOption.timeRange.end.includes('now') || sTmpPanelOption.timeRange.end.includes('last'))) {
                    sEnd = sTmpPanelOption.timeRange.end;
                } else {
                    sEnd = moment(sTmpPanelOption.timeRange.end).unix() * 1000;
                    if (sEnd < 0 || isNaN(sEnd)) {
                        showTranslatedToast(Toast.error, t => t('panel-editor-ui.invalid-time.error'), { testId: 'dashboard-panel-editor-toast' });
                        return;
                    }
                }
                if (isValidJSON(JSON.stringify(sTmpPanelOption))) {
                    const sTempOption = { ...sTmpPanelOption, timeRange: { ...sTmpPanelOption.timeRange, start: sStart, end: sEnd } };
                    setAppliedPanelOption(sTempOption);
                    pSetModifyState({ id: PanelIdParser('undefined-' + sTmpPanelOption.id), state: true });
                }
            } else {
                const sChartPanelList = pBoardInfo.dashboard.panels.filter(isBoardQueryPanel);
                if (isValidJSON(JSON.stringify(sTmpPanelOption))) {
                    setAppliedPanelOption(sTmpPanelOption);
                }
                if (pType === 'create' && (!pBoardTimeMinMax || sChartPanelList.length === 0)) {
                    const sTime = await getTimeMinMax(aTime ?? pBoardInfo.dashboard.timeRange, sTmpPanelOption);
                    if (!dialog.current()) return;
                    if (sChartPanelList.length === 0) {
                        setCreateModeTimeMinMax(sTime);
                        setIsPreview(() => true);
                    }
                } else if (pType === 'edit') {
                    const bounds = await getTimeMinMax(pBoardInfo.dashboard.timeRange, sTmpPanelOption);
                    if (!dialog.current()) return;
                    setCreateModeTimeMinMax(bounds);
                    setIsPreview(() => true);
                }
                pSetModifyState({ id: PanelIdParser('undefined-' + sTmpPanelOption.id), state: true });
            }
        }
    };
    const defaultMinMax = () => {
        const sNowTime = moment().unix() * 1000;
        const sNowTimeMinMax = { min: moment(sNowTime).subtract(1, 'h').unix() * 1000, max: sNowTime };
        setCreateModeTimeMinMax(() => sNowTimeMinMax);
        return sNowTimeMinMax;
    };
    const getTimeMinMax = async (aTimeRange: any, aTargetPanel?: any) => {
        const sTargetPanel = getPanelTimeMinMaxTarget(aTargetPanel ?? sPanelOption, pBoardInfo?.dashboard?.panels ?? [], pPanelId);
        const sTargetTag = sTargetPanel?.blockList?.length > 0 ? sTargetPanel.blockList[0] : { tag: '', table: '', filter: [], useCustom: false };
        const sIsTagName = sTargetTag.tag && sTargetTag.tag !== '';
        const sIsCreateModeFirstPanel =
            pType === 'create' &&
            pBoardInfo.dashboard.panels.filter(isBoardQueryPanel).length === pBoardInfo?.dashboard?.panels?.length &&
            pBoardInfo.dashboard.panels.filter(isBoardQueryPanel).length <= 0;
        const sCustomTag = sIsTagName && pickBlockNameFilterValue(sTargetTag);
        if (shouldFetchBlockTimeMinMax(sTargetTag, sCustomTag) || sIsCreateModeFirstPanel) {
            const sIsTableScanTimeMinMax = isTableScanTimeMinMaxTarget(sTargetTag);
            if (sTargetTag?.customTable || (!sIsTableScanTimeMinMax && (sTargetTag?.tag?.match(VARIABLE_REGEX) || !sTargetTag?.tag))) return pBoardTimeMinMax ? pBoardTimeMinMax : defaultMinMax();
            const sSvrResult = await fetchBlockTimeMinMax(sTargetTag, sCustomTag);
            if (!dialog.current()) return;
            if (sSvrResult?.[0]?.[0] == null) return pBoardTimeMinMax ? pBoardTimeMinMax : defaultMinMax();
            const sSvrMinMax = convertDashboardMinMaxRows(sSvrResult, sTargetTag);
            if (!sSvrMinMax) return pBoardTimeMinMax ? pBoardTimeMinMax : defaultMinMax();
            const sTimeMinMax = timeMinMaxConverter(aTimeRange.start, aTimeRange.end, sSvrMinMax);
            setCreateModeTimeMinMax(() => sTimeMinMax);
            return sTimeMinMax;
        } else {
            return pBoardTimeMinMax ? pBoardTimeMinMax : defaultMinMax();
        }
    };
    const getTables = async (aStatus: boolean) => {
        if (!dialog.current()) return;
        const sResult: any = await getTableList().catch(() => undefined);
        if (!dialog.current()) return;
        let tables: any[] = [];
        if (sResult?.success) {
            // Filter bare names before parseDashboardTables qualifies them.
            tables = sResult.data.rows.filter((row: any) => isDashboardSelectableTable(getTableType(row[4]), row[3]));
            setTableList(parseDashboardTables({ columns: sResult.data.columns, rows: tables }));
        }
        if (!aStatus || pType !== 'create') return;
        const sorted = [...tables].sort((a, b) =>
            TableTypeOrderList.indexOf(getTableType(a[4])) - TableTypeOrderList.indexOf(getTableType(b[4])));
        const first = sorted[0];
        const token = localStorage.getItem('accessToken');
        const user = token ? decodeJwt(token).sub : '';
        // Clone shared defaults before the draft can be frozen by Recoil on save.
        const option = {
            ...structuredClone(DefaultChartOption),
            id: generateUUID(),
            blockList: createDefaultTagTableOption(user, first, first ? getTableType(first[4]) : 'none', ''),
            chartOptions: structuredClone(getDefaultSeriesOption(DefaultChartOption.type)),
        };
        setPanelOption(option);
        setAppliedPanelOption(structuredClone(option));
    };
    const handleClose = () => {
        const current = dialog.current();
        if (!current) return;
        dialog.dismiss();
        pSetType(undefined);
        pSetCreateModal(false);
        if (current.path === '') pSetIsSaveModal(true);
    };
    const handleDiscard = () => {
        if (!dialog.current()) return;
        dialog.dismiss();
        pSetType(undefined);
        pSetCreateModal(false);
    };
    const handleTimeRange = () => {
        setRangeModal(true);
    };
    const init = useLatest(async () => {
        if (savedPanel) {
            setPanelOption(JSON.parse(JSON.stringify(savedPanel)));
            setAppliedPanelOption(JSON.parse(JSON.stringify(savedPanel)));
            if (savedPanel.type !== 'Extension') setCreateModeTimeMinMax(await getTimeMinMax(pBoardInfo.dashboard.timeRange, savedPanel));
        }
        await getTables(pType === 'create');
    });
    const handlePreviewText = () => {
        if (JSON.stringify(sPanelOption) !== JSON.stringify(sAppliedPanelOption)) return t('panel-editor-ui.apply.label');
        return t('panel-editor-ui.refresh.label');
    };

    useEffect(() => {
        void init.current();
    }, [init]);
    const applyBoardTime = useLatest(() => {
        if (sTableList.length > 0 && JSON.stringify(sBoardTimeRange) !== JSON.stringify(pBoardInfo?.dashboard?.timeRange)) {
            setBoardTimeRange(() => pBoardInfo?.dashboard?.timeRange);
            void applyPanel(pBoardInfo?.dashboard?.timeRange);
        }
    });
    useEffect(() => {
        applyBoardTime.current();
    }, [pBoardInfo?.dashboard?.timeRange, applyBoardTime]);

    // Settings keep their Apply/validation cycle; host panel metadata reflects live in extension preview.
    const previewPanel = isExtension && sAppliedPanelOption.type === 'Extension'
        ? { ...sAppliedPanelOption, title: sPanelOption.title, theme: sPanelOption.theme, childBoard: sPanelOption.childBoard }
        : sAppliedPanelOption;

    // The edited panel has a single base x-axis: distance (numeric) or time. The header range chip
    // and the range modal both follow that kind, so a distance panel shows/edits the distance range.
    const sIsDistancePanel = isNumericBaseTimeBlock(sPanelOption?.blockList?.[0]);

    return (
        <BoardRangeProvider boardRange={pBoardTimeMinMax}>
        <Page style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', zIndex: 9999 }} data-testid="dashboard-panel-editor">
            <Page.Header>
                <Page.DpRow>
                    <Button variant="ghost" size="icon" icon={<IoArrowBackOutline size={16} />} onClick={handleDiscard} data-testid="back" />
                    {t(pType === 'edit' ? 'panel-editor.header.title' : 'panel-editor-ui.create-panel.label')}
                </Page.DpRow>
                <Page.DpRow>
                    <RangeChips
                        pBoardInfo={pBoardInfo}
                        pOnlyAxis={sIsDistancePanel ? 'DIST' : 'TIME'}
                        pOnShiftTime={pMoveTimeRange}
                        pOnShiftDist={pMoveDistanceRange}
                        pOnEditTime={handleTimeRange}
                        pOnEditDist={handleTimeRange}
                    />
                    <Page.Divi direction={'vertical'} />
                    <Page.DpRow>
                        <Page.TextButton pText={t('panel-editor-ui.discard.label')} pType="DELETE" pCallback={handleDiscard} pWidth="75px" mb="0px" mr="4px" data-testid="discard" />
                        <Page.TextButton pText={handlePreviewText()} pType="STATUS" pCallback={() => applyPanel()} pWidth="75px" mb="0px" mr="4px" data-testid="apply" />
                        <Page.TextButton pText={t('panel-editor-ui.save.label')} pType="CREATE" pCallback={pType === 'create' ? () => addPanel() : () => editPanel()} pWidth="65px" mb="0px" mr="4px" data-testid="save" />
                    </Page.DpRow>
                </Page.DpRow>
            </Page.Header>
            <Page.Body>
                <SplitPane
                    className="split-side"
                    split="vertical"
                    onDragEnd={() => setInsetDraging(false)}
                    onDragStart={() => setInsetDraging(true)}
                    sizes={sSideSizes}
                    onChange={setSideSizes}
                >
                    <Pane maxSize="80%" minSize="500px" boundaryName="panel-editor:main">
                        <SplitPane
                            onDragEnd={() => setInsetDraging(false)}
                            onDragStart={() => setInsetDraging(true)}
                            className="split-bottom"
                            split="horizontal"
                            sizes={sBottomSizes}
                            onChange={setBottomSizes}
                        >
                            <Pane minSize="20%" boundaryName="panel-editor:preview">
                                {sAppliedPanelOption.id && (
                                    // The preview renders the same options as the board panel, so a panel that fails
                                    // to render fails here too. Kept apart from the settings below it, which are how
                                    // that panel gets fixed; the next Apply tries the preview again.
                                    <ErrorBoundary name={`dsh-panel-preview:${sAppliedPanelOption.id}`} variant="unit" resetKeys={[sAppliedPanelOption]}>
                                        <CreatePanelBody
                                            isActiveTab={isActiveTab}
                                            pLoopMode={pLoopMode}
                                            pBoardInfo={pBoardInfo}
                                            pType={pType}
                                            pInsetDraging={sInsetDraging}
                                            pPanelInfo={previewPanel}
                                            pModifyState={pModifyState}
                                            pSetModifyState={pSetModifyState}
                                            pBoardTimeMinMax={(pType === 'create' && !pBoardTimeMinMax) || sIsPreview ? sCreateModeTimeMinMax : pBoardTimeMinMax}
                                        />
                                    </ErrorBoundary>
                                )}
                            </Pane>
                            <Pane minSize="10%" boundaryName="panel-editor:series">
                                {isExtension ? extension.render('Editor') : sPanelOption.id && (
                                    <CreatePanelFooter
                                        pType={pType}
                                        pVariables={pBoardInfo?.dashboard?.variables ?? []}
                                        pGetTables={getTables}
                                        pTableList={sTableList}
                                        pPanelOption={sPanelOption}
                                        pSetPanelOption={setPanelOption}
                                        pMissingTagBlockId={sMissingTagBlockId}
                                    />
                                )}
                            </Pane>
                        </SplitPane>
                    </Pane>
                    <Pane boundaryName="panel-editor:options">{sPanelOption.id && <CreatePanelRight pType={pType} pPanelOption={sPanelOption} pSetPanelOption={setPanelOption} onSelectExtension={extension.select} extensionOptions={isExtension && extension.render('Options')} />}</Pane>
                </SplitPane>
            </Page.Body>
        </Page>
        {sRangeModal && (
            <TimeRangeModal
                ownerTabId={dialog.ownerTabId}
                pUseRecoil={true}
                pType={'dashboard'}
                pLockTab={sIsDistancePanel ? 'distance' : 'time'}
                // The panel being edited is the extent the slider has to span — it may not be the
                // board's first distance panel, and a panel being created is not on the board yet.
                pSaveCallback={pOnSaveTimeRange}
                pBoundsBlock={sPanelOption?.blockList?.[0]}
                pSetTimeRangeModal={setRangeModal}
            />
        )}
        </BoardRangeProvider>
    );
};
export default CreatePanel;
