import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { IoArrowBackOutline } from '@/assets/icons/Icon';
import { SplitPane, Pane, Page, Button, ErrorBoundary } from '@/design-system/components';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { commitPanel, useEditorDraftSession, type Ticket } from './editorSession';
import { editorFor } from './editorDefinition';
import CreatePanelBody from './CreatePanelBody';
import CreatePanelFooter from './CreatePanelFooter';
import CreatePanelRight from './CreatePanelRight';
import { docLinkOf } from '@/components/screens/library/docTab';
import { useSelectedTabId, useTabDialog } from '@/features/tabs/runtime';
import { createDefaultTagTableOption, getChartDefaultWidthSize, getTableType, PanelIdParser, setUnitTime } from '@/utils/dashboardUtil';
import { TableTypeOrderList } from '@/components/side/DBExplorer/utils';
import { getTableList } from '@/api/repository/api';
import { useBoardFileSave } from '@/hooks/useBoardFileSave';
import { decodeJwt, generateUUID, isValidJSON, parseDashboardTables } from '@/utils';
import { DefaultChartOption, getDefaultSeriesOption } from '@/utils/eChartHelper';
import { fetchBlockBaseMinMax } from '@/dashboardRuntime/dashboardBaseMinMax';
import { isRelativeRangeEdge, timeMinMaxConverter, usesDataTimeRange } from '@/utils/bgnEndTimeRange';
import moment from 'moment';
import { boardTimeSourceChanged, isBoardQueryPanel, getPanelTimeMinMaxTarget, pickBoardTimeMinMaxPanel } from '@/utils/dashboardTimeMinMax';
import { isDashboardSelectableTable } from '@/utils/dashboardTableKind';
import { panelSpec } from '@/utils/dashboardTypes/panelSpecs';
import { panelDistanceBlock } from '@/utils/dashboardExport';
import { Toast } from '@/design-system/components';
import { upgradeDashboardPanel } from '@/utils/version/utils';
import { useExtensionPanelDraft } from '../extensions/useExtensionPanelDraft';
import type en from '@/i18n/locales/en.json';
import { getFirstMissingTagSelectionBlockId, getPanelEditorIssue, type PanelEditorIssue } from './validation';
import TimeRangeModal from '@/components/modal/TimeRangeModal';
import { useLatest } from '../useLatest';
import RangeChips from '../RangeChips';
import { BoardRangeProvider } from '../extensions/BoardTimeGroups';
import { BoardSyncContext } from '@/dashboardRuntime/boardContext';

type EditorSection = 'panel-block' | 'panel-editor-ui' | 'range-editor';
type EditorKey = { [S in EditorSection]: `${S}.${keyof (typeof en)[S] & string}.error` }[EditorSection];
const issueKeys = {
    'tag-required': 'panel-block.tag-required.error',
    'missing-time': 'panel-editor-ui.missing-time.error',
    'missing-value': 'panel-editor-ui.missing-value.error',
    'start-before-end': 'range-editor.start-before-end.error',
} satisfies Record<PanelEditorIssue['code'], EditorKey>;

// A Date truncates fractional milliseconds that the saved TQL query uses.
const tqlPreviewTime = (value: string | number) =>
    typeof value === 'number' && Number.isFinite(value) ? value : moment(value).valueOf();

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
    onDistanceCommit,
    pSetIsSaveModal,
    pHandleSave,
    pBoardTimeMinMax,
    pChartVariableId,
    pOnTimeSourceChange,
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
    pMoveDistanceRange: (dir: 'l' | 'r', readDraft?: () => any) => void;
    onDistanceCommit?: () => void;
    pOnSaveTimeRange: (start: number | string, end: number | string) => void;
    pSetIsSaveModal: any;
    /** Saves the dashboard where it is kept. */
    pHandleSave?: () => void;
    pBoardTimeMinMax: any;
    pChartVariableId: string;
    pOnTimeSourceChange: (panels: any[]) => Promise<boolean>;
}) => {
    const { t } = useTranslation();
    const variableKeys = pBoardInfo?.dashboard?.variables?.map((item: any) => item.key);
    const [sSideSizes, setSideSizes] = useState<any>(['75%', '25%']);
    const [sBottomSizes, setBottomSizes] = useState<any>(['50%', '50%']);
    const [sInsetDraging, setInsetDraging] = useState(false);
    const [sAppliedPanelOption, setAppliedPanelOption] = useState<any>({});
    const [catalog, setCatalog] = useState<Parameters<typeof useEditorDraftSession>[1]>({ status: 'loading', tables: [] });
    const tableRequest = useRef(0);
    const sTableList = catalog.tables;
    const dialog = useTabDialog(pBoardInfo.id, false, true);
    const session = useEditorDraftSession(dialog, catalog);
    const { panel: sPanelOption, keys } = session.rows;
    const setPanelOption = session.edit;
    const blockSubmit = !session.ready() && !keys.some(key => key.conversion === 'editing');
    const editor = editorFor(sPanelOption.type);
    const retryTables = editor.validateBlocks && (catalog.status === 'failed' ||
        keys.some(key => key.conversion === 'failed' || (!sTableList.length && key.columns === null)));
    const isActiveTab = useSelectedTabId() === dialog.ownerTabId;
    const saveBoard = useBoardFileSave({ onSaveFailed: () => showTranslatedToast(Toast.error, t => t('markdown-copy.save-failed.error')) });
    const [sCreateModeTimeMinMax, setCreateModeTimeMinMax] = useState<any>(undefined);
    const [sIsPreview, setIsPreview] = useState<boolean>(false);
    const [sBoardTimeRange, setBoardTimeRange] = useState<any>(undefined);
    const [sMissingTagBlockId, setMissingTagBlockId] = useState<string | number | null>(null);
    const [sRangeModal, setRangeModal] = useState(false);

    const savedPanel = pType === 'edit' && Array.isArray(pBoardInfo.dashboard.panels) ? pBoardInfo.dashboard.panels.find((item: any) => item?.id === pPanelId) : undefined;
    const extension = useExtensionPanelDraft(sPanelOption, pBoardInfo, savedPanel, session, pType === 'edit');
    const isExtension = editor.editor === 'module';

    // Show newly selected extension defaults immediately in preview when they pass validation; later settings edits still go through Apply/Save validation.
    const initialPreview = isExtension && extension.canPreview && (
        editorFor(sAppliedPanelOption.type).editor !== 'module' ||
        sAppliedPanelOption.extension?.installName !== sPanelOption.extension?.installName ||
        sAppliedPanelOption.extension?.typeId !== sPanelOption.extension?.typeId
    ) ? extension.panel : null;
    useLayoutEffect(() => {
        if (initialPreview) { session.cancelRequests(); setAppliedPanelOption(initialPreview); }
    }, [initialPreview, session]);

    function validateDraft() {
        if (!dialog.isOpen() || !dialog.read(true)) return false;
        if (!session.ready()) {
            keys.filter(key => key.conversion === 'editing').forEach(session.commitTable);
            return false;
        }
        return isExtension ? extension.validate() : validatePanel(sPanelOption);
    }

    function savePanel(panel: any) {
        const current = dialog.current();
        if (!current) return;
        const result = commitPanel(dialog, panel, pType === 'edit' ? pPanelId : undefined, extension.commitSyncGroups);
        if (result.status === 'sync-conflict') {
            showTranslatedToast(Toast.error, t => t('panel-editor-ui.sync-conflict.error'), { testId: 'dashboard-panel-editor-toast' });
            return;
        }
        if (result.status !== 'committed') return;
        if (result.nextBoard.path && dialog.current()) void saveBoard(result.nextBoard);
        // a document of My workspace is on no file, and is saved as its next version
        else if (docLinkOf(result.nextBoard) && dialog.current()) pHandleSave?.();
        return { previous: current.dashboard.panels, panels: result.nextBoard.dashboard.panels };
    }

    const addPanel = () => {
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
        const width = getChartDefaultWidthSize(sPanelOption.type, !!sPanelOption.chartOptions?.isPolar);
        const sTmpPanelInfo = upgradeDashboardPanel(checkXAxisInterval({ ...sPanelOption, w: width }));
        const saved = savePanel(sTmpPanelInfo);
        if (!saved) return;

        if (pickBoardTimeMinMaxPanel(saved.panels, variableKeys)?.id === sTmpPanelInfo.id) void pOnTimeSourceChange(saved.panels);
        pSetModifyState({ id: PanelIdParser(pChartVariableId + '-' + sTmpPanelInfo.id), state: true });
        handleClose();
    };
    // Edit
    const editPanel = () => {
        if (!validateDraft()) return;
        const saved = savePanel(isExtension ? extension.panel : upgradeDashboardPanel(checkXAxisInterval(sPanelOption)));
        if (!saved) return;
        // The board owns the new time lookup. Dismiss the committed draft
        // synchronously so the user cannot keep editing a discarded copy.
        if (boardTimeSourceChanged(saved.previous, saved.panels, pBoardInfo.dashboard.timeRange, variableKeys)) {
            void pOnTimeSourceChange(saved.panels);
        }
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
        if (panelSpec(aPanelInfo.type)?.blocks === true && Array.isArray(aPanelInfo.transformBlockList)) {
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
        const issue = getPanelEditorIssue(aPanelInfo, keys);
        setMissingTagBlockId(issue?.code === 'tag-required' ? issue.params.blockId : null);
        if (!issue) return true;
        showTranslatedToast(Toast.error, t => t(issueKeys[issue.code]), { testId: 'dashboard-panel-editor-toast' });
        return false;
    };

    useEffect(() => {
        if (sMissingTagBlockId == null) return;
        if (getFirstMissingTagSelectionBlockId(sPanelOption, keys) !== sMissingTagBlockId) {
            setMissingTagBlockId(null);
        }
    }, [sMissingTagBlockId, sPanelOption, keys]);
    // Preview
    const applyPanel = async (aTime?: any) => {
        if (!validateDraft()) return;
        if (isExtension) {
            setAppliedPanelOption(extension.panel);
            return;
        }

        const sTmpPanelOption = upgradeDashboardPanel(checkXAxisInterval(sPanelOption));

        const ticket = session.ticket();
        if (editor.editor === 'query') {
            if (sTmpPanelOption.useCustomTime) {
                let sStart: any;
                let sEnd: any;
                if (isRelativeRangeEdge(sTmpPanelOption.timeRange.start)) {
                    sStart = sTmpPanelOption.timeRange.start;
                } else {
                    sStart = tqlPreviewTime(sTmpPanelOption.timeRange.start);
                    if (sStart < 0 || isNaN(sStart)) {
                        showTranslatedToast(Toast.error, t => t('panel-editor-ui.invalid-time.error'), { testId: 'dashboard-panel-editor-toast' });
                        return;
                    }
                }
                if (isRelativeRangeEdge(sTmpPanelOption.timeRange.end)) {
                    sEnd = sTmpPanelOption.timeRange.end;
                } else {
                    sEnd = tqlPreviewTime(sTmpPanelOption.timeRange.end);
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
                if (pType === 'create' && (!pBoardTimeMinMax || sChartPanelList.length === 0)) {
                    const sTime = await getTimeMinMax(aTime ?? pBoardInfo.dashboard.timeRange, sTmpPanelOption, ticket);
                    if (!session.current(ticket)) return;
                    if (sChartPanelList.length === 0) {
                        setCreateModeTimeMinMax(sTime);
                        setIsPreview(() => true);
                    }
                } else if (pType === 'edit') {
                    const bounds = await getTimeMinMax(pBoardInfo.dashboard.timeRange, sTmpPanelOption, ticket);
                    if (!session.current(ticket)) return;
                    setCreateModeTimeMinMax(bounds);
                    setIsPreview(() => true);
                }
                if (isValidJSON(JSON.stringify(sTmpPanelOption))) {
                    setAppliedPanelOption(sTmpPanelOption);
                }
                pSetModifyState({ id: PanelIdParser('undefined-' + sTmpPanelOption.id), state: true });
            }
        }
    };
    const defaultMinMax = () => {
        const sNowTime = moment().unix() * 1000;
        const sNowTimeMinMax = { min: moment(sNowTime).subtract(1, 'h').unix() * 1000, max: sNowTime };
        return sNowTimeMinMax;
    };
    const getTimeMinMax = async (aTimeRange: any, aTargetPanel: any, ticket: Ticket) => {
        const draft = aTargetPanel ?? sPanelOption;
        const sTargetPanel = getPanelTimeMinMaxTarget(draft, pBoardInfo?.dashboard?.panels ?? [], pPanelId, variableKeys);
        const fallback = () => {
            // When the draft dropped its old source, the stored board bounds still
            // describe that source. Match the board's wall-clock fallback instead.
            if (draft.blockList?.length && sTargetPanel !== draft) {
                const now = defaultMinMax();
                return timeMinMaxConverter(aTimeRange.start, aTimeRange.end, now) ?? pBoardTimeMinMax ?? now;
            }
            return pBoardTimeMinMax ?? defaultMinMax();
        };
        if (!usesDataTimeRange(aTimeRange)) return timeMinMaxConverter(aTimeRange.start, aTimeRange.end) ?? fallback();
        const bounds = await fetchBlockBaseMinMax(sTargetPanel?.blockList?.[0], variableKeys);
        if (!session.current(ticket)) return;
        if (!bounds) return fallback();
        const preview = timeMinMaxConverter(aTimeRange.start, aTimeRange.end, bounds);
        return preview;
    };
    const getTables = async (aStatus: boolean) => {
        if (!dialog.current()) return;
        const request = ++tableRequest.current;
        const sResult: any = await getTableList().catch(() => undefined);
        if (!dialog.current() || request !== tableRequest.current) return;
        let tables: any[] = [];
        if (sResult?.success && !(sResult.status >= 400) && Array.isArray(sResult.data?.rows)) {
            // Filter bare names before parseDashboardTables qualifies them.
            tables = sResult.data.rows.filter((row: any) => isDashboardSelectableTable(getTableType(row[4]), row[3]));
            setCatalog({ status: 'ready', tables: parseDashboardTables({ columns: sResult.data.columns, rows: tables }) });
            if (!aStatus) session.dispatch({ type: 'retry' });
        } else setCatalog(previous => ({ ...previous, status: 'failed' }));
        if (!aStatus || pType !== 'create' || session.rows.panel.id) return;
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
        session.sync(option);
        setAppliedPanelOption({ ...structuredClone(option), blockList: [] });
    };
    const handleClose = () => {
        const current = dialog.current();
        if (!current) return;
        session.advance();
        dialog.dismiss();
        pSetType(undefined);
        pSetCreateModal(false);
        if (current.path === '' && !docLinkOf(current)) pSetIsSaveModal(true);
    };
    const handleDiscard = () => {
        if (!dialog.current()) return;
        session.advance();
        dialog.dismiss();
        pSetType(undefined);
        pSetCreateModal(false);
    };
    const handleTimeRange = () => {
        setRangeModal(true);
    };
    const init = useLatest(async () => {
        if (savedPanel) {
            // The initial preview already uses the board bounds. Apply resolves
            // the draft's own bounds when it switches to preview mode.
            session.sync(JSON.parse(JSON.stringify(savedPanel)));
            setAppliedPanelOption(JSON.parse(JSON.stringify(savedPanel)));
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
        // Extension previews receive time through BoardRangeProvider, independently of draft settings.
        if (!isExtension && session.ready() && sTableList.length > 0 && JSON.stringify(sBoardTimeRange) !== JSON.stringify(pBoardInfo?.dashboard?.timeRange)) {
            setBoardTimeRange(() => pBoardInfo?.dashboard?.timeRange);
            void applyPanel(pBoardInfo?.dashboard?.timeRange);
        }
    });
    useEffect(() => {
        applyBoardTime.current();
    }, [pBoardInfo?.dashboard?.timeRange, applyBoardTime]);

    // Settings keep their Apply/validation cycle; host panel metadata reflects live in extension preview.
    const previewPanel = isExtension && editorFor(sAppliedPanelOption.type).editor === 'module'
        ? { ...sAppliedPanelOption, title: sPanelOption.title, theme: sPanelOption.theme, childBoard: sPanelOption.childBoard }
        : sAppliedPanelOption;

    // The edited panel has a single base x-axis: distance (numeric) or time. The header range chip
    // and the range modal both follow that kind, so a distance panel shows/edits the distance range.
    const sIsDistancePanel = !!panelDistanceBlock(sPanelOption, pBoardInfo?.dashboard?.variables);

    return (
        <BoardRangeProvider boardRange={pBoardTimeMinMax}>
        <Page style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', zIndex: 9999 }} data-testid="dashboard-panel-editor">
            <Page.Header>
                <Page.DpRow>
                    <Button variant="ghost" size="icon" icon={<IoArrowBackOutline size={16} />} onClick={handleDiscard} data-testid="back" />
                    {t(pType === 'edit' ? 'panel-editor.header.title' : 'panel-editor-ui.create-panel.label')}
                </Page.DpRow>
                <Page.DpRow>
                    {retryTables && (
                        <Page.DpRow>
                            <span role="alert">{t(catalog.status === 'failed' ? 'series-editor.table-list-failed.error' : 'db-tree.load-columns-error.error')}</span>
                            <Button size="side" variant="ghost" onClick={() => void getTables(false)} data-testid="retry-table-conversion">
                                {t('extension-ui.retry.label')}
                            </Button>
                        </Page.DpRow>
                    )}
                    <RangeChips
                        pBoardInfo={pBoardInfo}
                        pOnlyAxis={sIsDistancePanel ? 'DIST' : 'TIME'}
                        pOnShiftTime={pMoveTimeRange}
                        pOnShiftDist={dir => {
                            const epoch = session.epoch;
                            return pMoveDistanceRange(dir, () => session.alive(epoch) ? session.rows.panel.blockList?.[0] : undefined);
                        }}
                        pOnEditTime={handleTimeRange}
                        pOnEditDist={handleTimeRange}
                    />
                    <Page.Divi direction={'vertical'} />
                    <Page.DpRow>
                        <Page.TextButton pText={t('panel-editor-ui.discard.label')} pType="DELETE" pCallback={handleDiscard} pWidth="75px" mb="0px" mr="4px" data-testid="discard" />
                        <Page.TextButton pText={handlePreviewText()} pType="STATUS" pIsDisable={blockSubmit} pCallback={() => applyPanel()} pWidth="75px" mb="0px" mr="4px" data-testid="apply" />
                        <Page.TextButton pText={t('panel-editor-ui.save.label')} pType="CREATE" pIsDisable={blockSubmit} pCallback={pType === 'create' ? () => addPanel() : () => editPanel()} pWidth="65px" mb="0px" mr="4px" data-testid="save" />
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
                                        <BoardSyncContext.Provider value={extension.previewSync}>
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
                                        </BoardSyncContext.Provider>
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
                                        session={session}
                                        pMissingTagBlockId={sMissingTagBlockId}
                                    />
                                )}
                            </Pane>
                        </SplitPane>
                    </Pane>
                    <Pane boundaryName="panel-editor:options">{sPanelOption.id && <CreatePanelRight session={session} pType={pType} pPanelOption={sPanelOption} pSetPanelOption={setPanelOption} onSelectExtension={extension.select} extensionOptions={isExtension && extension.render('Options')} />}</Pane>
                </SplitPane>
            </Page.Body>
        </Page>
        {sRangeModal && (
            <TimeRangeModal
                ownerTabId={dialog.ownerTabId}
                pUseRecoil={true}
                pType={'dashboard'}
                pLockTab={sIsDistancePanel ? 'distance' : 'time'}
                pSaveCallback={pOnSaveTimeRange}
                onDistanceCommit={onDistanceCommit}
                // The modal resolves the draft itself. Passing an expanded block would expand it twice.
                pBoundsBlock={sPanelOption.blockList?.[0]}
                pSetTimeRangeModal={setRangeModal}
            />
        )}
        </BoardRangeProvider>
    );
};
export default CreatePanel;
