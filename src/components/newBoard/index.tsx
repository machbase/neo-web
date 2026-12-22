import { NewBoardOwner, useNewBoardOpen } from './useNewBoardOpen';
import { useOpenTemplate } from './useOpenTemplate';
import { localizeLoadedBoardError } from '@/components/side/FileExplorer/loadBoardFromFile';
import { useOpenFileTab } from '@/components/side/FileExplorer/useOpenFileTab';
import './index.scss';
import { useRecoilValue } from 'recoil';
import { formatRelativeTime } from '@/utils/relativeTime';
import { gShellList } from '@/recoil/recoil';
import icons from '@/utils/icons';
import { extractionExtension } from '@/utils';
import { useMemo, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { LiveText, showTranslatedToast } from '@/i18n/LiveText';
import { Button, Page, Toast } from '@/design-system/components';
import { OPEN_FILE_ACCEPT } from './openFileContent';
import { RecentFile, recordRecentFile, removeRecentFile, useRecentFiles } from '@/utils/recentFiles';
import { BoardPreview } from './BoardPreview';
import { ServerPulse } from './ServerPulse';
import { ShellCards } from './ShellCards';
import { useOpenShellCreate } from '@/components/side/Shell/useOpenShellCreate';
import { NEO_STATZ_DASHBOARD, STARTER_TEMPLATES, StarterTemplate } from './starterTemplates';
import { LayoutBoard } from './layout/LayoutBoard';
import { WidgetPanel } from './layout/WidgetPanel';
import { translateLayoutReason } from './layout/layoutReason';
import { useNewTabLayout, type LayoutRead } from './layout/useNewTabLayout';
import { localizeNewTabFailure } from './layout/newTabStorage';
import {
    createDefaultLayout,
    defaultSectionKind,
    createWidget,
    findNode,
    hideUnavailable,
    insertNode,
    isItemSettings,
    LayoutNode,
    type LayoutReason,
    removeGroupWidgets,
    removeNode,
    SectionNode,
    serializeLayout,
    updateNode,
    WidgetNode,
    WidgetSize,
} from './layout/layoutModel';
import { useNewTabGroups } from './groups/useNewTabGroups';
import { Group, GROUP_COLORS, GroupItem, itemKey } from './groups/groupModel';
import { GroupWidget } from './groups/GroupWidget';
import { ItemWidget } from './groups/ItemWidget';
import { GroupEditModal } from './groups/GroupEditModal';
import { GroupItemPicker } from './groups/GroupItemPicker';
import { CalendarSettings, CalendarWidget, ClockSettings, ClockWidget } from './widgets/TimeWidgets';
import { ReferencesWidget } from './widgets/ReferencesWidget';
import { isWidgetAvailable, useStatzAccess } from './widgetAccess';
// Weather is off for now; see WidgetPanel.
// import { WeatherSettings, WeatherWidget } from './widgets/WeatherWidget';
import { WidgetSettingsModal } from './widgets/WidgetSettingsModal';

interface NewBoardProps {
    ownerTabId: string;
    pExtentionList: any;
    setIsOpenModal: React.Dispatch<React.SetStateAction<boolean>>;
    pGetInfo: any;
    pIsActiveTab?: boolean;
}

/** Card copy per tab type. Types the server adds later still get a card, from its own label. */
const CARD_ORDER = ['dsh', 'sql', 'tql', 'taz', 'wrk'];

const TERM_ICONS = ['console-network-outline', 'console-network', 'database-outline', 'database', 'console-line', 'powershell', 'monitor', 'monitor-small', 'laptop', 'fish', 'console'];

// Keep notices clear of the Customize controls at the top right.
const layoutNotice = { id: 'new-tab-layout-save', position: 'bottom-right' } as const;
const groupNotice = { id: 'new-tab-group-save' };

const NewBoard = (props: NewBoardProps) => {
    const { t, i18n } = useTranslation();
    const { pExtentionList, pGetInfo, pIsActiveTab = true } = props;
    const { owner, cancelReplacement, openPicker, openLocal, replaceCurrentTab, changeTabOption } = useNewBoardOpen(props.ownerTabId);
    const openFile = useOpenFileTab();
    const openExample = useOpenTemplate();
    const [sIsDragging, setIsDragging] = useState(false);
    const [sHoveredCard, setHoveredCard] = useState<string | undefined>(undefined);
    const sDragDepth = useRef(0);
    const [sIsLoadingStatz, setIsLoadingStatz] = useState(false);
    const sFileInput = useRef<HTMLInputElement>(null);
    const sShellList = useRecoilValue<any>(gShellList);
    const sRecentFiles = useRecentFiles();
    const openShellCreate = useOpenShellCreate();

    const setIcon = (aType: any) => {
        switch (aType.type) {
            case 'sql':
            case 'tql':
            case 'wrk':
            case 'taz':
            case 'dsh':
                return icons(aType.type, true);
            case 'term':
                return icons(TERM_ICONS.includes(aType.icon) ? aType.icon : 'term', true);
            default:
                return icons('none', true);
        }
    };

    const openNeoStatzDashboard = async () => {
        setIsLoadingStatz(true);
        try {
            await openExample({ ...NEO_STATZ_DASHBOARD, type: 'dsh' }, owner);
        } finally {
            setIsLoadingStatz(false);
        }
    };

    const openTemplate = (aTemplate: StarterTemplate) => (aTemplate.build ? replaceCurrentTab(aTemplate.build()) : openNeoStatzDashboard());

    const openRecent = async (aFile: RecentFile) => {
        const result = await openFile(aFile, { replace: owner });
        if (result.status === 'stale') return;
        if (result.status === 'failed') {
            const failure = result.failure;
            const liveT = i18n.t.bind(i18n);
            const reason = localizeLoadedBoardError(failure, liveT);
            const name = aFile.path + aFile.name;
            if (failure.blocked) {
                Toast.error(reason, {
                    content: <LiveText render={(translate) => localizeLoadedBoardError(failure, translate)} />,
                });
            } else if (failure.invalid) {
                Toast.error(liveT('new-board.recent-damaged.error', { name, reason }), {
                    testId: 'new-board-open-file-error-toast',
                    content: <LiveText render={(translate) => translate('new-board.recent-damaged.error', { name, reason: localizeLoadedBoardError(failure, translate) })} />,
                });
            } else {
                Toast.error(liveT('new-board.recent-failed.error', { name, reason }), {
                    content: <LiveText render={(translate) => translate('new-board.recent-failed.error', { name, reason: localizeLoadedBoardError(failure, translate) })} />,
                });
                removeRecentFile(aFile);
            }
            return;
        }
        if (result.status === 'opened') pGetInfo?.();
        recordRecentFile(aFile);
    };

    const { sCreateItems, sShellItems } = useMemo(() => {
        const sCreate = (pExtentionList ?? []).filter((aItem: any) => aItem.type !== 'term');
        sCreate.sort((aItem: any, bItem: any) => {
            const sA = CARD_ORDER.indexOf(aItem.type);
            const sB = CARD_ORDER.indexOf(bItem.type);
            return (sA === -1 ? CARD_ORDER.length : sA) - (sB === -1 ? CARD_ORDER.length : sB);
        });
        return { sCreateItems: sCreate, sShellItems: sShellList ?? [] };
    }, [pExtentionList, sShellList]);

    // Drag events fire on every child the pointer crosses, so count enters and leaves.
    const handleDragEnter = (aEvent: React.DragEvent) => {
        if (!Array.from(aEvent.dataTransfer?.types ?? []).includes('Files')) return;
        aEvent.preventDefault();
        sDragDepth.current += 1;
        setIsDragging(true);
    };
    const handleDragOver = (aEvent: React.DragEvent) => {
        if (!sIsDragging) return;
        aEvent.preventDefault();
        aEvent.stopPropagation();
    };
    const handleDragLeave = () => {
        sDragDepth.current = Math.max(0, sDragDepth.current - 1);
        if (sDragDepth.current === 0) setIsDragging(false);
    };
    const handleDrop = (aEvent: React.DragEvent) => {
        aEvent.preventDefault();
        sDragDepth.current = 0;
        setIsDragging(false);
        openLocal(aEvent.dataTransfer.files[0]);
    };

    // ---------- widget board ----------
    const { nodes: sSavedNodes, save: writeLayout, refresh: refreshLayout, loadError: sLayoutError } = useNewTabLayout();
    const sStatz = useStatzAccess();
    const { groups: sGroups, isPartial: sGroupsPartial, saveGroup: writeGroup, deleteGroup } = useNewTabGroups();
    const [sEditing, setEditing] = useState(false);
    const layoutReadMessage = (failure: Extract<LayoutRead, { ok: false }>, translate = t) =>
        failure.invalidJsonFile !== undefined
            ? translate('new-tab-errors.invalid-json.error', { name: failure.invalidJsonFile })
            : localizeNewTabFailure(failure, translate);

    const saveLayout = async (nodes: SectionNode[]): Promise<boolean> => {
        const result = await writeLayout(nodes);
        if (!result.ok && 'cancelled' in result && result.cancelled) return false;
        if (!result.ok) {
            const liveT = i18n.t.bind(i18n);
            const format = (translate: typeof liveT) => 'unreadable' in result
                ? translate('new-tab-errors.unreadable-layout.error')
                : translate('new-tab-errors.layout-save.error', { reason: localizeNewTabFailure(result, translate) });
            Toast.error(format(liveT), { ...layoutNotice, content: <LiveText render={format} /> });
        }
        return result.ok;
    };

    const groupReason = (failure: Extract<Awaited<ReturnType<typeof writeGroup>>, { ok: false }>, translate = i18n.t.bind(i18n)) =>
        'unreadable' in failure ? translate('new-tab-errors.groups-unreadable.error') : localizeNewTabFailure(failure, translate);

    const saveGroup = async (group: Group, previous?: Group['visibility']): Promise<boolean> => {
        const result = await writeGroup(group, previous);
        if (!result.ok && 'cancelled' in result && result.cancelled) return false;
        const liveT = i18n.t.bind(i18n);
        if (!result.ok) {
            Toast.error(liveT('new-tab-errors.group-save.error', { name: group.name, reason: groupReason(result, liveT) }), {
                ...groupNotice,
                content: <LiveText render={(translate) => translate('new-tab-errors.group-save.error', { name: group.name, reason: groupReason(result, translate) })} />,
            });
        } else if (result.warning) {
            const warning = result.warning;
            const key = result.previous === 'shared' ? 'new-tab-errors.group-move-shared.error' : 'new-tab-errors.group-move-private.error';
            Toast.warning(liveT(key, { name: group.name, reason: groupReason(warning, liveT) }), {
                ...groupNotice,
                duration: 8000,
                content: <LiveText render={(translate) => translate(key, { name: group.name, reason: groupReason(warning, translate) })} />,
            });
        }
        return result.ok;
    };

    const [sDraft, setDraft] = useState<SectionNode[]>(sSavedNodes);
    const [sSelectedSection, setSelectedSection] = useState<string | undefined>(undefined);
    type UndoLabel = { key: string } | { text: string };
    type UndoMessage = { kind: 'reset' } | { kind: 'removed'; group: boolean; label: UndoLabel };
    const [sUndo, setUndo] = useState<{ message: UndoMessage; nodes: SectionNode[] } | undefined>(undefined);
    const [sPanelOpen, setPanelOpen] = useState(true);
    const [sGroupModal, setGroupModal] = useState<{ group?: Group; missing?: Set<string> } | undefined>(undefined);
    const [sPickerGroup, setPickerGroup] = useState<Group | undefined>(undefined);
    const [sSettingsNode, setSettingsNode] = useState<WidgetNode | undefined>(undefined);
    const [sBusy, setBusy] = useState<'opening' | 'saving' | undefined>(undefined);
    /** The layout Customize started from; Done with nothing changed writes nothing. */
    const sDraftBase = useRef<SectionNode[]>([]);
    const sNodes = sEditing ? sDraft : sSavedNodes;

    /**
     * Customize edits the layout as the server has it now, not as this page read it: another window
     * may have saved since, and Done here would put back what it changed.
     */
    const startEditing = async () => {
        if (sBusy) return;
        cancelReplacement();
        setBusy('opening');
        const sRead = await refreshLayout();
        setBusy(undefined);
        if (!sRead.ok) {
            const liveT = i18n.t.bind(i18n);
            Toast.error(liveT('new-board.load-before-edit-error.error', { reason: layoutReadMessage(sRead, liveT) }), {
                ...layoutNotice,
                content: <LiveText render={(translate) => translate('new-board.load-before-edit-error.error', { reason: layoutReadMessage(sRead, translate) })} />,
            });
            return;
        }
        sDraftBase.current = sRead.nodes;
        setDraft(sRead.nodes);
        setSelectedSection(undefined);
        setUndo(undefined);
        setPanelOpen(true);
        setEditing(true);
    };
    /** A failed save keeps Customize open with the draft, to try again or cancel. */
    const finishEditing = async () => {
        if (sBusy) return;
        const sChanged = JSON.stringify(serializeLayout(sDraft)) !== JSON.stringify(serializeLayout(sDraftBase.current));
        if (sChanged) {
            setBusy('saving');
            const sSaved = await saveLayout(sDraft);
            setBusy(undefined);
            if (!sSaved) return;
            Toast.success(i18n.t('new-board.saved.success'), {
                ...layoutNotice,
                content: <LiveText render={(translate) => translate('new-board.saved.success')} />,
            });
        }
        setEditing(false);
        setUndo(undefined);
    };
    /**
     * A removal (or Reset) can be undone until the next edit: any other change ends the chance, so an
     * Undo never takes later edits with it. Heights the board fits by itself are not an edit.
     */
    const changeDraft = (aNodes: SectionNode[], aUndoMessage?: UndoMessage, aAutomatic = false) => {
        if (aUndoMessage) setUndo({ message: aUndoMessage, nodes: sDraft });
        else if (!aAutomatic) setUndo(undefined);
        // A selected section that is gone (removed, or replaced by Reset) is no longer where + adds.
        if (sSelectedSection && !findNode(aNodes, sSelectedSection)) setSelectedSection(undefined);
        setDraft(aNodes);
    };

    const widgetLabelSource = (aNode: WidgetNode): UndoLabel => {
        if (aNode.type === 'group') {
            const name = sGroups.find((aGroup) => aGroup.id === aNode.groupId)?.name;
            return name !== undefined ? { text: name } : { key: sGroupsPartial ? 'new-board.group.label' : 'new-board.deleted-group.label' };
        }
        if (aNode.type === 'clock') {
            const name = (aNode.settings as ClockSettings | undefined)?.label || (aNode.settings as ClockSettings | undefined)?.timeZone;
            return name ? { text: String(name) } : { key: 'new-board.clock.label' };
        }
        // if (aNode.type === 'weather') return String((aNode.settings as WeatherSettings | undefined)?.place?.name ?? 'Weather');
        if (aNode.type === 'item') return isItemSettings(aNode.settings) ? { text: aNode.settings.label } : { key: 'new-board.shortcut.label' };
        return { key: `new-board.widget-title.${aNode.type}.title` };
    };
    const displayUndoLabel = (label: UndoLabel) => 'text' in label ? label.text : t(label.key);
    const widgetLabel = (aNode: WidgetNode) => displayUndoLabel(widgetLabelSource(aNode));

    const sectionLabelSource = (section: SectionNode): UndoLabel => {
        const kind = defaultSectionKind(section);
        if (kind) return { key: `widget-panel.builtin.${kind}.title` };
        return section.title ? { text: section.title } : { key: 'new-board.untitled-section.label' };
    };

    const removeFromDraft = (aId: string) => {
        const sFound = findNode(sDraft, aId);
        const sResult = removeNode(sDraft, aId);
        if (!sFound || !sResult.ok) return;
        const sLabel: UndoLabel = sFound.node.kind === 'section' ? sectionLabelSource(sFound.node) : widgetLabelSource(sFound.node);
        if (sSelectedSection && (sSelectedSection === aId || !findNode(sResult.nodes, sSelectedSection))) setSelectedSection(undefined);
        changeDraft(sResult.nodes, { kind: 'removed', group: sFound.node.kind === 'widget' && sFound.node.type === 'group', label: sLabel });
    };

    const showLayoutRefusal = (reason: LayoutReason) =>
        showTranslatedToast(Toast.error, t => translateLayoutReason(reason, t), { id: 'new-tab-layout-refused' });

    const addFromPanel = (aCreate: () => LayoutNode) => {
        const sNode = aCreate();
        const parentId = sSelectedSection ?? looseWidgetSection(sDraft, sNode);
        const sResult = insertNode(sDraft, sNode, parentId);
        if (!sResult.ok) return showLayoutRefusal(sResult.reason);
        changeDraft(sResult.nodes);
        if (sNode.kind === 'section') setSelectedSection(sNode.id);
        // Into a section scrolled out of view, the new widget would land unseen: bring it into view.
        requestAnimationFrame(() =>
            document
                .querySelector(`[data-testid="${sNode.kind === 'section' ? 'section' : 'widget'}-${encodeURIComponent(sNode.id)}"]`)
                ?.scrollIntoView({ block: 'nearest' })
        );
    };

    /** Widget options change the saved layout directly when not editing (e.g. a weather widget's first place). */
    const saveWidgetSettings = (aNode: WidgetNode, aSettings: Record<string, unknown>) => {
        if (sEditing) changeDraft(updateNode(sDraft, aNode.id, { settings: aSettings }));
        else saveLayout(updateNode(sSavedNodes, aNode.id, { settings: aSettings }));
    };

    const handleSaveGroup = async (aGroup: Group, aPrevious?: Group['visibility']) => {
        const sIsNew = !sGroups.some((aOld) => aOld.id === aGroup.id);
        const sOk = await saveGroup(aGroup, aPrevious);
        if (sOk && sIsNew) {
            // A group made from the panel lands where widgets would, and is ready for items.
            const sResult = insertNode(sEditing ? sDraft : sSavedNodes, createWidget('group', 2, aGroup.id), sEditing ? sSelectedSection : undefined);
            if (sResult.ok) {
                if (sEditing) changeDraft(sResult.nodes);
                else saveLayout(sResult.nodes);
            }
            setPickerGroup(aGroup);
        }
        return sOk;
    };
    const handleDeleteGroup = async (aGroup: Group) => {
        const result = await deleteGroup(aGroup);
        if (!result.ok && 'cancelled' in result && result.cancelled) return false;
        const liveT = i18n.t.bind(i18n);
        if (!result.ok) {
            Toast.error(liveT('new-tab-errors.group-delete.error', { name: aGroup.name, reason: groupReason(result, liveT) }), {
                ...groupNotice,
                content: <LiveText render={(translate) => translate('new-tab-errors.group-delete.error', { name: aGroup.name, reason: groupReason(result, translate) })} />,
            });
        } else {
            saveLayout(removeGroupWidgets(sSavedNodes, aGroup.id));
            if (sEditing) changeDraft(removeGroupWidgets(sDraft, aGroup.id));
            Toast.success(liveT('new-board.deleted.success', { name: aGroup.name }), {
                ...groupNotice,
                content: <LiveText render={(translate) => translate('new-board.deleted.success', { name: aGroup.name })} />,
            });
        }
        return result.ok;
    };
    const addItemsToGroup = async (aItems: GroupItem[]) => {
        if (!sPickerGroup) return false;
        const sCurrent = sGroups.find((aGroup) => aGroup.id === sPickerGroup.id) ?? sPickerGroup;
        const sKnown = new Set(sCurrent.items.map(itemKey));
        return saveGroup({ ...sCurrent, items: [...sCurrent.items, ...aItems.filter((aItem) => !sKnown.has(itemKey(aItem)))] });
    };

    const renderCreate = () => (
        <div className="new-board-cards">
            {sCreateItems.map((aItem: any) => {
                const knownType = CARD_ORDER.includes(aItem.type);
                return (
                    <button
                        type="button"
                        key={aItem.id}
                        className="new-board-card"
                        data-testid={`new-board-${aItem.type}`}
                        onClick={(aEvent) => changeTabOption(aEvent, aItem)}
                        onMouseEnter={() => setHoveredCard(aItem.id)}
                        onMouseLeave={() => setHoveredCard(undefined)}
                        onFocus={() => setHoveredCard(aItem.id)}
                        onBlur={() => setHoveredCard(undefined)}
                    >
                        <span className="new-board-card-preview">
                            <BoardPreview pType={aItem.type} pActive={sHoveredCard === aItem.id} pFallback={<span className="new-board-card-icon">{setIcon(aItem)}</span>} />
                        </span>
                        <span className="new-board-card-body">
                            <span className="new-board-card-title">
                                <span className="new-board-card-type-icon">{icons(aItem.type)}</span>
                                <span className="new-board-card-name">{knownType ? t(`new-board.card.${aItem.type}.title`) : aItem.label}</span>
                                <span className="new-board-ext">.{aItem.type}</span>
                            </span>
                            {knownType ? <span className="new-board-card-desc">{t(`new-board.card.${aItem.type}.description`)}</span> : null}
                        </span>
                    </button>
                );
            })}
            <label
                className="new-board-card"
                data-testid="new-board-open-file"
                tabIndex={0}
                onKeyDown={(aEvent) => {
                    if (aEvent.key !== 'Enter' && aEvent.key !== ' ') return;
                    aEvent.preventDefault();
                    sFileInput.current?.click();
                }}
            >
                <input
                    ref={sFileInput}
                    onClick={openPicker}
                    tabIndex={-1}
                    className="new-board-file-input"
                    data-testid="new-board-open-file-input"
                    type="file"
                    accept={OPEN_FILE_ACCEPT}
                    onChange={(aEvent) => {
                        openLocal(aEvent.target.files?.[0], true);
                        aEvent.target.value = '';
                    }}
                />
                <span className="new-board-card-preview">
                    <BoardPreview pType="open" />
                </span>
                <span className="new-board-card-body">
                    <span className="new-board-card-title">
                        <span className="new-board-card-name">{t('new-board.open-file.label')}</span>
                        <span className="new-board-ext">{t('new-board.from-disk.label')}</span>
                    </span>
                    <span className="new-board-card-desc">{t('new-board.open-file.hint')}</span>
                </span>
            </label>
        </div>
    );

    const renderExamples = () => (
        <div className="new-board-template-list">
            {STARTER_TEMPLATES.filter((aTemplate) => !aTemplate.needsStatz || sStatz === 'yes').map((aTemplate) => (
                <button type="button" key={aTemplate.id} className="new-board-template" data-testid={`new-board-template-${aTemplate.id}`} onClick={() => openTemplate(aTemplate)}>
                    <span className="new-board-template-title">{t(`new-board.template.${aTemplate.id}.title`)}</span>
                    <span className="new-board-template-go" aria-hidden="true">
                        {t('new-board.open.label')} →
                    </span>
                    <span className="new-board-template-summary">{t(`new-board.template.${aTemplate.id}.summary`, { chartTab: t('sql-ui.chart.label') })}</span>
                    <pre>{aTemplate.snippetKey ? t(aTemplate.snippetKey) : aTemplate.snippet}</pre>
                </button>
            ))}
        </div>
    );

    const renderRecent = (aSize: WidgetSize) => (
        <div className="new-board-recent-list" data-testid="new-board-recent">
            {sRecentFiles.length === 0 ? (
                <p className="new-board-empty">
                    {t('new-board.recent-empty.label')}
                    <br />
                    {t('new-board.recent.hint')}
                </p>
            ) : (
                sRecentFiles.slice(0, aSize === 1 ? 4 : undefined).map((aFile) => {
                    const sExt = extractionExtension(aFile.name);
                    return (
                        <button type="button" key={aFile.path + aFile.name} className="new-board-recent-item" data-testid={`recent-${encodeURIComponent(aFile.path + aFile.name)}`} onClick={() => openRecent(aFile)}>
                            <span className="new-board-recent-icon">{icons(sExt)}</span>
                            <span className="new-board-recent-name">
                                {aFile.name}
                                <small>{aFile.path}</small>
                            </span>
                            <time dateTime={new Date(aFile.openedAt).toISOString()}>{formatRelativeTime(aFile.openedAt, i18n.language)}</time>
                        </button>
                    );
                })
            )}
        </div>
    );

    const renderWidget = (aNode: WidgetNode): React.ReactNode => {
        switch (aNode.type) {
            case 'pulse':
                return <ServerPulse pIsActive={pIsActiveTab} pIsOpeningDashboard={sIsLoadingStatz} pOnOpenDashboard={openNeoStatzDashboard} />;
            case 'create':
                return renderCreate();
            case 'shells':
                return <ShellCards pShells={sShellItems} pRenderIcon={setIcon} pOnOpen={changeTabOption} pOnCreate={openShellCreate} />;
            case 'examples':
                return renderExamples();
            case 'recent':
                return renderRecent(aNode.size);
            case 'references':
                return <ReferencesWidget pLabel="REFERENCES" />;
            case 'sdk':
                return <ReferencesWidget pLabel="SDK" />;
            case 'clock':
                return <ClockWidget pSettings={aNode.settings as ClockSettings} pActive={pIsActiveTab} />;
            case 'calendar':
                return <CalendarWidget pSettings={aNode.settings as CalendarSettings} pActive={pIsActiveTab} />;
            // case 'weather':
            //     return <WeatherWidget pSettings={aNode.settings as WeatherSettings} pActive={pIsActiveTab} pOnConfigure={() => setSettingsNode(aNode)} />;
            case 'item':
                return isItemSettings(aNode.settings) ? <ItemWidget pSettings={aNode.settings} pActive={pIsActiveTab} /> : null;
            case 'group':
                return (
                    <GroupWidget
                        pGroup={sGroups.find((aGroup) => aGroup.id === aNode.groupId)}
                        pPartial={sGroupsPartial}
                        pSize={aNode.size}
                        pActive={pIsActiveTab}
                        pOnEdit={(aGroup, aMissing) => setGroupModal({ group: aGroup, missing: aMissing })}
                        pOnAddItems={(aGroup) => setPickerGroup(aGroup)}
                    />
                );
            default:
                return null;
        }
    };

    const sSelectedFound = sSelectedSection ? findNode(sDraft, sSelectedSection) : undefined;
    const sTargetSection = sSelectedFound?.node.kind === 'section' ? sSelectedFound.node : undefined;
    const sTargetLabel = sTargetSection ? displayUndoLabel(sectionLabelSource(sTargetSection)) : undefined;

    return (
        <Page>
            <Page.Header>
                <span>{t('new-board.header.title')}</span>
                {sEditing ? (
                    <span className="nb-head-actions">
                        <Button size="sm" variant="ghost" data-testid="new-board-reset" onClick={() => changeDraft(createDefaultLayout(), { kind: 'reset' })}>
                            {t('new-board.reset.label')}
                        </Button>
                        {!sPanelOpen ? (
                            <Button size="sm" variant="secondary" onClick={() => setPanelOpen(true)}>
                                {t('widget-panel.widgets.label')}
                            </Button>
                        ) : null}
                        <Button size="sm" variant="secondary" data-testid="new-board-cancel" onClick={() => setEditing(false)}>
                            {t('new-board.cancel.label')}
                        </Button>
                        <Button size="sm" variant="primary" data-testid="new-board-done" onClick={finishEditing} loading={sBusy === 'saving'}>
                            {t('new-board.done.label')}
                        </Button>
                    </span>
                ) : (
                    <Button size="sm" variant="secondary" data-testid="new-board-customize" onClick={startEditing} loading={sBusy === 'opening'} icon={<CustomizeIcon />}>
                        {t('new-board.customize.label')}
                    </Button>
                )}
            </Page.Header>
            <Page.Body>
                <div className={`new-board-workspace${sEditing && sPanelOpen ? ' has-panel' : ''}`}>
                    <div
                        className={`new-board${sEditing ? ' is-editing' : ''}${sEditing && sUndo ? ' has-undo' : ''}`}
                        data-testid="new-board"
                        onDragEnter={sEditing ? undefined : handleDragEnter}
                        onDragOver={sEditing ? undefined : handleDragOver}
                        onDragLeave={sEditing ? undefined : handleDragLeave}
                        onDrop={sEditing ? undefined : handleDrop}
                        onClick={sEditing ? () => setSelectedSection(undefined) : undefined}
                    >
                        <div className="new-board-inner">
                            {sLayoutError && !sEditing ? (
                                <div className="nb-notice" role="alert" data-testid="new-board-layout-error">
                                    <span>{t('new-board.load-error.error', { reason: layoutReadMessage(sLayoutError) })}</span>
                                    <Button size="sm" variant="secondary" onClick={() => refreshLayout()}>
                                        {t('new-board.try-again.label')}
                                    </Button>
                                </div>
                            ) : null}
                            {sEditing ? (
                                <div className="nb-editbar" role="status" data-testid="new-board-editbar">
                                    <span><Trans i18nKey="new-board.edit.hint" components={{ resize: <span className="nb-editbar-resize" data-testid="resize-hint" /> }} /></span>
                                </div>
                            ) : null}
                            <NewBoardOwner.Provider value={owner}>
                                <LayoutBoard
                                    pNodes={sEditing ? sNodes : hideUnavailable(sNodes, (aWidget) => isWidgetAvailable(aWidget, sStatz))}
                                    pEditing={sEditing}
                                    pSelectedId={sSelectedSection}
                                    pOnSelect={setSelectedSection}
                                    pOnChange={(aNodes, aOptions) => changeDraft(aNodes, undefined, aOptions?.automatic)}
                                    pOnRemove={removeFromDraft}
                                    pOnRefused={showLayoutRefusal}
                                    pRenderWidget={renderWidget}
                                    pWidgetLabel={widgetLabel}
                                    pOnConfigure={setSettingsNode}
                                    pUnavailable={(aWidget) => (isWidgetAvailable(aWidget, sStatz) ? undefined : sStatz === 'checking' ? t('new-board.checking-access.label') : t('new-board.unavailable.error'))}
                                />
                            </NewBoardOwner.Provider>
                            {!sNodes.length && !sEditing ? (
                                <p className="new-board-empty">
                                    {t('new-board.empty.label')}
                                </p>
                            ) : null}
                        </div>

                        {/* Floats at the bottom of the visible board, so a removal far down the page still shows its Undo. */}
                        {sEditing && sUndo ? (
                            <div className="nb-undo-dock">
                                <div className="nb-undo-toast" role="status" data-testid="new-board-undo-toast" onClick={(aEvent) => aEvent.stopPropagation()}>
                                    <span>{sUndo.message.kind === 'reset' ? t('new-board.reset-done.label') : t(sUndo.message.group ? 'new-board.removed-group.label' : 'new-board.removed.success', { name: displayUndoLabel(sUndo.message.label) })}</span>
                                    <button
                                        type="button"
                                        className="nb-link-btn"
                                        data-testid="new-board-undo"
                                        onClick={() => {
                                            // Through the same check as any other change: a section selected since
                                            // (in the layout being undone) is gone, so + adds at the bottom again.
                                            if (sSelectedSection && !findNode(sUndo.nodes, sSelectedSection)) setSelectedSection(undefined);
                                            setDraft(sUndo.nodes);
                                            setUndo(undefined);
                                        }}
                                    >
                                        {t('new-board.undo.label')}
                                    </button>
                                    <button type="button" className="nb-icon-btn" aria-label={t('new-board.dismiss.label')} title={t('new-board.dismiss.label')} data-testid="new-board-undo-dismiss" onClick={() => setUndo(undefined)}>
                                        ×
                                    </button>
                                </div>
                            </div>
                        ) : null}

                        {sIsDragging ? (
                            <div className="new-board-drop-overlay" aria-hidden="true">
                                <div>
                                    <b>{t('new-board.drop.label')}</b>
                                    <span>{OPEN_FILE_ACCEPT.split(',').join('  ')}</span>
                                </div>
                            </div>
                        ) : null}
                    </div>
                    {sEditing && sPanelOpen ? (
                        <WidgetPanel
                            pNodes={sDraft}
                            pGroups={sGroups}
                            pGroupsPartial={sGroupsPartial}
                            pTargetLabel={sTargetLabel}
                            pOnAdd={addFromPanel}
                            pOnNewGroup={() => setGroupModal({})}
                            pOnClose={() => setPanelOpen(false)}
                            pUnavailable={(aType) => (isWidgetAvailable({ type: aType }, sStatz) ? undefined : sStatz === 'checking' ? t('new-board.checking-access.label') : t('new-board.unavailable.error'))}
                        />
                    ) : null}
                </div>
                {sGroupModal ? (
                    <GroupEditModal
                        pGroup={sGroupModal.group}
                        pMissing={sGroupModal.missing}
                        pDefaultColor={GROUP_COLORS[sGroups.length % GROUP_COLORS.length]}
                        pOnSave={handleSaveGroup}
                        pOnDelete={handleDeleteGroup}
                        pOnClose={() => setGroupModal(undefined)}
                    />
                ) : null}
                {sPickerGroup ? <GroupItemPicker pGroup={sGroups.find((aGroup) => aGroup.id === sPickerGroup.id) ?? sPickerGroup} pOnAdd={addItemsToGroup} pOnClose={() => setPickerGroup(undefined)} /> : null}
                {sSettingsNode ? <WidgetSettingsModal pNode={sSettingsNode} pOnSave={(aSettings) => saveWidgetSettings(sSettingsNode, aSettings)} pOnClose={() => setSettingsNode(undefined)} /> : null}
            </Page.Body>
        </Page>
    );
};

const SMALL_WIDGETS = new Set<WidgetNode['type']>(['item', 'clock', 'calendar', 'weather', 'group']);

/**
 * With no section selected, small widgets added one after another should share a row rather than
 * each opening a row of its own: reuse the last section when it is an untitled one holding only them.
 */
const looseWidgetSection = (aNodes: SectionNode[], aNode: LayoutNode): string | undefined => {
    if (aNode.kind !== 'widget' || !SMALL_WIDGETS.has(aNode.type)) return undefined;
    const sLast = aNodes[aNodes.length - 1];
    if (!sLast || sLast.title || !sLast.children.length) return undefined;
    return sLast.children.every((aChild) => aChild.kind === 'widget' && SMALL_WIDGETS.has(aChild.type)) ? sLast.id : undefined;
};

const CustomizeIcon = () => (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2 4h7M12 4h2M2 12h2M7 12h7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="10.5" cy="4" r="1.8" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="5.5" cy="12" r="1.8" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
);
export default NewBoard;
