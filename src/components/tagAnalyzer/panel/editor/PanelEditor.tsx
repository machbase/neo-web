import type en from '@/i18n/locales/en.json';
import type { RangeState } from '../rangeControl/rangeControlModel';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Button,
    Page,
} from '@/design-system/components';
import EditorAxesTab from './tabs/EditorAxesTab';
import EditorDataSettingTab from './tabs/EditorDataSettingTab';
import EditorDataTab from './tabs/EditorDataTab';
import EditorDisplayTab from './tabs/EditorDisplayTab';
import EditorGeneralTab from './tabs/EditorGeneralTab';
import EditorRangeTab from './tabs/EditorRangeTab';
import styles from './PanelEditor.module.scss';
import { areConfiguredPanelRangesEqual, type PanelInfo } from '../panelModel';
import { getSeriesListAxisKind } from '../../seriesModel';
import type { RollupTableMap } from '../../api/rollupMetadata';
import { type AxisKind, type AxisRange, type RangeExpressionInput } from '../../rangeExpression/rangeModel';
import { isSameRange } from '../../rangeExpression/rangeArithmetic';
import { formatChartRangeEdge } from '../../rangeExpression/rangeInput';

import { PANEL_EDITOR_TABS, validatePanelEditorDraft, type PanelEditorTab } from './editorValidation';
import { Inline, Stack, Text } from '../../ui/Presentation';

export default function PanelEditor({
    pOnApplyEditorConfig,
    pOnClose,
    pIsClosing = false,
    pPanelInfo,
    pHasUnsavedBoardChanges,
    pMainRange,
    pDataRange,
    pNavigatorRange = pDataRange,
    pRangeOrigin = 'configured',
    pPreviewEditorRange,
    pRollupTableList,
}: {
    pOnApplyEditorConfig: (editorConfig: PanelInfo) => void;
    pOnClose: () => void;
    pIsClosing?: boolean;
    pPanelInfo: PanelInfo;
    pHasUnsavedBoardChanges: boolean;
    pMainRange: AxisRange;
    pDataRange: AxisRange;
    pNavigatorRange?: AxisRange;
    pRangeOrigin?: 'configured' | 'chart';
    pPreviewEditorRange?: (config: PanelInfo) => RangeState | undefined;
    pRollupTableList: RollupTableMap;
}) {
    const { t } = useTranslation();
    const sOriginalAxisKind = getSeriesListAxisKind(pPanelInfo.query.tagSet);
    const chartRange = { mainRange: pMainRange, navigatorRange: pNavigatorRange };
    const [sObservedChartRange, setObservedChartRange] = useState(chartRange);
    const [sSelectedTab, setSelectedTab] = useState<PanelEditorTab>('General');
    const [sEditorDraft, setEditorDraft] = useState(() =>
        pRangeOrigin === 'chart'
            ? withChartRanges(createEditorDraft(pPanelInfo), sOriginalAxisKind, chartRange)
            : createEditorDraft(pPanelInfo),
    );
    const [sAppliedEditorConfigKey, setAppliedEditorConfigKey] = useState<string | undefined>(() =>
        pRangeOrigin === 'chart' ? undefined : createEditorChangeKey(pPanelInfo),
    );
    const [sAutoNavigatorInput, setAutoNavigatorInput] = useState<RangeExpressionInput | undefined>();
    const [sSyncedPanelInfo, setSyncedPanelInfo] = useState(pPanelInfo);
    if (sSyncedPanelInfo !== pPanelInfo) {
        setSyncedPanelInfo(pPanelInfo);
        // The panel header edits the title and mode while the editor is open; keep those newer
        // values in the fields the draft has not changed, so Apply does not undo them.
        const sNextDraft = withHeaderChanges(sEditorDraft, sSyncedPanelInfo, pPanelInfo);
        if (sNextDraft !== sEditorDraft) {
            setEditorDraft(sNextDraft);
            if (sAppliedEditorConfigKey === createEditorChangeKey(createEditorConfig(sSyncedPanelInfo, sEditorDraft))) {
                setAppliedEditorConfigKey(createEditorChangeKey(createEditorConfig(pPanelInfo, sNextDraft)));
            }
        }
    }
    if (
        !isSameRange(sObservedChartRange.mainRange, pMainRange) ||
        !isSameRange(sObservedChartRange.navigatorRange, pNavigatorRange)
    ) {
        setObservedChartRange(chartRange);
        // Chart interactions replace range edits; an Apply response preserves the newer draft.
        if (pRangeOrigin === 'chart') {
            setEditorDraft((draft) => withChartRanges(draft, sOriginalAxisKind, chartRange));
            // Saved settings no longer describe the visible range, even when Reset restores their inputs.
            setAppliedEditorConfigKey(undefined);
        }
    }
    const {
        title: sTitleDraft,
        mode: sModeDraft,
        query: sQueryDraft,
        display: sDisplayDraft,
        time: sTimeDraft,
    } = sEditorDraft;
    const sEditorConfig = useMemo<PanelInfo>(
        () => createEditorConfig(pPanelInfo, sEditorDraft),
        [pPanelInfo, sEditorDraft],
    );
    const sEditorConfigKey = useMemo(
        () => createEditorChangeKey(sEditorConfig),
        [sEditorConfig],
    );
    const sAxisKind = getSeriesListAxisKind(
        sEditorConfig.query.tagSet,
    );
    const sTabIssues = validatePanelEditorDraft(sEditorConfig, {
        lockedAxisKind: sOriginalAxisKind,
        dataRange: pDataRange,
        mainRange: pMainRange,
        navigatorRange: pNavigatorRange,
        referenceTimeMs: Date.now(),
    });
    const sTabMessages = Object.fromEntries(PANEL_EDITOR_TABS.map((tab) => {
        const issue = sTabIssues[tab];
        const key: keyof (typeof en)['panel-editor']['validation'] | undefined = issue?.code;
        return [tab, key && t(`panel-editor.validation.${key}.error`)];
    })) as Record<PanelEditorTab, string | undefined>;
    const sRangeInput = sEditorConfig.time.rangeInput;
    const sInvalidTab = PANEL_EDITOR_TABS.find(
        (tab) => sTabMessages[tab] !== undefined,
    );
    const sValidationMessage = sInvalidTab
        ? sTabMessages[sInvalidTab]
        : undefined;
    const sHasEditorChanges = sEditorConfigKey !== sAppliedEditorConfigKey;
    const sCanApplyEditorChanges = sHasEditorChanges && !sInvalidTab;
    const applyEditorChanges = () => {
        if (!sCanApplyEditorChanges) {
            return;
        }

        const sConfiguredRangeIsUnchanged = areConfiguredPanelRangesEqual(sEditorConfig.time, pPanelInfo.time);
        pOnApplyEditorConfig({
            ...sEditorConfig,
            query: {
                ...sEditorConfig.query,
                tagSet: sEditorConfig.axes.rightY.enabled
                    ? sEditorConfig.query.tagSet
                    : sEditorConfig.query.tagSet.map((series) => ({
                          ...series,
                          useSecondaryAxis: false,
                      })),
            },
            time: {
                ...sEditorConfig.time,
                rangeInput: sRangeInput,
                lastViewedRange:
                    sEditorConfig.time.useLastViewedRange &&
                    sConfiguredRangeIsUnchanged
                        ? sEditorConfig.time.lastViewedRange
                        : undefined,
            },
        });
        setAppliedEditorConfigKey(sEditorConfigKey);
    };

    // Accepts an updater as well as a value: a tab whose change can arrive late (a debounced
    // color pick) must build on the latest draft, not the one it rendered with.
    function updateEditorDraft<K extends keyof PanelEditorDraft>(
        field: K,
    ): (
        value:
            | PanelEditorDraft[K]
            | ((previous: PanelEditorDraft[K]) => PanelEditorDraft[K]),
    ) => void {
        return (value) =>
            setEditorDraft((draft) => ({
                ...draft,
                [field]:
                    typeof value === 'function'
                        ? (value as (previous: PanelEditorDraft[K]) => PanelEditorDraft[K])(draft[field])
                        : value,
            }));
    }

    function updateTagSet(tagSet: PanelInfo['query']['tagSet']): void {
        setEditorDraft((draft) => ({
            ...draft,
            query: { ...draft.query, tagSet },
        }));
    }

    return (
        <div
            data-testid="editor"
            data-state={pIsClosing ? 'closing' : 'open'}
            className={styles.editor}
            {...(pIsClosing ? { inert: '' } : {})}
        >
            <Page className={styles.editorPage}>
                <Inline gap={12} justify="between" wrap className={styles.header}>
                    <Inline gap={12} className={styles.headerMain}>
                        <Text as="h3" variant="title" tone="default" className={styles.headerTitle}>{t('panel-editor.header.title')}</Text>
                        <Inline className={styles.tabContainer}>
                            <Page.TabList className={styles.tabList}>
                                {PANEL_EDITOR_TABS.map((item) => {
                                    const sTabIsInvalid =
                                        sTabMessages[item] !== undefined;
                                    const sTabLabel = t(`panel-editor.tabs.${item.toLowerCase().replace(' ', '-')}.label`);
                                    return (
                                        <Page.TabItem
                                            key={item}
                                            active={sSelectedTab === item}
                                            className={
                                                sTabIsInvalid
                                                    ? styles.invalidTab
                                                    : undefined
                                            }
                                            onClick={() => setSelectedTab(item)}
                                        >
                                            <button
                                                type="button"
                                                className={styles.tabButton}
                                                data-testid={`editor-tab-${item.toLowerCase().replace(' ', '-')}`}
                                                aria-pressed={
                                                    sSelectedTab === item
                                                }
                                                aria-invalid={
                                                    sTabIsInvalid
                                                        ? true
                                                        : undefined
                                                }
                                                aria-label={
                                                    sTabIsInvalid
                                                        ? t('panel-editor.invalid-tab.label', { name: sTabLabel })
                                                        : sTabLabel
                                                }
                                                title={
                                                    sTabIsInvalid
                                                        ? `${sTabLabel}: ${sTabMessages[item]}`
                                                        : undefined
                                                }
                                            >
                                                {sTabLabel}
                                            </button>
                                        </Page.TabItem>
                                    );
                                })}
                            </Page.TabList>
                        </Inline>
                    </Inline>
                    <Inline
                        title={
                            !sHasEditorChanges
                                ? t('panel-editor.no-changes.label')
                                : sValidationMessage
                        }
                        className={styles.actions}
                    >
                        <Text
                            as="div"
                            variant="caption"
                            tone="warning"
                            data-testid="editor-status"
                            className={[
                                styles.notAppliedMessage,
                                !sHasEditorChanges &&
                                    !pHasUnsavedBoardChanges &&
                                    styles.notAppliedMessageHidden,
                            ]
                                .filter(Boolean)
                                .join(' ')}
                        >
                            {sHasEditorChanges ? (
                                t('panel-editor.unapplied.label')
                            ) : (
                                <>
                                    {t('panel-editor.applied.success')}
                                    <br />
                                    {t('panel-editor.save.hint')}
                                </>
                            )}
                        </Text>
                        <Button
                            data-testid="editor-close"
                            variant="danger"
                            size="sm"
                            onClick={pOnClose}
                        >
                            {t('panel-editor.close.label')}
                        </Button>
                        <Button
                            data-testid="editor-apply"
                            variant="primary"
                            size="sm"
                            disabled={!sCanApplyEditorChanges}
                            onClick={applyEditorChanges}
                        >
                            {t('panel-editor.apply.label')}
                        </Button>
                    </Inline>
                </Inline>

                <Stack className={`${styles.content} ${sSelectedTab === 'Range' ? styles.rangeContent : ''}`}>
                    <EditorGeneralTab
                        pTitle={sTitleDraft}
                        pModeConfig={sModeDraft}
                        pDisplayConfig={sDisplayDraft}
                        pTimeConfig={sTimeDraft}
                        pOnChangeTitle={updateEditorDraft('title')}
                        pOnChangeModeConfig={updateEditorDraft('mode')}
                        pOnChangeDisplayConfig={updateEditorDraft('display')}
                        pOnChangeTimeConfig={updateEditorDraft('time')}
                        pIsActive={sSelectedTab === 'General'}
                    />
                    <EditorDataTab
                        pQueryDraft={sQueryDraft}
                        pRollupTableList={pRollupTableList}
                        pLockedAxisKind={sOriginalAxisKind}
                        pOnChangeQueryDraft={updateEditorDraft('query')}
                        pIsActive={sSelectedTab === 'Data'}
                    />
                    <EditorDataSettingTab
                        pDisplayConfig={sEditorConfig.display}
                        pAxisKind={sAxisKind}
                        pDataValidationMessage={sTabMessages.Data}
                        pOnChangeDisplayConfig={updateEditorDraft('display')}
                        pIsActive={sSelectedTab === 'Data Setting'}
                    />
                    <EditorAxesTab
                        pAxesConfig={sEditorConfig.axes}
                        pTagSet={sEditorConfig.query.tagSet}
                        pOnChangeAxesConfig={updateEditorDraft('axes')}
                        pOnChangeTagSet={updateTagSet}
                        pIsActive={sSelectedTab === 'Axes'}
                    />
                    <EditorDisplayTab
                        pDisplayConfig={sEditorConfig.display}
                        pOnChangeDisplayConfig={updateEditorDraft('display')}
                        pIsActive={sSelectedTab === 'Display'}
                    />
                    <EditorRangeTab
                        pTimeConfig={sEditorConfig.time}
                        pPreviewRange={pPreviewEditorRange?.(sEditorConfig)}
                        pAxisKind={sAxisKind}
                        pDataRange={pDataRange}
                        pMainRange={pMainRange}
                        pNavigatorRange={pNavigatorRange}
                        pDataValidationMessage={sTabMessages.Data}
                        pOnChangeTimeConfig={updateEditorDraft('time')}
                        pAutoNavigatorInput={sAutoNavigatorInput}
                        pOnAutoNavigatorInputChange={setAutoNavigatorInput}
                        pIsActive={sSelectedTab === 'Range'}
                    />
                </Stack>
            </Page>
        </div>
    );
}

// -------------------- Local --------------------

type PanelEditorDraft = Pick<
    PanelInfo,
    'title' | 'mode' | 'query' | 'axes' | 'display' | 'time'
>;

function createEditorDraft(config: PanelInfo): PanelEditorDraft {
    const { title, mode, query, axes, display, time } = config;
    return { title, mode, query, axes, display, time };
}

function createEditorConfig(panelInfo: PanelInfo, draft: PanelEditorDraft): PanelInfo {
    const sSeriesKeys = new Set(draft.query.tagSet.map((series) => series.key));
    return {
        ...panelInfo,
        ...draft,
        // Both series editors use the draft; keep the original annotations until Apply.
        annotations: panelInfo.annotations.filter((annotation) => sSeriesKeys.has(annotation.seriesKey)),
    };
}

function withHeaderChanges(draft: PanelEditorDraft, previous: PanelInfo, next: PanelInfo): PanelEditorDraft {
    const sTitle = draft.title === previous.title ? next.title : draft.title;
    const sModeEntries = (Object.keys(draft.mode) as (keyof PanelInfo['mode'])[]).filter(
        (key) => draft.mode[key] === previous.mode[key] && next.mode[key] !== previous.mode[key],
    );
    if (sTitle === draft.title && sModeEntries.length === 0) return draft;
    const sMode = { ...draft.mode };
    sModeEntries.forEach((key) => {
        sMode[key] = next.mode[key];
    });
    return { ...draft, title: sTitle, mode: sModeEntries.length ? sMode : draft.mode };
}

function withChartRanges(draft: PanelEditorDraft, axisKind: AxisKind | undefined, range: RangeState): PanelEditorDraft {
    if (!axisKind) return draft;
    const toInput = (value: AxisRange, previous?: RangeExpressionInput) => ({
        start: formatChartRangeEdge(value.start, axisKind === 'numeric', previous?.start),
        end: formatChartRangeEdge(value.end, axisKind === 'numeric', previous?.end),
    });
    return {
        ...draft,
        time: {
            ...draft.time,
            rangeInput: toInput(range.mainRange, draft.time.rangeInput),
            navigatorRangeInput: toInput(range.navigatorRange, draft.time.navigatorRangeInput),
        },
    };
}

function createEditorChangeKey(config: PanelInfo): string {
    const { time, ...draft } = createEditorDraft(config);
    return JSON.stringify({
        key: config.key,
        ...draft,
        highlights: config.highlights,
        annotations: config.annotations,
        time: { ...time, lastViewedRange: undefined },
    });
}
