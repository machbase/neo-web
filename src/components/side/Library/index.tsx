import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { useSetRecoilState } from 'recoil';
import { LuFilter, LuPencil, LuPlus, LuSearch, LuTextCursorInput, LuTrash2, LuUsers } from 'react-icons/lu';
import { DOCUMENT_OWNER, getWorkspaceDoc, type WorkspaceDoc } from '@/api/repository/workspaceDocs';
import { AddDocumentModal } from '@/components/screens/library/AddDocumentModal';
import { kindIcon, kindName } from '@/components/screens/library/documentKinds';
import { recordDocument } from '@/components/screens/library/recentDocument';
import { useShowDocument } from '@/components/screens/library/useDocTab';
import { useLibrary } from '@/components/screens/library/useLibrary';
import { useOpenDocument } from '@/components/screens/library/useOpenDocument';
import { workspaceFailureText } from '@/components/screens/library/workspaceFailure';
import { formatCount } from '@/components/screens/history/historyModel';
import { Button, ContextMenu, Side, Toast } from '@/design-system/components';
import { useActiveTabKind } from '@/features/tabs/runtime';
import { showTranslatedToast } from '@/i18n/LiveText';
import { gLibraryAsk } from '@/recoil/library';
import { useShortTime } from '@/utils/shortTime';
import icons from '@/utils/icons';
import { KindFilterMenu } from './KindFilterMenu';
import styles from './index.module.scss';

/** My workspace's documents (#1610), the one changed last first. The picked one opens in the screen. */
export const LibrarySide = () => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { docs, allowed, loading, loadedAt, error, currentId, reload, sharingOf } = useLibrary();
    const showDocument = useShowDocument();
    const openDocument = useOpenDocument();
    const setAsk = useSetRecoilState(gLibraryAsk);
    const sIsScreenOpen = useActiveTabKind() === 'library';
    const [sQuery, setQuery] = useState('');
    const [sKinds, setKinds] = useState<ReadonlySet<string>>(new Set());
    const [sFilterAt, setFilterAt] = useState<{ x: number; y: number }>();
    const [sMenu, setMenu] = useState<{ doc: WorkspaceDoc; x: number; y: number }>();
    const [sIsAdding, setIsAdding] = useState(false);

    useEffect(() => {
        void reload();
    }, [reload]);

    const sText = sQuery.trim().toLowerCase();
    // an owner is found by the whole name: a letter of it would find every document
    const sNamed = sText === DOCUMENT_OWNER.toLowerCase() ? docs : docs.filter((aDoc) => aDoc.name.toLowerCase().includes(sText));
    const sFound = sKinds.size ? sNamed.filter(({ kind }) => sKinds.has(kind)) : sNamed;
    // the kinds there are, and any still picked after its last document went
    const sAllKinds = [...new Set([...docs.map(({ kind }) => kind), ...sKinds])].sort((a, b) => kindName(a, t).localeCompare(kindName(b, t)));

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

    const fromMenu = (aWork: (aDoc: WorkspaceDoc) => void) => () => {
        const sDoc = sMenu?.doc;
        setMenu(undefined);
        if (sDoc) aWork(sDoc);
    };
    const ask = (kind: 'rename' | 'delete') =>
        fromMenu(({ id }) => {
            showDocument(id);
            setAsk({ kind, id });
        });

    return (
        <>
            {allowed || docs.length ? (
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
            ) : null}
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
            <Side.Container data-testid="library-side">
                <Side.Section>
                    <Side.HeaderActions>
                        <Button.Group>
                            {allowed ? (
                                <Button
                                    // its tooltip goes with the press: under the dialog it would stay, over the search field
                                    key={String(sIsAdding)}
                                    size="side"
                                    variant="ghost"
                                    icon={<LuPlus size={16} />}
                                    isToolTip
                                    toolTipContent={t('group-widget.add.label')}
                                    data-testid="library-add"
                                    onClick={() => setIsAdding(true)}
                                />
                            ) : null}
                            <Side.Refresh data-testid="library-refresh" pLoading={loading} onClick={() => void reload()} />
                        </Button.Group>
                    </Side.HeaderActions>
                    <Side.State
                        data-testid="library-load-error"
                        pLoading={loading}
                        pError={error}
                        pLoadedAt={loadedAt}
                        pIsEmpty={docs.length === 0}
                        pEmpty={t(allowed ? 'workspace.library.empty.title' : 'workspace.library.shared-none.title')}
                        pOnRetry={() => void reload()}
                    />
                    {sFound.length ? (
                        // the name of a group, not a fold
                        <Side.Title style={{ cursor: 'default' }}>
                            <span>{t(allowed ? 'workspace.library.own.title' : 'workspace.library.shared-in.title')}</span>
                        </Side.Title>
                    ) : null}
                    <Side.List>
                        {sFound.map((aDoc) => {
                            const sAccounts = sharingOf(aDoc)?.accounts;
                            const sShared = sAccounts && t('workspace.library.shared-with.label', { names: sAccounts.join(', ') });
                            return (
                                <Side.Item
                                    key={aDoc.id}
                                    data-testid={`library-item-${aDoc.id}`}
                                    active={sIsScreenOpen && aDoc.id === currentId}
                                    onClick={() => {
                                        recordDocument(aDoc);
                                        showDocument(aDoc.id);
                                    }}
                                    onContextMenu={(aEvent) => {
                                        aEvent.preventDefault();
                                        // one shared with this account can only be viewed
                                        if (!allowed) return;
                                        setMenu({ doc: aDoc, x: aEvent.clientX, y: aEvent.clientY });
                                    }}
                                >
                                    <Side.ItemContent>
                                        <Side.ItemIcon>{icons(kindIcon(aDoc.kind))}</Side.ItemIcon>
                                        <Side.ItemText
                                            description={
                                                allowed
                                                    ? shortTime(aDoc.updated)
                                                    : `${t('workspace.library.shared-by.label', { name: DOCUMENT_OWNER })} · ${shortTime(aDoc.updated)}`
                                            }
                                        >
                                            {aDoc.name}
                                        </Side.ItemText>
                                    </Side.ItemContent>
                                    {sAccounts ? (
                                        <Side.ItemMeta className={styles.shared}>
                                            <span role="img" aria-label={sShared} title={sShared}>
                                                <LuUsers size={14} />
                                                {formatCount(sAccounts.length)}
                                            </span>
                                        </Side.ItemMeta>
                                    ) : null}
                                </Side.Item>
                            );
                        })}
                        {docs.length > 0 && sFound.length === 0 ? <p className={styles.none}>{t('workspace.library.no-match.message')}</p> : null}
                    </Side.List>
                </Side.Section>
            </Side.Container>
            {sMenu ? (
                <ContextMenu isOpen position={{ x: sMenu.x, y: sMenu.y }} onClose={() => setMenu(undefined)} data-testid="library-menu">
                    <ContextMenu.Item onClick={fromMenu((aDoc) => void handleOpen(aDoc))} data-testid="library-menu-open">
                        <LuPencil size={14} />
                        <span>{t('text-editor.edit.label')}</span>
                    </ContextMenu.Item>
                    <ContextMenu.Item onClick={ask('rename')} data-testid="library-menu-rename">
                        <LuTextCursorInput size={14} />
                        <span>{t('explorer.rename.label')}</span>
                    </ContextMenu.Item>
                    <hr className={styles.rule} />
                    <ContextMenu.Item onClick={ask('delete')} data-testid="library-menu-delete">
                        <LuTrash2 size={14} />
                        <span>{t('explorer.delete.label')}</span>
                    </ContextMenu.Item>
                </ContextMenu>
            ) : null}
            {sIsAdding ? <AddDocumentModal onClose={() => setIsAdding(false)} /> : null}
        </>
    );
};
