import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { LuChevronDown, LuColumns3, LuSearch, LuTable2, LuTag } from 'react-icons/lu';
import { useSetRecoilState } from 'recoil';
import { getWorkspaceDocContent, type WorkspaceDoc } from '@/api/repository/workspaceDocs';
import { recordDocument } from '@/components/screens/library/recentDocument';
import { workspaceFailureText } from '@/components/screens/library/workspaceFailure';
import { useLibrary } from '@/components/screens/library/useLibrary';
import { useOpenDocument } from '@/components/screens/library/useOpenDocument';
import { extensionOf, stageLabel } from '@/components/screens/stages/stageModel';
import { useStages } from '@/components/screens/stages/useStages';
import { Toast } from '@/design-system/components';
import { formatTabTitleForDisplay, resolveTabListItemView } from '@/features/tabs/core';
import { SCREEN_TITLES, type ScreenKind } from '@/features/tabs/core/screens';
import { useManagementTabs, useTabRuntimeCommands, useTabsRuntimeStore } from '@/features/tabs/runtime';
import { showTranslatedToast } from '@/i18n/LiveText';
import { localizeTabTitle } from '@/i18n/tabTitle';
import { gCatalogTarget } from '@/recoil/catalog';
import { gStageTarget } from '@/recoil/stages';
import icons from '@/utils/icons';
import { useShortTime } from '@/utils/shortTime';
import { FOUND_LIMIT, SEARCHED_TABLES, type FindTable } from './findCatalog';
import { itemLabel, type NavItem } from './menu';
import { useServerFind } from './useServerFind';
import styles from './WorkspaceNav.module.scss';

// Quick find (Ctrl K): open tabs, documents, tables, tags, columns, stage files and the menu, by name. Up and down
// pick, Enter opens, Esc closes. Before anything is typed it shows the open tabs and the menu, and asks the server for nothing.

export interface QuickFindProps {
    items: readonly NavItem[];
    onRun: (aItem: NavItem) => void;
    onClose: () => void;
}

interface FindOption {
    key: string;
    label: string;
    detail?: string;
    icon: ReactNode;
    run: () => void;
    /** Ctrl Enter. */
    runOther?: () => void;
}
interface FindGroup {
    id: 'tabs' | 'documents' | 'tables' | 'tags' | 'columns' | 'files' | 'menu';
    title: string;
    options: FindOption[];
}

const LIST_ID = 'workspace-nav-find-list';
const optionId = (aIdx: number) => `workspace-nav-find-${aIdx}`;
/** Options of a group shown before "Show more"; one over is shown too, as the button would take its place. */
const SHOWN = 5;
const OPEN_TABS_AT_START = 4;

export const QuickFind = ({ items, onRun, onClose }: QuickFindProps) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const [sQuery, setQuery] = useState('');
    const [sPickedKey, setPickedKey] = useState('');
    const [sExpanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
    const sListRef = useRef<HTMLDivElement>(null);
    const { commands: store } = useTabsRuntimeStore();
    const { selectTab } = useTabRuntimeCommands();
    const { open } = useManagementTabs();
    const setCatalogTarget = useSetRecoilState(gCatalogTarget);
    const setStageTarget = useSetRecoilState(gStageTarget);
    const library = useLibrary();
    const stages = useStages();
    const openDocument = useOpenDocument();

    const sText = sQuery.trim();
    const server = useServerFind(sText);

    // the document list is read once, with the first text; the side panel may have read it already
    const sNeedsDocs = !!sText && library.loadedAt === undefined && !library.loading && library.error === undefined;
    const { reload } = library;
    useEffect(() => {
        if (sNeedsDocs) void reload();
    }, [sNeedsDocs, reload]);

    // the stages' files too. A server without stages has none to find: nothing is missing, so nothing is said
    const sNeedsStages = !!sText && stages.loadedAt === undefined && !stages.loading && stages.error === undefined;
    const { reload: reloadStages } = stages;
    useEffect(() => {
        if (sNeedsStages) void reloadStages();
    }, [sNeedsStages, reloadStages]);
    const sIsSearching = server.searching || (!!sText && stages.reading);

    // the tabs do not change while the dialog is open
    const [sTabs] = useState(() => {
        const { order, tabById, activeTabId } = store.getState();
        return order.flatMap((aId) => {
            const sTab = tabById[aId];
            if (!sTab || sTab.payload.kind === 'home') return [];
            const sView = resolveTabListItemView(sTab, activeTabId, 'tabBar');
            return [{ ...sView, id: aId, title: formatTabTitleForDisplay(sView) }];
        });
    });

    const openScreen = (aKind: ScreenKind) => open(aKind, { name: SCREEN_TITLES[aKind], code: undefined, savedCode: false });
    const openTable = ({ database, user, table }: FindTable, tags?: string[]) => {
        setCatalogTarget({ database, user, table, tags });
        openScreen('catalog');
    };
    const openVersions = (aDoc: WorkspaceDoc) => {
        recordDocument(aDoc);
        library.pick(aDoc.id);
        openScreen('library');
    };
    const openContent = async (aDoc: WorkspaceDoc) => {
        const sResult = await getWorkspaceDocContent(aDoc.id, aDoc.version);
        if (sResult.ok) openDocument(aDoc, aDoc.version, sResult.data);
        else showTranslatedToast(Toast.error, (t) => t('workspace.library.open.error', { name: aDoc.name, reason: workspaceFailureText(sResult, t) }), { id: 'workspace-open' });
    };

    const sGroups = useMemo(() => {
        const sLower = sText.toLowerCase();
        const has = (...aNames: string[]) => aNames.some((aName) => aName.toLowerCase().includes(sLower));
        const sFound: FindGroup[] = [
            {
                id: 'tabs',
                title: t('workspace.find.tabs.title'),
                // found by the name shown, and by the English one
                options: sTabs
                    .map((aTab) => ({ ...aTab, label: localizeTabTitle(aTab, t) }))
                    .filter(({ title, label }) => has(label, title))
                    .slice(0, sText ? undefined : OPEN_TABS_AT_START)
                    .map(({ id, label, iconKey }) => ({ key: `tab:${id}`, label, icon: icons(iconKey), run: () => selectTab(id) })),
            },
        ];
        // an answer to an earlier text still holds for the names that contain this one, until its own comes
        if (sText)
            sFound.push(
                {
                    id: 'documents',
                    title: t('workspace.find.documents.title'),
                    options: library.docs
                        .filter(({ name }) => has(name))
                        .map((aDoc) => ({
                            key: `doc:${aDoc.id}`,
                            label: aDoc.name,
                            detail: shortTime(aDoc.updated),
                            icon: icons(aDoc.kind === 'analysis' ? 'studio' : aDoc.kind),
                            // one shared with this account can only be viewed
                            run: () => (library.allowed ? void openContent(aDoc) : openVersions(aDoc)),
                            runOther: () => openVersions(aDoc),
                        })),
                },
                {
                    id: 'tables',
                    title: t('group-kind.table.many.label'),
                    options: server.tables
                        .filter(({ table }) => has(table))
                        .map((aTable) => ({
                            key: `table:${aTable.key}`,
                            label: aTable.label,
                            detail: aTable.kind,
                            icon: <LuTable2 />,
                            run: () => openTable(aTable),
                        })),
                },
                {
                    id: 'tags',
                    title: t('hierarchy-ui.tags-tab.label'),
                    options: (server.tags?.items ?? [])
                        .filter(({ tag }) => has(tag))
                        .map(({ table, tag }) => ({
                            key: `tag:${table.key}:${tag}`,
                            label: tag,
                            detail: table.label,
                            icon: <LuTag />,
                            run: () => openTable(table, [tag]),
                        })),
                },
                {
                    id: 'columns',
                    title: t('workspace.find.columns.title'),
                    options: (server.columns?.items ?? [])
                        .filter(({ column }) => has(column))
                        .map(({ table, column, type }) => ({
                            key: `column:${table.key}:${column}`,
                            label: column,
                            detail: `${table.label} · ${type}`,
                            icon: <LuColumns3 />,
                            run: () => openTable(table),
                        })),
                },
                {
                    id: 'files',
                    title: t('workspace.find.files.title'),
                    options: stages.folders
                        .flatMap(({ files = [] }) => files)
                        .filter(({ path }) => has(path))
                        .map(({ stage, path }) => ({
                            key: `file:${stage}/${path}`,
                            label: path,
                            detail: stageLabel(stage),
                            icon: icons(extensionOf(path)),
                            run: () => {
                                setStageTarget({ stage, path });
                                openScreen('stages');
                            },
                        })),
                },
            );
        sFound.push({
            id: 'menu',
            title: t('workspace.find.menu.title'),
            options: items
                .map((item) => ({ item, label: itemLabel(item, t) }))
                .filter(({ item, label }) => has(label, item.label))
                .map(({ item: aItem, label }) => ({ key: `menu:${aItem.key}`, label, icon: <aItem.icon />, run: () => onRun(aItem) })),
        });
        return sFound
            .filter(({ options }) => options.length)
            .map((aGroup) => {
                const { id, options } = aGroup;
                if (!sText || options.length <= SHOWN + 1 || sExpanded.has(id)) return aGroup;
                const sMore: FindOption = {
                    key: `more:${id}`,
                    label: t(`workspace.find.${id}-more.label`, { total: options.length - SHOWN }),
                    icon: <LuChevronDown />,
                    run: () => {
                        setExpanded((aPrev) => new Set(aPrev).add(id));
                        setPickedKey(options[SHOWN].key);
                    },
                };
                return { ...aGroup, options: [...options.slice(0, SHOWN), sMore] };
            });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [items, t, sText, sTabs, library.docs, library.allowed, server.tables, server.tags, server.columns, stages.folders, sExpanded]);

    const sOptions = useMemo(() => sGroups.flatMap(({ options }) => options), [sGroups]);
    // kept by its key: an answer that comes in above does not move it
    const sPicked = Math.max(
        0,
        sOptions.findIndex(({ key }) => key === sPickedKey),
    );
    const sOption = sOptions[sPicked];

    useEffect(() => {
        sListRef.current?.querySelector(`#${optionId(sPicked)}`)?.scrollIntoView?.({ block: 'nearest' });
    }, [sPicked]);

    const pick = (aOption: FindOption, aOther = false) => {
        if (!aOption.key.startsWith('more:')) onClose();
        ((aOther && aOption.runOther) || aOption.run)();
    };

    const handleKeyDown = (aEvent: React.KeyboardEvent<HTMLInputElement>) => {
        // Let the input method handle its candidates without triggering menu or app shortcuts.
        if (aEvent.nativeEvent.isComposing || aEvent.keyCode === 229 || aEvent.key === 'Process') {
            aEvent.stopPropagation();
            return;
        }
        if (aEvent.key === 'ArrowDown' || aEvent.key === 'ArrowUp') {
            aEvent.preventDefault();
            if (!sOptions.length) return;
            const sStep = aEvent.key === 'ArrowDown' ? 1 : -1;
            setPickedKey(sOptions[(sPicked + sStep + sOptions.length) % sOptions.length].key);
        } else if (aEvent.key === 'Enter') {
            aEvent.preventDefault();
            if (sOption) pick(sOption, aEvent.ctrlKey || aEvent.metaKey);
        } else if (aEvent.key === 'Tab') {
            // the dialog is modal: focus stays in its field
            aEvent.preventDefault();
        } else if (aEvent.key === 'Escape') {
            // stop here: the app's own Esc handlers (useEsc) must not see it
            aEvent.preventDefault();
            aEvent.stopPropagation();
            onClose();
        }
    };

    const sTagTables = server.tables.filter(({ tagColumn }) => tagColumn).length;
    const sError = server.error ?? library.error;
    const sNotes = !sText
        ? []
        : [
              sError !== undefined && !server.searching ? t('workspace.find.partial.error', { reason: sError || t('workspace.no-response.error') }) : '',
              server.tags?.more ? t('workspace.find.tags-cut.hint', { limit: FOUND_LIMIT }) : '',
              server.columns?.more ? t('workspace.find.columns-cut.hint', { limit: FOUND_LIMIT }) : '',
              // nothing is missing when the tables looked through already gave all the tags there is room for
              sTagTables > SEARCHED_TABLES && server.tags && !server.tags.more
                  ? t('workspace.find.tables-limit.hint', { searched: SEARCHED_TABLES, total: sTagTables })
                  : '',
          ].filter(Boolean);

    let sIdx = -1;
    return createPortal(
        <div className={styles.findDialogBackdrop} onMouseDown={(aEvent) => aEvent.target === aEvent.currentTarget && onClose()}>
            <div className={styles.findDialog} role="dialog" aria-modal="true" aria-label={t('workspace.menu.find.label')} data-testid="workspace-nav-find">
                <label className={styles.findDialogInput}>
                    <LuSearch size={16} aria-hidden="true" />
                    <input
                        autoFocus
                        role="combobox"
                        aria-expanded="true"
                        aria-controls={LIST_ID}
                        aria-activedescendant={sOption ? optionId(sPicked) : undefined}
                        aria-label={t('workspace.find.input.aria-label')}
                        placeholder={t('workspace.find.input.placeholder')}
                        autoComplete="off"
                        data-testid="workspace-nav-find-input"
                        value={sQuery}
                        onChange={(aEvent) => {
                            setQuery(aEvent.target.value);
                            setPickedKey('');
                            setExpanded(new Set());
                        }}
                        onKeyDown={handleKeyDown}
                    />
                </label>
                <div ref={sListRef} id={LIST_ID} className={styles.findDialogList} role="listbox" aria-label={t('workspace.find.results.aria-label')}>
                    {sGroups.map(({ id, title, options }) => (
                        <div key={id} role="group" aria-label={title}>
                            <div className={styles.findDialogGroup} aria-hidden="true">
                                {title}
                            </div>
                            {options.map((aOption) => {
                                sIdx += 1;
                                return (
                                    <button
                                        key={aOption.key}
                                        id={optionId(sIdx)}
                                        type="button"
                                        role="option"
                                        tabIndex={-1}
                                        aria-selected={sIdx === sPicked}
                                        className={styles.findDialogOption}
                                        // the field keeps the focus
                                        onMouseDown={(aEvent) => aEvent.preventDefault()}
                                        onMouseMove={() => aOption !== sOption && setPickedKey(aOption.key)}
                                        onClick={(aEvent) => pick(aOption, aEvent.ctrlKey || aEvent.metaKey)}
                                    >
                                        <i aria-hidden="true">{aOption.icon}</i>
                                        <span>{aOption.label}</span>
                                        {aOption.detail ? <small>{aOption.detail}</small> : null}
                                    </button>
                                );
                            })}
                        </div>
                    ))}
                    {sOption || sIsSearching ? null : <p className={styles.findDialogEmpty}>{t('workspace.find.no-match.message')}</p>}
                </div>
                {sNotes.length ? (
                    <div className={styles.findDialogNotes} role="status">
                        {sNotes.map((aNote, i) => (
                            <p key={i}>{aNote}</p>
                        ))}
                    </div>
                ) : null}
                <footer className={styles.findDialogFoot}>
                    <span>{t('workspace.find.select.hint')}</span>
                    <span>{t('workspace.find.open.hint')}</span>
                    {sOption?.runOther ? <span>{t('workspace.find.versions.hint')}</span> : null}
                    <span className={styles.findDialogBusy} role="status">
                        {sIsSearching ? t('workspace.find.searching.message') : ''}
                    </span>
                </footer>
            </div>
        </div>,
        document.body,
    );
};
