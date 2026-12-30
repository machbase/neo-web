import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useRecoilState, useSetRecoilState } from 'recoil';
import { LuCheck, LuChevronLeft, LuChevronsUpDown, LuEllipsis, LuFilePlus2, LuFilter, LuFolderInput, LuFolderPlus, LuPencil, LuPlus, LuSearch, LuTextCursorInput, LuTrash2 } from 'react-icons/lu';
import { getWorkspaceDoc, withFolders, type Workspace, type WorkspaceDoc } from '@/api/repository/workspaceDocs';
import { AddDocumentModal } from '@/components/screens/library/AddDocumentModal';
import { kindIcon, kindName, NEW_KINDS } from '@/components/screens/library/documentKinds';
import { ageOf, byAge, isListed, isNarrowed, keptView, VIEW_KEY, type Age, type ListView } from '@/components/screens/library/listView';
import { recordDocument } from '@/components/screens/library/recentDocument';
import { useShowDocument } from '@/components/screens/library/useDocTab';
import { pathName, pathOf, shortPathName, useLibrary, workspaceName } from '@/components/screens/library/useLibrary';
import { useOpenDocument } from '@/components/screens/library/useOpenDocument';
import { workspaceFailureText } from '@/components/screens/library/workspaceFailure';
import { MAX_FOLDER_DEPTH, type Moved } from '@/components/screens/library/useMove';
import { MoveModal, WorkspaceDeleteModal, WorkspaceNameModal } from '@/components/screens/library/WorkspaceDialogs';
import { formatClock, formatCount } from '@/components/screens/history/historyModel';
import { Button, ContextMenu, Popover, Side, Toast } from '@/design-system/components';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { showTranslatedToast } from '@/i18n/LiveText';
import { gLibraryAsk, gLibraryFilter, gLibraryOne, gLibraryTable, NO_FILTER } from '@/recoil/library';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { getLanguage } from '@/i18n/languages';
import { formatMonthDay, useShortTime } from '@/utils/shortTime';
import icons from '@/utils/icons';
import { useFolds } from '../Catalog/useFolds';
import { KindFilterMenu } from './KindFilterMenu';
import { useDragMove } from './useDragMove';
import { moveInMenu, VIEW_ICONS, ViewMenu } from './ViewMenu';
import styles from './index.module.scss';

type Place = { x: number; y: number };

/** A menu: of a document, of a workspace or folder, or (`add`) of what is put in one. */
type OpenMenu = Place & ({ kind: 'doc'; doc: WorkspaceDoc } | { kind: 'workspace' | 'add'; workspace: Workspace });
type OpenDialog =
    | { kind: 'add'; workspace: string }
    | { kind: 'name'; workspace?: Workspace; parent?: string }
    | { kind: 'delete'; workspace: Workspace }
    | { kind: 'move'; moved: Moved; name: string };

/** Under the button pressed, at its left edge. */
const under = (aButton: HTMLElement): Place => {
    const { left, bottom } = aButton.getBoundingClientRect();
    return { x: left, y: bottom + 2 };
};

/** Every workspace, and every kind, starts folded. */
const startsShut = () => true;

/** A kind's group among the folds, which are the workspaces' ids otherwise. */
const kindFold = (aKind: string) => `kind:${aKind}`;
/** Puts the focus on the row that takes the place of what had it. */
const focusSoon = (aTestId: string) =>
    requestAnimationFrame(() => {
        if (document.activeElement === document.body) document.querySelector<HTMLElement>(`[data-testid="${aTestId}"]`)?.focus();
    });
/** Every document in a branch, newest first. */
const allIn = ({ docs, folders }: Branch): WorkspaceDoc[] => [...docs, ...folders.flatMap(allIn)].sort((a, b) => b.updated - a.updated);

/** A workspace or a folder, with what the list shows of it. */
interface Branch {
    workspace: Workspace;
    name: string;
    folders: Branch[];
    /** The documents right in it. */
    docs: WorkspaceDoc[];
    /** How many are in it and in the folders under it, and how many of those are found. */
    count: number;
    found: number;
}

/**
 * My workspace (#1610): each workspace as a folder, with its folders and then its documents, the one changed last first, or in one of
 * the other ways to list them (listView). The picked one opens in the screen.
 */
export const LibrarySide = () => {
    const { t, i18n } = useTranslation();
    const shortTime = useShortTime();
    const { docs, workspaces, loading, loadedAt, error, currentId, reload } = useLibrary();
    const showDocument = useShowDocument();
    const openDocument = useOpenDocument();
    const setAsk = useSetRecoilState(gLibraryAsk);
    const sIsScreenOpen = useActiveTabKind() === 'library';
    const [sQuery, setQuery] = useState('');
    const [sKinds, setKinds] = useState<ReadonlySet<string>>(new Set());
    const [sFilterAt, setFilterAt] = useState<Place>();
    const [sMenu, setMenu] = useState<OpenMenu>();
    const [sDialog, setDialog] = useState<OpenDialog>();
    const [sCreated, setCreated] = useState('');
    const { getLocalItem, setLocalItem } = useLocalStorage();
    const [sView, setView] = useState<ListView>(() => keptView(getLocalItem<unknown>(VIEW_KEY)));
    const [sViewAt, setViewAt] = useState<Place>();
    const setTable = useSetRecoilState(gLibraryTable);
    const [sPickedOne, setOne] = useRecoilState(gLibraryOne);
    const [sOneAt, setOneAt] = useState<Place & { width: number }>();
    /** The folder the icons are of; '' at the workspaces. */
    const [sInFolder, setInFolder] = useState('');

    useEffect(() => {
        void reload();
    }, [reload]);

    const sText = sQuery.trim().toLowerCase();
    const sFilter = { text: sQuery, kinds: [...sKinds] };
    const isFound = (aDoc: WorkspaceDoc) => isListed(aDoc, sFilter);
    const sIsLooking = isNarrowed(sFilter);
    // the table of all documents is narrowed with the list, while the list is there
    const setFilter = useSetRecoilState(gLibraryFilter);
    useEffect(() => setFilter({ text: sQuery, kinds: [...sKinds] }), [sQuery, sKinds, setFilter]);
    useEffect(() => () => setFilter(NO_FILTER), [setFilter]);
    const { isFolded, toggle, unfold } = useFolds(sIsLooking ? `${sText}\n${[...sKinds].sort().join()}` : '', undefined, startsShut);
    const { moved, over, rowProps, listProps } = useDragMove(unfold);
    /** `aIsWhole`: with all that is in it, found or not, as what it is in was found by its own name. */
    const branchOf = (aOne: Workspace, aIsWhole = false): Branch | undefined => {
        const name = workspaceName(aOne, t);
        const sInside = withFolders(workspaces, aOne.id);
        const sAll = docs.filter(({ workspace }) => sInside.has(workspace));
        const sFound = sAll.filter(isFound).length;
        const sIsWhole = !sIsLooking || (!sFound && (aIsWhole || (!!sText && name.toLowerCase().includes(sText))));
        const sFolders = workspaces.filter(({ parent }) => parent === aOne.id).flatMap((aFolder) => branchOf(aFolder, sIsWhole) ?? []);
        if (!sIsWhole && !sFound && !sFolders.length) return;
        return {
            workspace: aOne,
            name,
            folders: sFolders,
            docs: sAll.filter((aDoc) => aDoc.workspace === aOne.id && (sIsWhole || isFound(aDoc))),
            count: sAll.length,
            found: sFound,
        };
    };
    const sTops = workspaces.filter(({ parent }) => !parent);
    // the one picked may have been deleted
    const sOne = sTops.find(({ id }) => id === sPickedOne) ?? sTops[0];
    const sOneInside = withFolders(workspaces, sOne.id);
    /** What the view is of. */
    const sScope = sView === 'one' ? docs.filter(({ workspace }) => sOneInside.has(workspace)) : docs;
    const sNamed = sScope.filter((aDoc) => isListed(aDoc, { ...sFilter, kinds: [] }));
    const sFound = sScope.filter(isFound);
    // so may the folder gone into. A search is over every workspace
    const sFolder = sView === 'icon' && !sIsLooking ? workspaces.find(({ id, parent }) => id === sInFolder && parent) : undefined;
    const sShown = sView === 'recent' || sView === 'kind' ? [] : (sFolder ? [sFolder] : sView === 'one' ? [sOne] : sTops).flatMap((aOne) => branchOf(aOne) ?? []);
    const sHasMatch = sShown.length || ((sView === 'recent' || sView === 'kind') && sFound.length);
    // the kinds there are, and any still picked after its last document went
    const sAllKinds = [...new Set([...docs.map(({ kind }) => kind), ...sKinds])].sort((a, b) => kindName(a, t).localeCompare(kindName(b, t)));
    // once read there is always a workspace to show: the default one at least, empty or not
    const sIsUnread = loadedAt === undefined && !docs.length;

    // a document another screen shows may be in a folded workspace, or folder
    const sCurrent = sIsScreenOpen ? docs.find(({ id }) => id === currentId) : undefined;
    const sCurrentKind = sCurrent?.kind ?? '';
    const sCurrentIn = pathOf(workspaces, sCurrent?.workspace)
        .map(({ id }) => id)
        .join();
    useEffect(() => {
        if (!sCurrentIn) return;
        const sPath = sCurrentIn.split(',');
        unfold(...sPath, kindFold(sCurrentKind));
        setOne(sPath[0]);
        setInFolder(sPath.length > 1 ? sPath[sPath.length - 1] : '');
    }, [currentId, sCurrentIn, sCurrentKind, unfold, setOne]);
    // a workspace or folder just made has the focus, for what comes next
    const sList = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!sCreated) return;
        const sFrame = requestAnimationFrame(() => {
            const sRow = [...(sList.current?.querySelectorAll<HTMLElement>('[data-workspace]') ?? [])].find((aRow) => aRow.dataset.workspace === sCreated);
            (sRow?.matches('[data-side-row]') ? sRow : sRow?.querySelector<HTMLElement>('[data-side-row]'))?.focus();
            setCreated('');
        });
        return () => cancelAnimationFrame(sFrame);
    }, [sCreated]);

    const toggleKind = (aKind: string) => {
        const sNext = new Set(sKinds);
        if (!sNext.delete(aKind)) sNext.add(aKind);
        setKinds(sNext);
    };

    const handleOpen = async (aDoc: WorkspaceDoc) => {
        const sResult = await getWorkspaceDoc(aDoc.id).catch(() => undefined);
        if (!sResult) return;
        if (sResult.ok) return openDocument(sResult.data, sResult.data.version, sResult.data.content);
        showTranslatedToast(Toast.error, (t) => t('workspace.library.open.error', { name: aDoc.name, reason: workspaceFailureText(sResult, t) }), { id: 'workspace-open' });
        if (sResult.cause === 'missing') void reload();
    };

    const fromMenu = (aWork: () => void) => () => {
        setMenu(undefined);
        aWork();
    };
    const ask = (kind: 'rename' | 'delete', { id }: WorkspaceDoc) =>
        fromMenu(() => {
            showDocument(id);
            setAsk({ kind, id });
        });

    const menuItems = (aMenu: OpenMenu) => {
        if (aMenu.kind === 'doc') {
            const { doc } = aMenu;
            return (
                <>
                    <ContextMenu.Item onClick={fromMenu(() => void handleOpen(doc))} data-testid="library-menu-open">
                        <LuPencil size={14} />
                        <span>{t('text-editor.edit.label')}</span>
                    </ContextMenu.Item>
                    <ContextMenu.Item onClick={ask('rename', doc)} data-testid="library-menu-rename">
                        <LuTextCursorInput size={14} />
                        <span>{t('explorer.rename.label')}</span>
                    </ContextMenu.Item>
                    {workspaces.length > 1 ? (
                        <ContextMenu.Item onClick={fromMenu(() => setDialog({ kind: 'move', moved: { kind: 'doc', id: doc.id }, name: doc.name }))} data-testid="library-menu-move">
                            <LuFolderInput size={14} />
                            <span>{t('workspace.library.workspace.move.title')}</span>
                        </ContextMenu.Item>
                    ) : null}
                    <hr className={styles.rule} />
                    <ContextMenu.Item onClick={ask('delete', doc)} data-testid="library-menu-delete">
                        <LuTrash2 size={14} />
                        <span>{t('explorer.delete.label')}</span>
                    </ContextMenu.Item>
                </>
            );
        }
        const { workspace } = aMenu;
        if (aMenu.kind === 'add') {
            const sPath = pathOf(workspaces, workspace.id);
            const sIsDeepest = sPath.length > MAX_FOLDER_DEPTH;
            return (
                <>
                    <ContextMenu.Item onClick={fromMenu(() => setDialog({ kind: 'add', workspace: workspace.id }))} data-testid="library-menu-add-document">
                        <LuFilePlus2 size={14} />
                        <span>{t('workspace.library.folder.add-document.label')}</span>
                    </ContextMenu.Item>
                    <ContextMenu.Item
                        disabled={sIsDeepest}
                        onClick={fromMenu(() => {
                            // the new one is to be seen
                            unfold(...sPath.map(({ id }) => id));
                            setDialog({ kind: 'name', parent: workspace.id });
                        })}
                        data-testid="library-menu-add-folder"
                    >
                        <LuFolderPlus size={14} />
                        <span>{t(sIsDeepest ? 'workspace.library.folder.deepest.label' : 'workspace.library.folder.create.title')}</span>
                    </ContextMenu.Item>
                </>
            );
        }
        const sInside = withFolders(workspaces, workspace.id);
        const sHasOtherPlace = !!workspace.parent && workspaces.some(({ id }) => id !== workspace.parent && !sInside.has(id));
        return (
            <>
                <ContextMenu.Item onClick={fromMenu(() => setDialog({ kind: 'name', workspace }))} data-testid="library-menu-rename-workspace">
                    <LuTextCursorInput size={14} />
                    <span>{t('explorer.rename.label')}</span>
                </ContextMenu.Item>
                {sHasOtherPlace ? (
                    <ContextMenu.Item
                        onClick={fromMenu(() => setDialog({ kind: 'move', moved: { kind: 'folder', id: workspace.id }, name: workspaceName(workspace, t) }))}
                        data-testid="library-menu-move-workspace"
                    >
                        <LuFolderInput size={14} />
                        <span>{t('workspace.library.workspace.move.title')}</span>
                    </ContextMenu.Item>
                ) : null}
                <hr className={styles.rule} />
                <ContextMenu.Item
                    disabled={!workspace.parent && workspaces.filter(({ parent }) => !parent).length < 2}
                    onClick={fromMenu(() => setDialog({ kind: 'delete', workspace }))}
                    data-testid="library-menu-delete-workspace"
                >
                    <LuTrash2 size={14} />
                    <span>{t('explorer.delete.label')}</span>
                </ContextMenu.Item>
            </>
        );
    };

    const close = () => setDialog(undefined);
    const handleCreated = (aId: string) => {
        setCreated(aId);
        if (sDialog?.kind === 'name' && !sDialog.parent) setOne(aId);
    };
    const pickView = (aView: ListView) => {
        setViewAt(undefined);
        setView(aView);
        setLocalItem(VIEW_KEY, aView);
    };
    const showTable = () => {
        setViewAt(undefined);
        setTable(true);
        showDocument('');
    };
    const dialog = () => {
        if (!sDialog) return null;
        if (sDialog.kind === 'add') return <AddDocumentModal workspace={sDialog.workspace} onClose={close} />;
        if (sDialog.kind === 'name') return <WorkspaceNameModal workspace={sDialog.workspace} parent={sDialog.parent ?? sDialog.workspace?.parent} onClose={close} onCreated={handleCreated} />;
        if (sDialog.kind === 'delete') return <WorkspaceDeleteModal workspace={sDialog.workspace} onClose={close} />;
        return <MoveModal moved={sDialog.moved} name={sDialog.name} onClose={close} />;
    };

    /** What a row's button opens is under it. */
    const openUnder = (kind: 'workspace' | 'add', workspace: Workspace) => (aEvent: React.MouseEvent<HTMLElement>) => {
        aEvent.stopPropagation();
        setMenu({ kind, workspace, ...under(aEvent.currentTarget) });
    };
    // a button's tooltip goes with the press: it would stay over what opens
    const isOpenMenu = (kind: 'workspace' | 'add', { id }: Workspace) => sMenu?.kind === kind && sMenu.workspace.id === id;
    /** The buttons of a workspace or a folder: what to put in it, and its own menu. */
    const buttons = (workspace: Workspace) => {
        const { id } = workspace;
        const sAddHere = t(workspace.parent ? 'workspace.library.folder.add-here.tooltip' : 'workspace.library.workspace.add-here.tooltip');
        const sMenuLabel = t('workspace.library.workspace.menu.aria-label', { name: workspaceName(workspace, t) });
        return (
            <>
                <Side.ItemAction tooltip={isOpenMenu('add', workspace) ? undefined : sAddHere}>
                    <Button
                        size="side"
                        variant="ghost"
                        className={styles.act}
                        icon={<LuPlus size={16} />}
                        aria-label={sAddHere}
                        aria-haspopup="menu"
                        data-testid={`library-workspace-add-${id}`}
                        onClick={openUnder('add', workspace)}
                    />
                </Side.ItemAction>
                <Side.ItemAction tooltip={isOpenMenu('workspace', workspace) ? undefined : sMenuLabel}>
                    <Button
                        size="side"
                        variant="ghost"
                        className={styles.act}
                        icon={<LuEllipsis size={16} />}
                        aria-label={sMenuLabel}
                        aria-haspopup="menu"
                        data-testid={`library-workspace-menu-${id}`}
                        onClick={openUnder('workspace', workspace)}
                    />
                </Side.ItemAction>
            </>
        );
    };
    const countText = (aCount: number, aFound: number) =>
        sIsLooking && aFound ? `${formatCount(aFound)}/${formatCount(aCount)}` : t('workspace.library.workspace.count.label', { count: aCount, countText: formatCount(aCount) });
    /** How what is dragged would be taken there. */
    const overClass = (aId: string) => (over?.id !== aId ? '' : over.refused ? styles.refused : styles.target);
    const movedClass = (aId: string) => (moved?.id === aId ? styles.moved : undefined);
    const openMenuAt = (aMenu: { kind: 'doc'; doc: WorkspaceDoc } | { kind: 'workspace'; workspace: Workspace }) => (aEvent: React.MouseEvent) => {
        aEvent.preventDefault();
        setMenu({ ...aMenu, x: aEvent.clientX, y: aEvent.clientY });
    };
    /** What a document's row, or its icon, does. */
    const docProps = (aDoc: WorkspaceDoc) => ({
        'data-testid': `library-item-${aDoc.id}`,
        onClick: () => {
            recordDocument(aDoc);
            showDocument(aDoc.id);
        },
        onContextMenu: openMenuAt({ kind: 'doc', doc: aDoc }),
    });
    const isCurrent = (aDoc: WorkspaceDoc) => sIsScreenOpen && aDoc.id === currentId;

    /** Today's by its hour, another by its day: all that one line has room for. */
    const lineTime = (aAt: number) => {
        const sAge = ageOf(aAt);
        if (sAge === 'today') return formatClock(aAt);
        return sAge === 'yesterday' ? ageLabel(sAge) : formatMonthDay(aAt, getLanguage(i18n.resolvedLanguage)?.locale ?? 'en-US');
    };
    const docRow = (aDoc: WorkspaceDoc, aDepth: number) => (
        <div key={aDoc.id} {...rowProps({ kind: 'doc', id: aDoc.id })} className={movedClass(aDoc.id)}>
            <Side.Item depth={aDepth} active={isCurrent(aDoc)} {...docProps(aDoc)}>
                <Side.ItemContent>
                    <Side.ItemIcon>{icons(kindIcon(aDoc.kind))}</Side.ItemIcon>
                    <Side.ItemText description={sView === 'one' ? undefined : shortTime(aDoc.updated)}>{aDoc.name}</Side.ItemText>
                </Side.ItemContent>
                {sView === 'one' ? <Side.ItemMeta>{lineTime(aDoc.updated)}</Side.ItemMeta> : null}
            </Side.Item>
        </div>
    );
    /** Away from the tree: a second line says when it was saved, first, and what it is right in. */
    const placedRow = (aDoc: WorkspaceDoc, aTime: string, aIsOfKind = false) => {
        const sIn = workspaces.find(({ id }) => id === aDoc.workspace);
        return (
            <Side.Item key={aDoc.id} active={isCurrent(aDoc)} depth={aIsOfKind ? 1 : 0} className={aIsOfKind ? styles.ofKind : undefined} {...docProps(aDoc)}>
                <Side.ItemContent>
                    {aIsOfKind ? null : <Side.ItemIcon>{icons(kindIcon(aDoc.kind))}</Side.ItemIcon>}
                    <Side.ItemText description={<span title={pathName(workspaces, aDoc.workspace, t)}>{`${aTime} · ${sIn ? workspaceName(sIn, t) : ''}`}</span>}>{aDoc.name}</Side.ItemText>
                </Side.ItemContent>
            </Side.Item>
        );
    };
    const ageLabel = (aAge: Age) => t(aAge === 'today' || aAge === 'yesterday' ? `workspace.history.${aAge}.label` : `workspace.library.list-view.${aAge}.label`);
    const recent = () =>
        byAge(sFound).map(({ age, docs: aDocs }) => (
            <section key={age} aria-label={ageLabel(age)}>
                <h4 className={styles.age}>{ageLabel(age)}</h4>
                {aDocs.map((aDoc) => placedRow(aDoc, age === 'today' || age === 'yesterday' ? formatClock(aDoc.updated) : shortTime(aDoc.updated)))}
            </section>
        ));
    const kinds = () =>
        [...new Set([...NEW_KINDS, ...sFound.map(({ kind }) => kind)])]
            .map((aKind) => ({ kind: aKind, docs: sFound.filter(({ kind }) => kind === aKind) }))
            .filter(({ docs: aDocs }) => aDocs.length)
            .map(({ kind, docs: aDocs }) => {
                const sIsOpen = !isFolded(kindFold(kind));
                return (
                    <div key={kind} role="group" aria-label={kindName(kind, t)}>
                        <Side.Item data-testid={`library-kind-${kind}`} onClick={() => toggle(kindFold(kind))}>
                            <Side.ItemContent>
                                <Side.ItemIcon>{icons(kindIcon(kind))}</Side.ItemIcon>
                                <Side.ItemText>{kindName(kind, t)}</Side.ItemText>
                            </Side.ItemContent>
                            <Side.ItemMeta>{countText(docs.filter((aDoc) => aDoc.kind === kind).length, aDocs.length)}</Side.ItemMeta>
                            <Side.ItemArrow isOpen={sIsOpen} />
                        </Side.Item>
                        {sIsOpen ? aDocs.map((aDoc) => placedRow(aDoc, shortTime(aDoc.updated), true)) : null}
                    </div>
                );
            });

    /** What an icon is of, whole when it is cut short. */
    const tile = (aIcon: string, aName: string) => (
        <>
            <i aria-hidden>{icons(aIcon)}</i>
            <span>{aName}</span>
        </>
    );
    /** The folders and documents right in a branch, as icons; while something is looked for, every document in it. */
    const tiles = (aBranch: Branch) => (
        <div className={styles.tiles}>
            {(sIsLooking ? [] : aBranch.folders).map(({ workspace, name }) => (
                <div key={workspace.id} {...rowProps({ kind: 'folder', id: workspace.id })} className={movedClass(workspace.id)}>
                    <button
                        type="button"
                        tabIndex={-1}
                        title={name}
                        data-side-row=""
                        data-workspace={workspace.id}
                        className={overClass(workspace.id)}
                        onClick={() => {
                            setInFolder(workspace.id);
                            focusSoon('library-up');
                        }}
                        onContextMenu={openMenuAt({ kind: 'workspace', workspace })}
                        data-testid={`library-folder-${workspace.id}`}
                    >
                        {tile('closedDirectory', name)}
                    </button>
                </div>
            ))}
            {(sIsLooking ? allIn(aBranch) : aBranch.docs).map((aDoc) => (
                <div key={aDoc.id} {...rowProps({ kind: 'doc', id: aDoc.id })} className={movedClass(aDoc.id)}>
                    <button type="button" tabIndex={-1} title={aDoc.name} data-side-row="" aria-current={isCurrent(aDoc) || undefined} {...docProps(aDoc)}>
                        {tile(kindIcon(aDoc.kind), aDoc.name)}
                    </button>
                </div>
            ))}
        </div>
    );
    /** The folder the icons are of: its row goes up to what it is in, and takes what is dragged there. */
    const folderIcons = (aBranch: Branch) => {
        const { workspace, folders, docs: aDocs, count, found } = aBranch;
        const sParent = workspace.parent!;
        return (
            <div key={workspace.id} role="group" aria-label={aBranch.name} data-workspace={workspace.id}>
                <div data-workspace={sParent} className={overClass(sParent)}>
                    <Side.Item
                        className={styles.workspace}
                        tooltip={pathName(workspaces, workspace.id, t)}
                        data-testid="library-up"
                        onClick={() => {
                            const sIsTop = !workspaces.find(({ id }) => id === sParent)?.parent;
                            if (sIsTop) unfold(sParent);
                            setInFolder(sIsTop ? '' : sParent);
                            focusSoon(sIsTop ? `library-workspace-${sParent}` : 'library-up');
                        }}
                        onContextMenu={openMenuAt({ kind: 'workspace', workspace })}
                    >
                        <Side.ItemContent>
                            <Side.ItemIcon>
                                <LuChevronLeft size={16} />
                            </Side.ItemIcon>
                            <Side.ItemText>{shortPathName(workspaces, workspace.id, t)}</Side.ItemText>
                        </Side.ItemContent>
                        <Side.ItemMeta className={styles.count}>{countText(count, found)}</Side.ItemMeta>
                        {buttons(workspace)}
                    </Side.Item>
                </div>
                {folders.length || aDocs.length ? tiles(aBranch) : emptyNote(0)}
            </div>
        );
    };
    const emptyNote = (aDepth: number) => (
        <p className={styles.note} style={{ '--side-depth': aDepth } as CSSProperties}>
            {t('workspace.library.workspace.empty.message')}
        </p>
    );

    /** What is right in a workspace or a folder. */
    const inside = (aBranch: Branch, aDepth: number) => {
        if (!aBranch.folders.length && !aBranch.docs.length) return emptyNote(aDepth);
        if (sView === 'icon') return tiles(aBranch);
        return (
            <>
                {aBranch.folders.map((aFolder) => branch(aFolder, aDepth))}
                {aBranch.docs.map((aDoc) => docRow(aDoc, aDepth))}
            </>
        );
    };
    const branch = (aBranch: Branch, aDepth = 0): ReactNode => {
        const { workspace, name, count, found } = aBranch;
        const { id } = workspace;
        const sIsOpen = !isFolded(id);
        const sRow = (
            <Side.Item
                depth={aDepth}
                data-testid={`library-workspace-${id}`}
                className={styles.workspace}
                onClick={() => toggle(id)}
                onContextMenu={openMenuAt({ kind: 'workspace', workspace })}
            >
                <Side.ItemContent>
                    <Side.ItemIcon>{icons(sIsOpen ? 'openDirectory' : 'closedDirectory')}</Side.ItemIcon>
                    <Side.ItemText>{name}</Side.ItemText>
                </Side.ItemContent>
                <Side.ItemMeta className={styles.count}>{countText(count, found)}</Side.ItemMeta>
                {buttons(workspace)}
                <Side.ItemArrow isOpen={sIsOpen} />
            </Side.Item>
        );
        return (
            <div key={id} role="group" aria-label={name} data-workspace={id} className={overClass(id) || undefined}>
                {workspace.parent ? (
                    <div {...rowProps({ kind: 'folder', id })} className={movedClass(id)}>
                        {sRow}
                    </div>
                ) : (
                    sRow
                )}
                {sIsOpen ? inside(aBranch, aDepth + 1) : null}
            </div>
        );
    };

    /** The one workspace's own row is over the list: it is picked there. */
    const oneInside = (aBranch: Branch) => (
        <div key={aBranch.workspace.id} role="group" aria-label={aBranch.name} data-workspace={aBranch.workspace.id} className={overClass(aBranch.workspace.id) || undefined}>
            {inside(aBranch, 0)}
        </div>
    );
    const listed = () => {
        if (sView === 'recent') return recent();
        if (sView === 'kind') return kinds();
        return sShown.map((aOne) => (sFolder ? folderIcons(aOne) : sView === 'one' ? oneInside(aOne) : branch(aOne)));
    };
    const picker = () => (
        <div className={styles.one} {...listProps}>
            <button
                type="button"
                data-workspace={sOne.id}
                className={overClass(sOne.id) || undefined}
                aria-haspopup="menu"
                aria-expanded={!!sOneAt}
                aria-label={t('workspace.library.list-view.one-pick.aria-label', { name: workspaceName(sOne, t) })}
                data-testid="library-one"
                // before the open menu hears of a press outside it, as the filter's
                onMouseDown={(aEvent) => aEvent.stopPropagation()}
                onClick={(aEvent) => setOneAt(sOneAt ? undefined : { ...under(aEvent.currentTarget), width: aEvent.currentTarget.offsetWidth })}
            >
                <i aria-hidden>{icons('closedDirectory')}</i>
                <span title={workspaceName(sOne, t)}>{workspaceName(sOne, t)}</span>
                <small>{t('workspace.library.versions.total.label', { countText: `${sIsLooking ? `${formatCount(sFound.length)}/` : ''}${formatCount(sScope.length)}` })}</small>
                <LuChevronsUpDown size={14} aria-hidden />
            </button>
            {buttons(sOne)}
            {sOneAt ? (
                <Popover isOpen position={sOneAt} onClose={() => setOneAt(undefined)} closeOnOutsideClick closeOnScroll={false}>
                    <div className={`${styles.menu} ${styles.ones}`} style={{ minWidth: sOneAt.width }} role="menu" aria-label={t('workspace.library.workspace.title')} onKeyDown={moveInMenu} data-testid="library-one-menu">
                        {sTops.map((aOne) => (
                            <button
                                key={aOne.id}
                                type="button"
                                role="menuitemradio"
                                aria-checked={aOne === sOne}
                                autoFocus={aOne === sOne}
                                onClick={() => {
                                    setOne(aOne.id);
                                    setOneAt(undefined);
                                    focusSoon('library-one');
                                }}
                                data-testid={`library-one-${aOne.id}`}
                            >
                                <i aria-hidden>{icons('closedDirectory')}</i>
                                <span title={workspaceName(aOne, t)}>{workspaceName(aOne, t)}</span>
                                {aOne === sOne ? <LuCheck size={16} className={styles.chosen} aria-hidden /> : null}
                            </button>
                        ))}
                    </div>
                </Popover>
            ) : null}
        </div>
    );
    const ViewIcon = VIEW_ICONS[sView];
    const sViewLabel = t('workspace.library.list-view.button.tooltip', { name: t(`workspace.library.list-view.${sView}.label`) });

    return (
        <>
            <div className={styles.search}>
                <LuSearch size={16} aria-hidden />
                <input
                    type="text"
                    value={sQuery}
                    placeholder={t('workspace.library.search.placeholder')}
                    aria-label={t('workspace.library.search.aria-label')}
                    data-testid="library-search"
                    onChange={(aEvent) => setQuery(aEvent.target.value)}
                    onKeyDown={(aEvent) => aEvent.key === 'Escape' && setQuery('')}
                />
                {sAllKinds.length ? (
                    <button
                        type="button"
                        className={sKinds.size || sFilterAt ? styles.on : undefined}
                        aria-label={sKinds.size ? t('workspace.library.filter-picked.aria-label', { countText: sKinds.size }) : t('workspace.library.filter.label')}
                        title={t('workspace.library.filter.label')}
                        aria-haspopup="dialog"
                        aria-expanded={!!sFilterAt}
                        data-testid="library-filter"
                        // before the open menu hears of a press outside it: the same press closes it, and does not open it again
                        onMouseDown={(aEvent) => aEvent.stopPropagation()}
                        onClick={(aEvent) => {
                            const { left, bottom } = aEvent.currentTarget.parentElement!.getBoundingClientRect();
                            setFilterAt(sFilterAt ? undefined : { x: left + 8, y: bottom + 2 });
                        }}
                    >
                        <LuFilter size={16} />
                        {sKinds.size || null}
                    </button>
                ) : null}
            </div>
            {sKinds.size ? (
                <p className={styles.picked} data-testid="library-filter-summary">
                    <span>{t('workspace.library.filter.summary', { kinds: [...sKinds].map((aKind) => kindName(aKind, t)).join(', '), countText: formatCount(sFound.length) })}</span>
                    <button type="button" onClick={() => setKinds(new Set())} data-testid="library-filter-clear">
                        {t('range-editor.clear.label')}
                    </button>
                </p>
            ) : null}
            {sFilterAt ? (
                <KindFilterMenu
                    pPosition={sFilterAt}
                    pKinds={sAllKinds.map((aKind) => ({ kind: aKind, count: sNamed.filter(({ kind }) => kind === aKind).length, picked: sKinds.has(aKind) }))}
                    pOnToggle={toggleKind}
                    pOnClear={() => setKinds(new Set())}
                    pOnClose={() => setFilterAt(undefined)}
                />
            ) : null}
            {sView === 'one' && !sIsUnread ? picker() : null}
            {sViewAt ? <ViewMenu position={sViewAt} view={sView} onPick={pickView} onTable={showTable} onClose={() => setViewAt(undefined)} /> : null}
            <Side.Container data-testid="library-side">
                <Side.Section>
                    <Side.HeaderActions>
                        <Button.Group>
                            <Button
                                // its tooltip goes with the press: over the dialog it would stay
                                key={String(sDialog?.kind === 'name' && !sDialog.parent)}
                                size="side"
                                variant="ghost"
                                icon={<LuPlus size={16} />}
                                isToolTip
                                toolTipContent={t('workspace.library.workspace.create.title')}
                                aria-haspopup="dialog"
                                data-testid="library-add"
                                onClick={() => setDialog({ kind: 'name' })}
                            />
                            <Button
                                key={`view-${!!sViewAt}`}
                                size="side"
                                variant="ghost"
                                icon={<ViewIcon size={16} />}
                                isToolTip={!sViewAt}
                                toolTipContent={sViewLabel}
                                aria-label={sViewLabel}
                                aria-haspopup="menu"
                                aria-expanded={!!sViewAt}
                                data-testid="library-view"
                                onMouseDown={(aEvent) => aEvent.stopPropagation()}
                                onClick={(aEvent) => setViewAt(sViewAt ? undefined : under(aEvent.currentTarget))}
                            />
                            <Side.Refresh data-testid="library-refresh" pLoading={loading} onClick={() => void reload()} />
                        </Button.Group>
                    </Side.HeaderActions>
                    <Side.State
                        data-testid="library-load-error"
                        pLoading={loading}
                        pError={error}
                        pLoadedAt={loadedAt}
                        pIsEmpty={sIsUnread}
                        pEmpty={null}
                        pOnRetry={() => void reload()}
                    />
                    <Side.List>
                        <div ref={sList} {...listProps}>
                            {sIsUnread ? null : listed()}
                            {sHasMatch || sIsUnread ? null : <p className={styles.none}>{t(sIsLooking ? 'workspace.library.no-match.message' : 'workspace.library.workspace.empty.message')}</p>}
                        </div>
                    </Side.List>
                </Side.Section>
            </Side.Container>
            {sMenu ? (
                <ContextMenu
                    // its place is worked out as it opens
                    key={`${sMenu.x},${sMenu.y}`}
                    isOpen
                    position={{ x: sMenu.x, y: sMenu.y }}
                    onClose={() => setMenu(undefined)}
                    data-testid="library-menu"
                >
                    {menuItems(sMenu)}
                </ContextMenu>
            ) : null}
            {dialog()}
        </>
    );
};
