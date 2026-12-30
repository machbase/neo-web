import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { useSetRecoilState } from 'recoil';
import { LuEllipsis, LuFilePlus2, LuFilter, LuFolderInput, LuFolderPlus, LuPencil, LuPlus, LuSearch, LuTextCursorInput, LuTrash2 } from 'react-icons/lu';
import { getWorkspaceDoc, type Workspace, type WorkspaceDoc } from '@/api/repository/workspaceDocs';
import { AddDocumentModal } from '@/components/screens/library/AddDocumentModal';
import { kindIcon, kindName } from '@/components/screens/library/documentKinds';
import { recordDocument } from '@/components/screens/library/recentDocument';
import { useShowDocument } from '@/components/screens/library/useDocTab';
import { useLibrary, workspaceName } from '@/components/screens/library/useLibrary';
import { useNewDocument } from '@/components/screens/library/useNewDocument';
import { useOpenDocument } from '@/components/screens/library/useOpenDocument';
import { workspaceFailureText } from '@/components/screens/library/workspaceFailure';
import { MoveDocumentModal, WorkspaceDeleteModal, WorkspaceNameModal } from '@/components/screens/library/WorkspaceDialogs';
import { formatCount } from '@/components/screens/history/historyModel';
import { Button, ContextMenu, Side, Toast } from '@/design-system/components';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { showTranslatedToast } from '@/i18n/LiveText';
import { gLibraryAsk } from '@/recoil/library';
import { useShortTime } from '@/utils/shortTime';
import icons from '@/utils/icons';
import { useFolds } from '../Catalog/useFolds';
import { KindFilterMenu } from './KindFilterMenu';
import styles from './index.module.scss';

type Place = { x: number; y: number };
/** A menu: of a document, of a workspace, or (`add`) of the panel's own button. */
type OpenMenu = Place & ({ kind: 'doc'; doc: WorkspaceDoc } | { kind: 'workspace'; workspace: Workspace } | { kind: 'add' });
type OpenDialog =
    | { kind: 'add'; workspace?: string }
    | { kind: 'name'; workspace?: Workspace }
    | { kind: 'delete'; workspace: Workspace }
    | { kind: 'move'; doc: WorkspaceDoc };

/** Under the button pressed, at its left edge. */
const under = (aButton: HTMLElement): Place => {
    const { left, bottom } = aButton.getBoundingClientRect();
    return { x: left, y: bottom + 2 };
};

/** My workspace (#1610): each workspace as a folder, with its documents, the one changed last first. The picked one opens in the screen. */
export const LibrarySide = () => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { docs, workspaces, currentWorkspace, loading, loadedAt, error, currentId, reload } = useLibrary();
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
    const blank = useNewDocument();

    useEffect(() => {
        void reload();
    }, [reload]);

    const sText = sQuery.trim().toLowerCase();
    const sNamed = docs.filter((aDoc) => aDoc.name.toLowerCase().includes(sText));
    const isFound = (aDoc: WorkspaceDoc) => aDoc.name.toLowerCase().includes(sText) && (!sKinds.size || sKinds.has(aDoc.kind));
    const sIsLooking = !!sText || sKinds.size > 0;
    const { isFolded, toggle, unfold } = useFolds(sIsLooking ? `${sText}\n${[...sKinds].sort().join()}` : '');
    const sRows = workspaces.map((aOne) => {
        const sAll = docs.filter(({ workspace }) => workspace === aOne.id);
        const sFound = sAll.filter(isFound);
        const name = workspaceName(aOne, t);
        // found by its own name: with all that is in it
        const isNamed = !!sText && name.toLowerCase().includes(sText);
        return { workspace: aOne, name, all: sAll, found: sFound, isShown: !sIsLooking || !!sFound.length || isNamed };
    });
    const sShown = sRows.filter(({ isShown }) => isShown);
    const sFoundCount = sRows.reduce((aSum, { found }) => aSum + found.length, 0);
    // the kinds there are, and any still picked after its last document went
    const sAllKinds = [...new Set([...docs.map(({ kind }) => kind), ...sKinds])].sort((a, b) => kindName(a, t).localeCompare(kindName(b, t)));
    // once read there is always a workspace to show: the default one at least, empty or not
    const sIsUnread = loadedAt === undefined && !docs.length;

    // a document another screen shows may be in a folded workspace
    const sCurrentIn = sIsScreenOpen ? docs.find(({ id }) => id === currentId)?.workspace : undefined;
    useEffect(() => {
        if (sCurrentIn) unfold(sCurrentIn);
    }, [currentId, sCurrentIn, unfold]);
    // a workspace just made has the focus, for what comes next: it is the last of the list
    const sList = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!sCreated) return;
        const sFrame = requestAnimationFrame(() => {
            const sRow = [...(sList.current?.querySelectorAll<HTMLElement>('[data-workspace]') ?? [])].find((aRow) => aRow.dataset.workspace === sCreated);
            (sRow?.firstElementChild as HTMLElement | null)?.focus();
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
                        <ContextMenu.Item onClick={fromMenu(() => setDialog({ kind: 'move', doc }))} data-testid="library-menu-move">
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
        const sIn = aMenu.kind === 'workspace' ? aMenu.workspace : undefined;
        const sAdd = (
            <>
                {['sql', 'tql'].map((aKind) => (
                    <ContextMenu.Item key={aKind} onClick={fromMenu(() => void blank.create(aKind, sIn?.id))} data-testid={`library-menu-new-${aKind}`}>
                        {icons(kindIcon(aKind))}
                        <span>{t('workspace.library.new.kind.label', { kind: kindName(aKind, t) })}</span>
                    </ContextMenu.Item>
                ))}
                <ContextMenu.Item onClick={fromMenu(() => setDialog({ kind: 'add', workspace: sIn?.id ?? currentWorkspace }))} data-testid="library-menu-add">
                    <LuFilePlus2 size={14} />
                    <span>{t('workspace.library.new.more.label')}</span>
                </ContextMenu.Item>
                <hr className={styles.rule} />
            </>
        );
        if (!sIn)
            return (
                <>
                    {sAdd}
                    <ContextMenu.Item onClick={fromMenu(() => setDialog({ kind: 'name' }))} data-testid="library-menu-new-workspace">
                        <LuFolderPlus size={14} />
                        <span>{t('workspace.library.workspace.create.title')}</span>
                    </ContextMenu.Item>
                </>
            );
        return (
            <>
                {sAdd}
                <ContextMenu.Item onClick={fromMenu(() => setDialog({ kind: 'name', workspace: sIn }))} data-testid="library-menu-rename-workspace">
                    <LuTextCursorInput size={14} />
                    <span>{t('explorer.rename.label')}</span>
                </ContextMenu.Item>
                <hr className={styles.rule} />
                <ContextMenu.Item
                    disabled={workspaces.length < 2}
                    onClick={fromMenu(() => setDialog({ kind: 'delete', workspace: sIn }))}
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
        if (!sDialog) return blank.dialog;
        if (sDialog.kind === 'add') return <AddDocumentModal workspace={sDialog.workspace} onClose={close} />;
        if (sDialog.kind === 'name') return <WorkspaceNameModal workspace={sDialog.workspace} onClose={close} onCreated={setCreated} />;
        if (sDialog.kind === 'delete') return <WorkspaceDeleteModal workspace={sDialog.workspace} onClose={close} />;
        return <MoveDocumentModal doc={sDialog.doc} onClose={close} />;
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
                                // its tooltip goes with the press: under the menu it would stay
                                key={String(sMenu?.kind === 'add')}
                                size="side"
                                variant="ghost"
                                icon={<LuPlus size={16} />}
                                isToolTip
                                toolTipContent={t('group-widget.add.label')}
                                aria-haspopup="menu"
                                aria-expanded={sMenu?.kind === 'add'}
                                data-testid="library-add"
                                onClick={(aEvent) => setMenu({ kind: 'add', ...under(aEvent.currentTarget) })}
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
                        <div ref={sList}>
                            {sIsUnread
                                ? null
                                : sShown.map(({ workspace, name, all, found }) => {
                                      const { id } = workspace;
                                      const sIsOpen = !isFolded(id);
                                      const sDocs = found.length || !sIsLooking ? found : all;
                                      const sCount = formatCount(all.length);
                                      // a button's tooltip goes with the press: it would stay over what opens
                                      const sIsAdding = sDialog?.kind === 'add' && sDialog.workspace === id;
                                      const sIsMenuOpen = sMenu?.kind === 'workspace' && sMenu.workspace.id === id;
                                      return (
                                          <div key={id} role="group" aria-label={name} data-workspace={id}>
                                              <Side.Item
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
                                                      {sIsLooking && found.length
                                                          ? `${formatCount(found.length)}/${sCount}`
                                                          : t('workspace.library.workspace.count.label', { count: all.length, countText: sCount })}
                                                  </Side.ItemMeta>
                                                  <Side.ItemAction tooltip={sIsAdding ? undefined : t('workspace.library.workspace.add-here.tooltip')}>
                                                      <Button
                                                          size="side"
                                                          variant="ghost"
                                                          className={styles.act}
                                                          icon={<LuPlus size={16} />}
                                                          aria-label={t('workspace.library.workspace.add-here.tooltip')}
                                                          data-testid={`library-workspace-add-${id}`}
                                                          onClick={(aEvent) => {
                                                              aEvent.stopPropagation();
                                                              setDialog({ kind: 'add', workspace: id });
                                                          }}
                                                      />
                                                  </Side.ItemAction>
                                                  <Side.ItemAction tooltip={sIsMenuOpen ? undefined : t('workspace.library.workspace.menu.aria-label', { name })}>
                                                      <Button
                                                          size="side"
                                                          variant="ghost"
                                                          className={styles.act}
                                                          icon={<LuEllipsis size={16} />}
                                                          aria-label={t('workspace.library.workspace.menu.aria-label', { name })}
                                                          aria-haspopup="menu"
                                                          data-testid={`library-workspace-menu-${id}`}
                                                          onClick={(aEvent) => {
                                                              aEvent.stopPropagation();
                                                              setMenu({ kind: 'workspace', workspace, ...under(aEvent.currentTarget) });
                                                          }}
                                                      />
                                                  </Side.ItemAction>
                                                  <Side.ItemArrow isOpen={sIsOpen} />
                                              </Side.Item>
                                              {!sIsOpen
                                                  ? null
                                                  : sDocs.map((aDoc) => (
                                                        <Side.Item
                                                            key={aDoc.id}
                                                            depth={1}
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
                                                    ))}
                                              {sIsOpen && !all.length ? <p className={styles.note}>{t('workspace.library.workspace.empty.message')}</p> : null}
                                          </div>
                                      );
                                  })}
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
