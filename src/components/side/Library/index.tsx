import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useSetRecoilState } from 'recoil';
import { LuEllipsis, LuFilePlus2, LuFilter, LuFolderInput, LuFolderPlus, LuPencil, LuPlus, LuSearch, LuTextCursorInput, LuTrash2 } from 'react-icons/lu';
import { getWorkspaceDoc, withFolders, type Workspace, type WorkspaceDoc } from '@/api/repository/workspaceDocs';
import { AddDocumentModal } from '@/components/screens/library/AddDocumentModal';
import { kindIcon, kindName } from '@/components/screens/library/documentKinds';
import { recordDocument } from '@/components/screens/library/recentDocument';
import { useShowDocument } from '@/components/screens/library/useDocTab';
import { pathOf, useLibrary, workspaceName } from '@/components/screens/library/useLibrary';
import { useOpenDocument } from '@/components/screens/library/useOpenDocument';
import { workspaceFailureText } from '@/components/screens/library/workspaceFailure';
import { MAX_FOLDER_DEPTH, type Moved } from '@/components/screens/library/useMove';
import { MoveModal, WorkspaceDeleteModal, WorkspaceNameModal } from '@/components/screens/library/WorkspaceDialogs';
import { formatCount } from '@/components/screens/history/historyModel';
import { Button, ContextMenu, Side, Toast } from '@/design-system/components';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { showTranslatedToast } from '@/i18n/LiveText';
import { gLibraryAsk } from '@/recoil/library';
import { useShortTime } from '@/utils/shortTime';
import icons from '@/utils/icons';
import { useFolds } from '../Catalog/useFolds';
import { KindFilterMenu } from './KindFilterMenu';
import { useDragMove } from './useDragMove';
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

/** Every workspace starts folded. */
const startsShut = () => true;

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

/** My workspace (#1610): each workspace as a folder, with its folders and then its documents, the one changed last first. The picked one opens in the screen. */
export const LibrarySide = () => {
    const { t } = useTranslation();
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

    useEffect(() => {
        void reload();
    }, [reload]);

    const sText = sQuery.trim().toLowerCase();
    const sNamed = docs.filter((aDoc) => aDoc.name.toLowerCase().includes(sText));
    const isFound = (aDoc: WorkspaceDoc) => aDoc.name.toLowerCase().includes(sText) && (!sKinds.size || sKinds.has(aDoc.kind));
    const sIsLooking = !!sText || sKinds.size > 0;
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
    const sShown = workspaces.filter(({ parent }) => !parent).flatMap((aOne) => branchOf(aOne) ?? []);
    const sFoundCount = docs.filter(isFound).length;
    // the kinds there are, and any still picked after its last document went
    const sAllKinds = [...new Set([...docs.map(({ kind }) => kind), ...sKinds])].sort((a, b) => kindName(a, t).localeCompare(kindName(b, t)));
    // once read there is always a workspace to show: the default one at least, empty or not
    const sIsUnread = loadedAt === undefined && !docs.length;

    // a document another screen shows may be in a folded workspace, or folder
    const sCurrentIn = pathOf(workspaces, sIsScreenOpen ? docs.find(({ id }) => id === currentId)?.workspace : undefined)
        .map(({ id }) => id)
        .join();
    useEffect(() => {
        if (sCurrentIn) unfold(...sCurrentIn.split(','));
    }, [currentId, sCurrentIn, unfold]);
    // a workspace or folder just made has the focus, for what comes next
    const sList = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!sCreated) return;
        const sFrame = requestAnimationFrame(() => {
            const sRow = [...(sList.current?.querySelectorAll<HTMLElement>('[data-workspace]') ?? [])].find((aRow) => aRow.dataset.workspace === sCreated);
            sRow?.querySelector<HTMLElement>('[data-side-row]')?.focus();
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
    const dialog = () => {
        if (!sDialog) return null;
        if (sDialog.kind === 'add') return <AddDocumentModal workspace={sDialog.workspace} onClose={close} />;
        if (sDialog.kind === 'name') return <WorkspaceNameModal workspace={sDialog.workspace} parent={sDialog.parent ?? sDialog.workspace?.parent} onClose={close} onCreated={setCreated} />;
        if (sDialog.kind === 'delete') return <WorkspaceDeleteModal workspace={sDialog.workspace} onClose={close} />;
        return <MoveModal moved={sDialog.moved} name={sDialog.name} onClose={close} />;
    };

    /** What a row's button opens is under it. */
    const openUnder = (kind: 'workspace' | 'add', workspace: Workspace) => (aEvent: React.MouseEvent<HTMLElement>) => {
        aEvent.stopPropagation();
        setMenu({ kind, workspace, ...under(aEvent.currentTarget) });
    };
    const branch = ({ workspace, name, folders, docs: aDocs, count, found }: Branch, aDepth = 0): ReactNode => {
        const { id } = workspace;
        const sIsOpen = !isFolded(id);
        const sCount = formatCount(count);
        // a button's tooltip goes with the press: it would stay over what opens
        const isOpenMenu = (kind: 'workspace' | 'add') => sMenu?.kind === kind && sMenu.workspace.id === id;
        const sAddHere = t(workspace.parent ? 'workspace.library.folder.add-here.tooltip' : 'workspace.library.workspace.add-here.tooltip');
        const sMenuLabel = t('workspace.library.workspace.menu.aria-label', { name });
        const sRow = (
            <Side.Item
                depth={aDepth}
                data-testid={`library-workspace-${id}`}
                className={styles.workspace}
                onClick={() => toggle(id)}
                onContextMenu={(aEvent) => {
                    aEvent.preventDefault();
                    setMenu({ kind: 'workspace', workspace, x: aEvent.clientX, y: aEvent.clientY });
                }}
            >
                <Side.ItemContent>
                    <Side.ItemIcon>{icons(sIsOpen ? 'openDirectory' : 'closedDirectory')}</Side.ItemIcon>
                    <Side.ItemText>{name}</Side.ItemText>
                </Side.ItemContent>
                <Side.ItemMeta className={styles.count}>
                    {sIsLooking && found ? `${formatCount(found)}/${sCount}` : t('workspace.library.workspace.count.label', { count, countText: sCount })}
                </Side.ItemMeta>
                <Side.ItemAction tooltip={isOpenMenu('add') ? undefined : sAddHere}>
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
                <Side.ItemAction tooltip={isOpenMenu('workspace') ? undefined : sMenuLabel}>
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
                <Side.ItemArrow isOpen={sIsOpen} />
            </Side.Item>
        );
        return (
            <div key={id} role="group" aria-label={name} data-workspace={id} className={over?.id === id ? (over.refused ? styles.refused : styles.target) : undefined}>
                {workspace.parent ? (
                    <div {...rowProps({ kind: 'folder', id })} className={moved?.id === id ? styles.moved : undefined}>
                        {sRow}
                    </div>
                ) : (
                    sRow
                )}
                {sIsOpen ? (
                    <>
                        {folders.map((aFolder) => branch(aFolder, aDepth + 1))}
                        {aDocs.map((aDoc) => (
                            <div key={aDoc.id} {...rowProps({ kind: 'doc', id: aDoc.id })} className={moved?.id === aDoc.id ? styles.moved : undefined}>
                                <Side.Item
                                    depth={aDepth + 1}
                                    data-testid={`library-item-${aDoc.id}`}
                                    active={sIsScreenOpen && aDoc.id === currentId}
                                    onClick={() => {
                                        recordDocument(aDoc);
                                        showDocument(aDoc.id);
                                    }}
                                    onContextMenu={(aEvent) => {
                                        aEvent.preventDefault();
                                        setMenu({ kind: 'doc', doc: aDoc, x: aEvent.clientX, y: aEvent.clientY });
                                    }}
                                >
                                    <Side.ItemContent>
                                        <Side.ItemIcon>{icons(kindIcon(aDoc.kind))}</Side.ItemIcon>
                                        <Side.ItemText description={shortTime(aDoc.updated)}>{aDoc.name}</Side.ItemText>
                                    </Side.ItemContent>
                                </Side.Item>
                            </div>
                        ))}
                        {folders.length || aDocs.length ? null : (
                            <p className={styles.note} style={{ '--side-depth': aDepth + 1 } as CSSProperties}>
                                {t('workspace.library.workspace.empty.message')}
                            </p>
                        )}
                    </>
                ) : null}
            </div>
        );
    };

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
                    <span>{t('workspace.library.filter.summary', { kinds: [...sKinds].map((aKind) => kindName(aKind, t)).join(', '), countText: formatCount(sFoundCount) })}</span>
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
                            {sIsUnread
                                ? null
                                : sShown.map((aOne) => branch(aOne))}
                            {sIsLooking && !sShown.length && !sIsUnread ? <p className={styles.none}>{t('workspace.library.no-match.message')}</p> : null}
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
