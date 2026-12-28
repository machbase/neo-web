import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCopy, LuPencil, LuPlus, LuRefreshCw, LuTextCursorInput, LuTrash2, LuUndo2, LuUserPlus, LuUsers } from 'react-icons/lu';
import { useRecoilState } from 'recoil';
import type { WorkspaceShare } from '@/api/repository/workspaceAccess';
import { getSharing } from '@/api/repository/workspaceShares';
import { deleteWorkspaceDoc, getWorkspaceDoc, publishWorkspaceDoc, restoreWorkspaceDoc, type WorkspaceDocView } from '@/api/repository/workspaceDocs';
import { requestSidePanel } from '@/components/workspaceNav/useNavActions';
import { Button, Screen, Toast } from '@/design-system/components';
import { LiveText, showTranslatedToast } from '@/i18n/LiveText';
import { gLibraryAsk } from '@/recoil/library';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { useShortTime } from '@/utils/shortTime';
import { AddDocumentModal, useOpenSqlEditor } from './library/AddDocumentModal';
import { ConflictModal, DeleteModal, type Conflict } from './library/DocumentDialogs';
import { isParted } from './library/documentParts';
import { DocumentPreview } from './library/DocumentPreview';
import { ShareModal } from './library/ShareModal';
import { renameDocument } from './library/recentDocument';
import { useDocTab } from './library/useDocTab';
import { useDocument } from './library/useDocument';
import { useLibrary, usePutRow } from './library/useLibrary';
import { useOpenDocument } from './library/useOpenDocument';
import { useRename } from './library/useRename';
import { workspaceFailureText } from './library/workspaceFailure';
import { VersionChanges } from './library/VersionChanges';
import { type VersionChange, compareVersions, describeChange, describeDiff, repeatsBefore, versionBefore, versionChanges } from './library/compareVersions';
import { actionNote, VersionList } from './library/VersionList';
import { Waiting } from './shared/Waiting';
import styles from './library/Library.module.scss';

// My workspace (#1610): the document picked in the side panel (side/Library) — the version on screen over the whole
// width, its versions in a list on the right. Drawn as the mockup (neo-web-1610-시안소스/v3, lib0.js with shv=1), but
// for its right to edit: the accounts a document is shared with only view it, at the version it was shared at last.
// Sharing that version (published, in the table) and restoring make a new one; they and Delete name the version they
// were asked for on, and a newer one stops them.

/** How a version is looked at: what it holds, what it changed from the one before it, what the latest has changed since. */
type Look = 'content' | 'changes' | 'latest';
/** Each with the key of its label. */
const LOOKS: readonly (readonly [Look, string])[] = [
    ['content', 'workspace.library.content.title'],
    ['changes', 'workspace.library.looks.changes.label'],
    ['latest', 'workspace.library.looks.latest.label'],
];
/** The button that reads again what could not be read. */
const RETRY = { size: 'sm', className: styles.action, icon: <LuRefreshCw size={15} /> } as const;

/** Puts the focus back on the screen's title, once what had it is gone. One that has moved on by then stays. */
const focusTitle = () =>
    requestAnimationFrame(() => {
        if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-testid="screen-library"] [data-screen-title]')?.focus();
    });

const CONFLICT_TOASTS: Readonly<Record<Conflict['action'], string>> = {
    restore: 'workspace.library.conflict-restore.error',
    share: 'workspace.library.conflict-share.error',
    'share-latest': 'workspace.library.conflict-share-latest.error',
    delete: 'workspace.library.conflict-delete.error',
    rename: 'workspace.library.conflict-rename.error',
};

export const LibraryScreen = () => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const library = useLibrary();
    const { docs, allowed, loadedAt, loading, error, currentId, reload, put, putShares, drop, pick, reloadShares, sharesUnread } = library;
    const sSummary = docs.find((aDoc) => aDoc.id === currentId);
    const doc = useDocument(currentId, sSummary, !allowed);
    const putRow = usePutRow();
    const openDocument = useOpenDocument();
    const { carryOn } = useDocTab();
    const openSqlEditor = useOpenSqlEditor();
    const [sDialog, setDialog] = useState<{ kind: 'add' } | { kind: 'delete' | 'share'; id: string }>();
    const [sConflict, setConflict] = useState<Conflict>();
    const [sLook, setLook] = useState<{ id: string; look: Look }>({ id: '', look: 'content' });
    // the documents a version is being made of: a ref, for what is pressed in a notification of an earlier render
    const sWorking = useRef(new Set<string>());
    const [, redraw] = useState(0);
    const setBusy = (aId: string, aIsBusy: boolean) => {
        sWorking.current[aIsBusy ? 'add' : 'delete'](aId);
        redraw((aCount) => aCount + 1);
    };
    const sBusy = sWorking.current.has(currentId);

    // the side panel reads the list too; the screen reads it when it is there without the panel
    useEffect(() => {
        if (loadedAt === undefined && !loading) void reload();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // the first is shown until one is picked, and stays when another comes before it. A dialog goes with its document
    useEffect(() => {
        if (currentId) pick((aPicked) => aPicked || currentId);
        setDialog((aDialog) => (aDialog && 'id' in aDialog && aDialog.id !== currentId ? undefined : aDialog));
    }, [currentId, pick]);

    const { view, revision, content, latest, contents, unread } = doc;
    // the list it was picked from may be of an older version, with the name it had
    useEffect(() => {
        if (!view) return;
        renameDocument(view);
        if (sSummary && sSummary.version < view.version) putRow(view);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [view]);
    const isAsked = (aKind: 'delete' | 'share') => sDialog?.kind === aKind && sDialog.id === view?.id;
    const ask = (aKind: 'delete' | 'share') => view && setDialog({ kind: aKind, id: view.id });

    // the version a sharing makes holds what the one before it did: an editor's tab at that one moves on to it, also
    // when its answer was lost and it is only seen now
    useEffect(() => {
        if (view && repeatsBefore(view.changes[0])) carryOn(view);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [view]);
    const sKind = view?.kind ?? '';
    const sIsOld = !!view && revision !== view.version;
    const sKnownDoc = view ?? sSummary;
    // null when only its owner sees it, undefined while that is not known
    const sSharing = sKnownDoc && library.sharingOf(sKnownDoc);

    // how much each version changed: a version stays as it is, so each is worked out once
    const sKnown = useRef({ id: '', changes: new Map<number, VersionChange>() });
    if (sKnown.current.id !== currentId) sKnown.current = { id: currentId, changes: new Map() };
    const sAmounts = useMemo(() => versionChanges(sKind, view?.changes ?? [], contents, unread, sKnown.current.changes), [sKind, view, contents, unread]);

    const sIndex = view?.changes.findIndex((aChange) => aChange.revision === revision) ?? -1;
    const sBefore = view && sIndex >= 0 ? versionBefore(view.changes, revision) : undefined;
    const sLooks = LOOKS.filter(([aLook]) => aLook === 'content' || (aLook === 'changes' ? sBefore !== undefined : sIsOld));
    // the look stays from version to version; one that this version does not have falls back to its nearest
    const sWanted = sLook.id === currentId ? sLook.look : 'content';
    const sLookNow = sLooks.some(([aLook]) => aLook === sWanted) ? sWanted : sWanted !== 'content' && sBefore !== undefined ? 'changes' : 'content';
    const look = (aLook: Look) => setLook({ id: currentId, look: aLook });
    const sSince = useMemo(() => (sLookNow === 'latest' && content !== undefined && latest !== undefined ? compareVersions(sKind, content, latest) : undefined), [sLookNow, sKind, content, latest]);

    /** Reads the document again, as it has moved on. */
    const follow = async (aId: string, aHold: boolean | 'picked') => {
        const sResult = await getWorkspaceDoc(aId).catch(() => undefined);
        if (sResult?.ok) {
            doc.accept(sResult.data, aHold);
            put(sResult.data);
        }
        return sResult;
    };

    /** Someone saved first: the document is read again, and the version on screen stays. */
    const handleConflict = async (aAction: Conflict['action'], aId: string) => {
        // what was saved first may be the sharing itself
        const [sResult] = await Promise.all([follow(aId, true), reloadShares()]);
        if (!doc.isCurrent(aId)) return void showTranslatedToast(Toast.error, (t) => t(CONFLICT_TOASTS[aAction]), { id: 'library-restore' });
        // the accounts picked in the share dialog have nothing to do with the version, unless they were to see this one
        setDialog((aDialog) => (aDialog?.kind === 'share' && aAction !== 'share' ? aDialog : undefined));
        setConflict({ action: aAction, version: sResult?.ok ? sResult.data.version : undefined });
    };

    const rename = useRename({
        view,
        onRenamed: (aDoc) => {
            doc.accept(aDoc);
            put(aDoc);
        },
        onConflict: (aId) => void handleConflict('rename', aId),
        onClosed: focusTitle,
        onBusy: setBusy,
    });

    // asked for in the side panel, which has just picked the document
    const [sAsk, setAsk] = useRecoilState(gLibraryAsk);
    useEffect(() => {
        if (sAsk?.kind !== 'delete' || view?.id !== sAsk.id) return;
        setAsk(undefined);
        setDialog({ kind: 'delete', id: sAsk.id });
    }, [sAsk, setAsk, view?.id]);

    const header = (aTitle: string) => <Screen.Header title={aTitle} />;
    const page = (aHeader: React.ReactNode, aBody: React.ReactNode) => (
        <Screen.Root className={styles.page} data-testid="screen-library">
            {aHeader}
            {aBody}
            {sDialog?.kind === 'add' ? <AddDocumentModal onClose={() => setDialog(undefined)} /> : null}
        </Screen.Root>
    );

    if (!sSummary && !view && loadedAt === undefined)
        return page(
            header(t('workspace.library.title')),
            error ? (
                <Screen.State variant="error" title={t('workspace.library.load.error')} actions={<Button {...RETRY} loading={loading} onClick={() => void reload()}>{t('new-board.try-again.label')}</Button>}>
                    {error}
                </Screen.State>
            ) : null,
        );

    if (!currentId && !allowed)
        return page(
            header(t('workspace.library.title')),
            <Screen.State variant="empty" title={t('workspace.library.shared-none.title')}>
                {t('workspace.library.shared-none.body')}
            </Screen.State>,
        );

    if (!currentId) {
        return page(
            header(t('workspace.library.title')),
            <Screen.State
                variant="empty"
                title={t('workspace.library.empty.title')}
                actions={
                    <>
                        <Button size="sm" className={styles.action} icon={<LuPlus size={15} />} onClick={() => setDialog({ kind: 'add' })} data-testid="library-empty-add">
                            {t('group-widget.add.label')}
                        </Button>
                        <Button variant="secondary" size="sm" className={`${styles.action} ${styles.outlined}`} onClick={openSqlEditor}>
                            {t('workspace.open-sql.label')}
                        </Button>
                    </>
                }
            >
                {t('workspace.library.add.empty.body')}
            </Screen.State>,
        );
    }

    // also one deleted elsewhere: the list was read again without it
    if (view ? !sSummary && loadedAt !== undefined && !loading : doc.failure?.cause === 'missing')
        return page(
            header(sSummary?.name ?? view?.name ?? t('workspace.library.title')),
            <Screen.State
                variant="empty"
                title={t('workspace.library.missing.title')}
                actions={
                    <Button
                        size="sm"
                        className={styles.action}
                        onClick={() => {
                            pick('');
                            void reload();
                            requestSidePanel('LIBRARY');
                        }}
                    >
                        {t('workspace.library.choose.label')}
                    </Button>
                }
            >
                {t(allowed ? 'workspace.library.missing.body' : 'workspace.library.unshared.body')}
            </Screen.State>,
        );

    const sVersion = view?.version ?? sSummary?.version;
    const sName = view?.name ?? sSummary?.name ?? t('workspace.library.title');
    const sChange = view?.changes[sIndex];

    const handleRestore = async (aDoc: WorkspaceDocView, aRevision: number) => {
        if (sWorking.current.has(aDoc.id)) return;
        setBusy(aDoc.id, true);
        const sResult = await restoreWorkspaceDoc(aDoc, aRevision).catch(() => undefined);
        setBusy(aDoc.id, false);
        if (!sResult) return;
        if (!sResult.ok) {
            if (sResult.cause === 'conflict') return handleConflict('restore', aDoc.id);
            if (sResult.cause === 'unread') {
                // the list brings the new version, and the document with it
                void reload();
                return void showTranslatedToast(Toast.error, (t) => t('workspace.library.restore-unread.error', { version: aRevision, reason: workspaceFailureText(sResult, t) }), { id: 'library-restore' });
            }
            showTranslatedToast(Toast.error, (t) => t('workspace.library.restore-version.error', { version: aRevision, reason: workspaceFailureText(sResult, t) }), {
                id: 'library-restore',
                duration: 8000,
                action: { label: <LiveText render={(t) => t('new-board.try-again.label')} />, onClick: () => void handleRestore(aDoc, aRevision) },
            });
            return;
        }
        doc.accept(sResult.data);
        put(sResult.data);
        if (doc.isCurrent(aDoc.id)) {
            look('content');
            focusTitle();
        }
        showTranslatedToast(Toast.success, (t) => t('workspace.library.restore.success', { version: sResult.data.version, source: aRevision }), {
            id: 'library-restore',
            duration: 8000,
            action: { label: <LiveText render={(t) => t('workspace.library.restore.label', { version: aDoc.version })} />, onClick: () => void handleRestore(sResult.data, aDoc.version) },
        });
    };

    /** Makes the latest version the one others see, as a next version. It may be in when it could not be read back: the caller reads the list again. */
    const publish = async (aDoc: WorkspaceDocView) => {
        setBusy(aDoc.id, true);
        const sResult = await publishWorkspaceDoc(aDoc).finally(() => setBusy(aDoc.id, false));
        if (sResult.ok) {
            carryOn(sResult.data);
            doc.accept(sResult.data, 'picked');
            put(sResult.data);
        } else if (sResult.cause === 'unread') carryOn({ id: aDoc.id, name: aDoc.name, version: aDoc.version + 1 });
        // the new version changed nothing: there is only its content to look at
        if ((sResult.ok || sResult.cause === 'unread') && doc.isCurrent(aDoc.id)) look('content');
        return sResult;
    };

    /** Tells who sees the document from now on. */
    const tellShared = (aCount: number, aVersion?: number) =>
        showTranslatedToast(
            Toast.success,
            (t) =>
                !aCount
                    ? t('workspace.library.share-none.success')
                    : aVersion
                      ? t('workspace.library.share-version.success', { count: aCount, version: aVersion })
                      : t('workspace.library.share-latest.success', { count: aCount }),
            { id: 'library-share' },
        );

    /** Who sees the document now, and at which version: the screen goes along when that has moved on. */
    const readSharing = async (aDoc: WorkspaceDocView) => {
        const sResult = await getSharing(aDoc.id).catch(() => undefined);
        if (!sResult) return;
        if (!sResult.ok) {
            // deleted elsewhere: the list is to say so. Otherwise it is not known any more who sees it
            void (sResult.cause === 'missing' ? reload() : reloadShares());
            return sResult;
        }
        putShares(aDoc.id, sResult.data.shares);
        if (sResult.data.version === aDoc.version) return sResult;
        const sFollowed = await follow(aDoc.id, 'picked');
        return sFollowed && !sFollowed.ok ? sFollowed : sFollowed && sResult;
    };

    /** Gives the accounts that see an older version the latest one. */
    const handleShareLatest = async (aDoc: WorkspaceDocView) => {
        if (sWorking.current.has(aDoc.id)) return;
        setBusy(aDoc.id, true);
        // whom to tell of, and whether there is anyone left: another browser may have changed that
        const sSharing = await getSharing(aDoc.id)
            .catch(() => undefined)
            .finally(() => setBusy(aDoc.id, false));
        if (!sSharing) return;
        const sCount = sSharing.ok ? sSharing.data.shares.length : 0;
        if (sSharing.ok) putShares(aDoc.id, sSharing.data.shares);
        const sResult = sCount ? await publish(aDoc).catch(() => undefined) : sSharing;
        if (!sResult) return;
        if (sResult.ok || sResult.cause === 'unread') {
            // the list brings the new version, and the document with it
            if (!sResult.ok) void reload();
            // the button is gone with what it did
            if (doc.isCurrent(aDoc.id)) focusTitle();
            return void tellShared(sCount);
        }
        if (sResult.cause === 'conflict') return handleConflict('share-latest', aDoc.id);
        const sIsGone = sResult.cause === 'missing';
        // asked for and not answered: it may be shared all the same
        const sIsUnanswered = sCount > 0 && sResult.code === 'no-response';
        // the list is to say so
        if (sIsGone || sIsUnanswered) void reload();
        if (sIsUnanswered) return void showTranslatedToast(Toast.error, (t) => t('workspace.library.share-unconfirmed.error'), { id: 'library-share' });
        showTranslatedToast(Toast.error, (t) => t('workspace.library.share-version.error', { version: aDoc.version, reason: workspaceFailureText(sResult, t) }), {
            id: 'library-share',
            duration: 8000,
            action: sIsGone ? undefined : { label: <LiveText render={(t) => t('new-board.try-again.label')} />, onClick: () => void handleShareLatest(aDoc) },
        });
    };

    /** The accounts picked in the share dialog are in. */
    const handleShared = async (aId: string, aShares: WorkspaceShare[], aOlder?: number) => {
        setDialog(undefined);
        putShares(aId, aShares);
        // the version they see may be an older one by now
        const sResult = await reload();
        // the words that opened the dialog are gone with the last account
        focusTitle();
        const sNow = sResult?.ok ? sResult.data.find(({ id }) => id === aId) : undefined;
        // deleted meanwhile: the screen says so
        if (sResult?.ok && !sNow) return;
        tellShared(aShares.length, !sNow ? aOlder : sNow.published === sNow.version ? undefined : sNow.published);
    };

    const handleDelete = async (aDoc: WorkspaceDocView) => {
        const sResult = await deleteWorkspaceDoc(aDoc.id, aDoc.version).catch(() => undefined);
        if (!sResult) return;
        if (!sResult.ok) return sResult.cause === 'conflict' ? void (await handleConflict('delete', aDoc.id)) : sResult;
        setDialog(undefined);
        if (doc.isCurrent(aDoc.id)) pick('');
        drop(aDoc.id);
        focusTitle();
        showTranslatedToast(Toast.success, (t) => t('workspace.library.delete.success', { name: aDoc.name }), { id: 'library-delete' });
    };

    const sRename = <Button variant="ghost" size="icon" className={styles.tool} icon={<LuTextCursorInput size={16} />} isToolTip toolTipContent={t('explorer.rename.label')} disabled={!view || sBusy} onClick={rename.begin} data-testid="library-rename" />;
    const sActions = (
        <>
            <Button variant="secondary" size="sm" className={`${styles.action} ${styles.outlined}`} icon={<LuUserPlus size={15} />} title={t('workspace.library.share.title')} aria-label={t('workspace.library.share.title')} disabled={!view} onClick={() => ask('share')} data-testid="library-share">
                <span className={styles.shareLabel}>{t('workspace.library.share-button.label')}</span>
            </Button>
            <Button variant="ghost" size="icon" className={`${styles.action} ${styles.square}`} icon={<LuTrash2 size={16} />} isToolTip toolTipContent={t('workspace.library.delete.title')} disabled={!view} onClick={() => ask('delete')} data-testid="library-delete" />
            <Button size="sm" className={styles.action} icon={<LuPencil size={15} />} disabled={!view || latest === undefined} onClick={() => view && latest !== undefined && openDocument(view, view.version, latest)} data-testid="library-open">
                {t('text-editor.edit.label')}
            </Button>
        </>
    );

    const sIsReady = content !== undefined;
    const sIsText = !isParted(sKind);
    const sHasList = !!view && view.changes.length > 1;

    const body = () => {
        if (doc.failure)
            return (
                <Screen.State variant="error" title={revision ? t('workspace.library.load-version.error', { version: revision }) : t('workspace.library.load-document.error')} actions={<Button {...RETRY} onClick={() => void doc.retry()}>{t('new-board.try-again.label')}</Button>}>
                    {workspaceFailureText(doc.failure, t)}
                </Screen.State>
            );
        if (content === undefined || !view) return <Waiting label={t('workspace.library.loading.label')} className={styles.waiting} />;
        if (sLookNow === 'latest' && latest !== undefined)
            return (
                <>
                    {sChange && sChange.name !== view.name ? <p className={styles.note}>{t('workspace.library.renamed.summary', { from: sChange.name, to: view.name })}</p> : null}
                    {sSince ? <p className={styles.note}>{t('workspace.library.since.summary', { version: view.version, changes: describeDiff(sSince, t) })}</p> : null}
                    <VersionChanges kind={sKind} from={content} to={latest} versions={{ from: revision, to: view.version }} sameAs={view.version} />
                </>
            );
        if (sLookNow === 'changes' && sBefore !== undefined) {
            const sWas = contents[sBefore];
            if (sWas !== undefined)
                return (
                    <>
                        {sChange?.action === 'rename' ? <p className={styles.note}>{t('workspace.library.renamed.summary', { from: view.changes[sIndex + 1]?.name, to: sChange.name })}</p> : null}
                        <VersionChanges kind={sKind} from={sWas} to={content} versions={{ from: sBefore, to: revision }} sameAs={sBefore} />
                    </>
                );
            if (!(sBefore in unread)) return <Waiting label={t('workspace.library.working-out.label')} className={styles.waiting} />;
            return (
                <Screen.State variant="error" title={t('workspace.library.load-version.error', { version: sBefore })} actions={<Button {...RETRY} onClick={() => void doc.load(sBefore)}>{t('new-board.try-again.label')}</Button>}>
                    {t('workspace.library.worked-out-from.body', { reason: workspaceFailureText(unread[sBefore], t) })}
                </Screen.State>
            );
        }
        if (content === '') return <Screen.State variant="empty" title={t('workspace.library.empty-document.title')}>{t('workspace.library.empty-document.body', { version: revision })}</Screen.State>;
        return <DocumentPreview kind={sKind} content={content} />;
    };

    // a version alone has no list to say how it was made
    const sNotes = !sChange ? [] : !allowed ? [shortTime(sChange.at), t('workspace.library.saved-by.label', { name: sChange.author })] : sHasList ? [shortTime(sChange.at), sChange.author, actionNote(sChange, t)] : [shortTime(sChange.at), sChange.author, actionNote(sChange, t) || describeChange(sAmounts.get(revision) ?? { state: 'pending' }, t)];

    const sMeta = (
        <span className={styles.meta}>
            <span>
                {sVersion ? t('workspace.library.latest.label', { version: sVersion }) : ''}
                {sVersion && (sSharing !== undefined || sharesUnread) ? <i>·</i> : null}
            </span>
            {sSharing ? (
                <button type="button" className={styles.link} title={t('workspace.library.shared-with.label', { names: sSharing.accounts.join(', ') })} disabled={!view} onClick={() => ask('share')} data-testid="library-shared">
                    <LuUsers size={14} aria-hidden />
                    {t(sSharing.version === sVersion ? 'workspace.library.shared-count.label' : 'workspace.library.shared-version.label', { count: sSharing.accounts.length, version: sSharing.version })}
                </button>
            ) : sSharing === null ? (
                <span>{t('workspace.library.private.label')}</span>
            ) : sharesUnread ? (
                <button type="button" className={styles.link} disabled={!view} onClick={() => ask('share')} data-testid="library-shared-unknown">
                    {t('workspace.library.shared-unknown.label')}
                </button>
            ) : null}
        </span>
    );

    return page(
        <Screen.Header title={sName} titleField={rename.field} titleAction={allowed ? sRename : undefined} meta={rename.field ? rename.note : allowed ? sMeta : <span className={styles.meta}>{t('workspace.library.view-only.label')}</span>} actions={allowed ? sActions : undefined} />,
        <div className={styles.document}>
            <section className={styles.main} aria-label={t('workspace.library.content.title')} data-testid="library-content">
                <div className={styles.head}>
                    <p>
                        <b>{revision ? `v${revision}` : ' '}</b>
                        {sNotes.filter(Boolean).map((aNote) => (
                            <span key={aNote}>{aNote}</span>
                        ))}
                    </p>
                    {view ? (
                        <div className={styles.headActions}>
                            {sLooks.length > 1 ? (
                                <div className={styles.segment} role="group" aria-label={t('workspace.library.mode.aria-label')}>
                                    {sLooks.map(([aLook, aLabel]) => (
                                        <button key={aLook} type="button" aria-pressed={aLook === sLookNow} disabled={!sIsReady} onClick={() => look(aLook)} data-testid={`library-look-${aLook}`}>
                                            {t(aLabel)}
                                        </button>
                                    ))}
                                </div>
                            ) : null}
                            {sIsText && content ? (
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className={styles.tool}
                                    icon={<LuCopy size={16} />}
                                    isToolTip
                                    toolTipContent={t('workspace.library.copy.tooltip')}
                                    aria-label={t('workspace.library.copy.tooltip')}
                                    onClick={() => {
                                        ClipboardCopy(content);
                                        showTranslatedToast(Toast.success, (t) => t('workspace.library.copy.success'));
                                    }}
                                    data-testid="library-copy"
                                />
                            ) : null}
                            {sIsOld ? (
                                <Button variant="secondary" size="sm" className={`${styles.action} ${styles.outlined}`} icon={<LuUndo2 size={15} />} loading={sBusy} disabled={!sIsReady} onClick={() => void handleRestore(view, revision)} data-testid="library-restore">
                                    {t('workspace.library.restore.label', { version: revision })}
                                </Button>
                            ) : sSharing && sSharing.version !== revision ? (
                                <Button variant="secondary" size="sm" className={`${styles.action} ${styles.outlined}`} icon={<LuUsers size={15} />} title={t('workspace.library.share-latest.tooltip', { version: sSharing.version })} loading={sBusy} disabled={!sIsReady} onClick={() => void handleShareLatest(view)} data-testid="library-share-latest">
                                    {t('workspace.library.share-latest.label')}
                                </Button>
                            ) : null}
                        </div>
                    ) : null}
                </div>
                <div key={`${currentId}-${revision}-${sLookNow}`} className={`${styles.content} ${sIsText || (sKind === 'wrk' && sLookNow !== 'content') ? styles.lines : ''}`}>
                    {body()}
                </div>
            </section>
            {sHasList ? <VersionList kind={sKind} changes={view.changes} amounts={sAmounts} shared={sSharing?.version} revision={revision} onSelect={doc.select} /> : null}
            {view && isAsked('delete') ? <DeleteModal pDoc={view} pShared={sSharing === null ? 0 : sSharing?.accounts.length} pOnDelete={() => handleDelete(view)} pOnClose={() => setDialog(undefined)} /> : null}
            {view && isAsked('share') ? (
                <ShareModal
                    pDoc={view}
                    pIsShared={!!sSharing}
                    pRead={() => readSharing(view)}
                    pOnPublish={() => publish(view)}
                    pOnConflict={() => void handleConflict('share', view.id)}
                    pOnSaved={(aShares, aOlder) => void handleShared(view.id, aShares, aOlder)}
                    pOnClose={() => {
                        setDialog(undefined);
                        // the dialog may have shown what another browser changed since
                        void reloadShares().then(focusTitle);
                    }}
                />
            ) : null}
            {sConflict ? (
                <ConflictModal
                    pConflict={sConflict}
                    pOnClose={() => {
                        setConflict(undefined);
                        focusTitle();
                    }}
                    pOnShow={() => {
                        setConflict(undefined);
                        look('content');
                        if (view) doc.select(view.version);
                        focusTitle();
                    }}
                />
            ) : null}
        </div>,
    );
};
