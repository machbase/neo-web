import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCopy, LuExternalLink, LuHistory, LuPencil, LuPlus, LuRefreshCw, LuSave, LuTextCursorInput, LuTrash2, LuUndo2 } from 'react-icons/lu';
import { useRecoilState, useRecoilValue } from 'recoil';
import { bytesOf, deleteWorkspaceDoc, getWorkspaceDoc, MAX_CONTENT_BYTES, restoreWorkspaceDoc, type WorkspaceDocView } from '@/api/repository/workspaceDocs';
import { requestSidePanel } from '@/components/workspaceNav/useNavActions';
import { Button, Screen, Toast } from '@/design-system/components';
import { useActiveTabKind } from '@/features/tabs/runtime';
import useSaveCommand from '@/hooks/useSaveCommand';
import { LiveText, showTranslatedToast } from '@/i18n/LiveText';
import { gLibraryAsk, gLibraryFilter, gLibraryTable } from '@/recoil/library';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import icons from '@/utils/icons';
import { useShortTime } from '@/utils/shortTime';
import { AddDocumentModal } from './library/AddDocumentModal';
import { BlankKinds } from './library/BlankKinds';
import { ConflictModal, DeleteModal, NewerModal, type Conflict } from './library/DocumentDialogs';
import { DocumentEditor } from './library/DocumentEditor';
import { isParted } from './library/documentParts';
import { DocumentTable } from './library/DocumentTable';
import { DocumentPreview } from './library/DocumentPreview';
import { changeDraft, dropDraft, useDraft } from './library/drafts';
import { recordDocument, renameDocument } from './library/recentDocument';
import { isListed, isNarrowed } from './library/listView';
import { exportName, SaveResultModal, type ExportSource } from './library/SaveResultModal';
import { useDocRuns } from './library/useDocRuns';
import { useDocument } from './library/useDocument';
import { pathName, pathOf, workspaceName, useLibrary, usePutRow } from './library/useLibrary';
import { useOpenDocument } from './library/useOpenDocument';
import { useRename } from './library/useRename';
import { useNewDocument } from './library/useNewDocument';
import { useSaveDraft } from './library/useSaveDraft';
import { workspaceFailureText } from './library/workspaceFailure';
import { VersionChanges } from './library/VersionChanges';
import { type VersionChange, compareVersions, describeDiff, versionBefore, versionChanges } from './library/compareVersions';
import { actionNote, VersionList } from './library/VersionList';
import { MoveModal } from './library/WorkspaceDialogs';
import { formatCount } from './history/historyModel';
import { Waiting } from './shared/Waiting';
import styles from './library/Library.module.scss';
import editor from './library/DocumentEditor.module.scss';

// My workspace (#1610): the document picked in the side panel (side/Library), over the whole width; its versions come in
// a list on the right when they are asked for. A text is changed, run and saved where it is shown (library/DocumentEditor);
// a dashboard, a tag analysis, a worksheet and an analysis are drawn here and changed in their editors. Drawn as the mockup
// (neo-web-1610-시안소스/v3, lib0.js, and 작업공간-편집, we.js), without sharing: a document is its account's alone.
// Saving, restoring and renaming make a new version; they and Delete name the version they were asked for on, and a newer
// one stops them.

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

/** From here on it is said how large a document is: what is over the limit cannot be saved. */
const NEAR_BYTES = 450 * 1024;
const kilobytes = (aBytes: number) => Math.ceil(aBytes / 1024);

/** Puts the focus back on the screen's title, once what had it is gone. One that has moved on by then stays. */
const focusTitle = () =>
    requestAnimationFrame(() => {
        if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-testid="screen-library"] [data-screen-title]')?.focus();
    });

const CONFLICT_TOASTS: Readonly<Record<Conflict['action'], string>> = {
    restore: 'workspace.library.conflict-restore.error',
    delete: 'workspace.library.conflict-delete.error',
    rename: 'workspace.library.conflict-rename.error',
};

export const LibraryScreen = () => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { docs, loadedAt, loading, error, currentId, workspaces, reload, put, drop, pick } = useLibrary();
    const sSummary = docs.find((aDoc) => aDoc.id === currentId);
    const doc = useDocument(currentId, sSummary);
    const putRow = usePutRow();
    const openDocument = useOpenDocument();
    const blank = useNewDocument();
    const [sDialog, setDialog] = useState<{ kind: 'add' } | { kind: 'delete' | 'move'; id: string } | { kind: 'export'; id: string; source: ExportSource }>();
    const [sConflict, setConflict] = useState<Conflict>();
    const [sLook, setLook] = useState<{ id: string; look: Look }>({ id: '', look: 'content' });
    const [sHasVersions, setHasVersions] = useState(false);
    const [sSizes, setSizes] = useState<(string | number)[]>(['42%', '58%']);
    const { runs, times, ...runner } = useDocRuns();
    const sDraft = useDraft(currentId);
    const sIsActive = useActiveTabKind() === 'library';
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

    // the table is asked for in the side panel, and given up for a document
    const [sIsTable, setIsTable] = useRecoilState(gLibraryTable);
    const sFilter = useRecoilValue(gLibraryFilter);
    useEffect(() => {
        if (currentId) setIsTable(false);
    }, [currentId, setIsTable]);

    // a dialog goes with its document
    useEffect(() => {
        setDialog((aDialog) => (aDialog && 'id' in aDialog && aDialog.id !== currentId ? undefined : aDialog));
    }, [currentId]);

    const { view, revision, content, latest, contents, unread } = doc;
    // the list it was picked from may be of an older version, with the name it had
    useEffect(() => {
        if (!view) return;
        renameDocument(view);
        if (sSummary && sSummary.version < view.version) putRow(view);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [view]);
    const sKind = view?.kind ?? '';
    const sIsOld = !!view && revision !== view.version;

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
    const follow = async (aId: string, aHold: boolean) => {
        const sResult = await getWorkspaceDoc(aId).catch(() => undefined);
        if (sResult?.ok) {
            doc.accept(sResult.data, aHold);
            put(sResult.data);
        }
        return sResult;
    };

    /** Someone saved first: the document is read again, and the version on screen stays. */
    const handleConflict = async (aAction: Conflict['action'], aId: string) => {
        const sResult = await follow(aId, true);
        if (!doc.isCurrent(aId)) return void showTranslatedToast(Toast.error, (t) => t(CONFLICT_TOASTS[aAction]), { id: 'library-restore' });
        setDialog(undefined);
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

    const saving = useSaveDraft({
        onSaved: (aDoc) => {
            doc.accept(aDoc);
            put(aDoc);
        },
        onUnread: () => void reload(),
        follow: async (aId) => {
            const sResult = await follow(aId, false);
            return sResult?.ok ? sResult.data : undefined;
        },
    });
    const sText = sDraft?.text ?? latest ?? '';
    // counted only when it may matter: a letter is three bytes at the most
    const sBytes = sText.length * 3 < NEAR_BYTES ? 0 : bytesOf(sText);
    const sIsOver = sBytes > MAX_CONTENT_BYTES;
    const sIsSaving = saving.isSaving(currentId);
    const sCanSave = !!view && !!sDraft && !sIsOver && !sIsOld && !sBusy && !sIsSaving && !isParted(sKind);
    useSaveCommand(() => {
        if (sIsActive && sCanSave && !sDialog && !sConflict && !saving.newer && !rename.field) void saving.save(view);
    });

    // asked for in the side panel, which has just picked the document
    const [sAsk, setAsk] = useRecoilState(gLibraryAsk);
    useEffect(() => {
        if (sAsk?.kind !== 'delete' || view?.id !== sAsk.id) return;
        setAsk(undefined);
        setDialog({ kind: 'delete', id: sAsk.id });
    }, [sAsk, setAsk, view?.id]);

    const copy = (aText: string) => {
        ClipboardCopy(aText);
        showTranslatedToast(Toast.success, (t) => t('workspace.library.copy.success'));
    };

    const header = (aTitle: string) => <Screen.Header title={aTitle} />;
    const page = (aHeader: React.ReactNode, aBody: React.ReactNode) => (
        <Screen.Root className={styles.page} data-testid="screen-library">
            {aHeader}
            {aBody}
            {sDialog?.kind === 'add' ? <AddDocumentModal onClose={() => setDialog(undefined)} /> : null}
            {blank.dialog}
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

    // none is opened by itself: one is picked, or made
    if (!currentId) {
        const sHasDocs = docs.length > 0;
        if (sIsTable && sHasDocs) {
            const sListed = docs.filter((aDoc) => isListed(aDoc, sFilter));
            const sCount = `${isNarrowed(sFilter) ? `${formatCount(sListed.length)}/` : ''}${formatCount(docs.length)}`;
            return page(
                <Screen.Header
                    title={t('workspace.library.table.title')}
                    meta={t('workspace.library.workspace.count.label', { count: docs.length, countText: sCount })}
                    actions={
                        <Button variant="secondary" size="sm" className={`${styles.action} ${styles.outlined}`} icon={<LuPlus size={15} />} onClick={() => setDialog({ kind: 'add' })} data-testid="library-table-add">
                            {t('workspace.library.table.new.label')}
                        </Button>
                    }
                />,
                <DocumentTable
                    docs={sListed}
                    onOpen={(aDoc) => {
                        recordDocument(aDoc);
                        pick(aDoc.id);
                        focusTitle();
                    }}
                />,
            );
        }
        return page(
            header(t('workspace.library.title')),
            <Screen.State
                variant="empty"
                title={t(sHasDocs ? 'workspace.library.unpicked.title' : 'workspace.library.empty.title')}
                actions={
                    <>
                        <BlankKinds disabled={blank.isBusy} onPick={(aKind) => void blank.create(aKind)} testId="library-empty" isTiled />
                        <Button variant="secondary" size="sm" className={`${styles.action} ${styles.outlined}`} icon={<LuPlus size={15} />} disabled={blank.isBusy} onClick={() => setDialog({ kind: 'add' })} data-testid="library-empty-add">
                            {t('workspace.library.new.from-tab.label')}
                        </Button>
                    </>
                }
            >
                {t(sHasDocs ? 'workspace.library.unpicked.body' : 'workspace.library.add.empty.body')}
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
                    <>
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
                        {/* what was not saved has nowhere else to go */}
                        {sDraft ? (
                            <Button variant="secondary" size="sm" className={`${styles.action} ${styles.outlined}`} icon={<LuCopy size={15} />} onClick={() => copy(sDraft.text)} data-testid="library-copy-draft">
                                {t('workspace.library.unsaved.copy.label')}
                            </Button>
                        ) : null}
                    </>
                }
            >
                {t('workspace.library.missing.body')}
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

    const handleDelete = async (aDoc: WorkspaceDocView) => {
        const sResult = await deleteWorkspaceDoc(aDoc.id, aDoc.version).catch(() => undefined);
        if (!sResult) return;
        if (!sResult.ok) return sResult.cause === 'conflict' ? void (await handleConflict('delete', aDoc.id)) : sResult;
        setDialog(undefined);
        if (doc.isCurrent(aDoc.id)) pick('');
        drop(aDoc.id);
        dropDraft(aDoc.id);
        focusTitle();
        showTranslatedToast(Toast.success, (t) => t('workspace.library.delete.success', { name: aDoc.name }), { id: 'library-delete' });
    };

    const sIsText = !isParted(sKind);
    const toggleVersions = () => {
        // the list is opened to see what changed; without it the document itself is there
        if (view) {
            if (sHasVersions) doc.select(view.version);
            look(sHasVersions ? 'content' : 'changes');
        }
        setHasVersions(!sHasVersions);
    };
    /** From the list itself: the focus goes to the button that opens it again. */
    const closeVersions = () => {
        toggleVersions();
        document.querySelector<HTMLElement>('[data-testid="library-show-versions"]')?.focus();
    };
    /** A version is picked to see what it changed, unless it is being compared with the latest. */
    const pickVersion = (aRevision: number) => {
        doc.select(aRevision);
        if (sLookNow !== 'latest') look('changes');
    };
    const goToLatest = () => {
        if (view) doc.select(view.version);
        look('content');
    };
    const discard = () => {
        if (!view || !sDraft) return;
        dropDraft(view.id);
        showTranslatedToast(Toast.info, (t) => t('workspace.library.discard.success'), {
            id: 'library-discard',
            duration: 8000,
            action: { label: <LiveText render={(t) => t('workspace.library.discard.undo.label')} />, onClick: () => changeDraft({ ...view, version: sDraft.base }, sDraft.text) },
        });
    };

    const sRename = <Button variant="ghost" size="icon" className={styles.tool} icon={<LuTextCursorInput size={16} />} isToolTip toolTipContent={t('explorer.rename.label')} disabled={!view || sBusy || sIsSaving} onClick={rename.begin} data-testid="library-rename" />;
    const square = `${styles.action} ${styles.square}`;
    const open = () => view && latest !== undefined && openDocument(view, view.version, latest);
    const sActions = (
        <>
            <Button variant="secondary" size="sm" className={`${styles.action} ${styles.outlined} ${sHasVersions ? styles.pressed : ''}`} icon={<LuHistory size={15} />} aria-pressed={sHasVersions} disabled={!view} onClick={toggleVersions} data-testid="library-show-versions">
                {t('workspace.library.versions.count.label', { number: view?.changes.length ?? '' })}
            </Button>
            {sIsText ? (
                <>
                    <Button variant="ghost" size="icon" className={square} icon={<LuExternalLink size={16} />} isToolTip toolTipContent={t(sDraft ? 'workspace.library.open-tab.unsaved.tooltip' : 'workspace.library.open-tab.tooltip')} disabled={!view || latest === undefined || !!sDraft} onClick={open} data-testid="library-open" />
                    <Button variant="ghost" size="icon" className={square} icon={<LuUndo2 size={16} />} isToolTip toolTipContent={t('workspace.library.discard.tooltip')} disabled={!sDraft || sIsSaving} onClick={discard} data-testid="library-discard" />
                </>
            ) : null}
            <Button variant="ghost" size="icon" className={square} icon={<LuTrash2 size={16} />} isToolTip toolTipContent={t('workspace.library.delete.title')} disabled={!view} onClick={() => view && setDialog({ kind: 'delete', id: view.id })} data-testid="library-delete" />
            {sIsText ? (
                <Button size="sm" className={styles.action} icon={<LuSave size={15} />} loading={sIsSaving} disabled={!sCanSave} onClick={() => view && void saving.save(view)} data-testid="library-save">
                    {t('save-dialog.save.label')}
                </Button>
            ) : (
                <Button size="sm" className={styles.action} icon={<LuPencil size={15} />} disabled={!view || latest === undefined} onClick={open} data-testid="library-open">
                    {t('text-editor.edit.label')}
                </Button>
            )}
        </>
    );

    const sIsReady = content !== undefined;
    const sIsEdited = sIsText && !!view && latest !== undefined && !sIsOld && sLookNow === 'content';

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

    const sNotes = !sChange ? [] : [shortTime(sChange.at), actionNote(sChange, t)];

    // the list tells where it is: the view may be from before it was moved
    const sPath = pathOf(workspaces, sSummary?.workspace);
    const sWorkspace = sPath.at(-1);
    const sPlace = sWorkspace && (
        <>
            <i aria-hidden>{icons('closedDirectory')}</i>
            <span title={pathName(workspaces, sWorkspace.id, t)}>{workspaceName(sWorkspace, t)}</span>
        </>
    );
    const sMeta = (
        <span className={styles.meta}>
            {!sPlace ? null : workspaces.length > 1 ? (
                <button type="button" className={styles.place} title={t('workspace.library.workspace.move.title')} onClick={() => setDialog({ kind: 'move', id: currentId })} data-testid="library-workspace">
                    {sPlace}
                </button>
            ) : (
                <span className={styles.place} data-testid="library-workspace">
                    {sPlace}
                </span>
            )}
            {sVersion ? `${sPlace ? '\u00a0· ' : ''}${t('workspace.library.latest.label', { version: sVersion })}` : ''}
            {sDraft ? <b data-testid="library-unsaved">{`\u00a0· ${t('workspace.library.unsaved.label')}`}</b> : null}
        </span>
    );

    return page(
        <Screen.Header title={sName} titleField={rename.field} titleAction={sRename} meta={rename.field ? rename.note : sMeta} actions={sActions} />,
        <div className={styles.document}>
            <section className={styles.main} aria-label={t('workspace.library.content.title')} data-testid="library-content">
                {sHasVersions ? (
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
                            {sIsText && (sIsEdited ? sText : content) ? (
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className={styles.tool}
                                    icon={<LuCopy size={16} />}
                                    isToolTip
                                    toolTipContent={t('workspace.library.copy.tooltip')}
                                    aria-label={t('workspace.library.copy.tooltip')}
                                    onClick={() => copy(sIsEdited ? sText : (content ?? ''))}
                                    data-testid="library-copy"
                                />
                            ) : null}
                            {sIsOld ? (
                                <Button variant="secondary" size="sm" className={`${styles.action} ${styles.outlined}`} icon={<LuUndo2 size={15} />} loading={sBusy} disabled={!sIsReady || !!sDraft || sIsSaving} title={sDraft ? t('workspace.library.restore.unsaved.tooltip') : undefined} onClick={() => void handleRestore(view, revision)} data-testid="library-restore">
                                    {t('workspace.library.restore.label', { version: revision })}
                                </Button>
                            ) : null}
                        </div>
                    ) : null}
                </div>
                ) : null}
                {sIsOld && sIsText ? (
                    <div className={editor.band} data-testid="library-old">
                        <span>
                            <b>{t('workspace.library.old.title', { version: revision })}</b> {t(sDraft ? 'workspace.library.old.unsaved.body' : 'workspace.library.old.body')}
                        </span>
                        <button type="button" onClick={goToLatest} data-testid="library-to-latest">
                            {t('workspace.library.old.back.label', { version: view?.version })}
                        </button>
                    </div>
                ) : null}
                {sIsEdited && sDraft && sDraft.base !== view.version ? (
                    <p className={editor.band} data-testid="library-newer-band">
                        <span>
                            <b>{t('workspace.library.tab.newer.title', { version: view.version })}</b> {t('workspace.library.tab.newer-edited.body', { version: sDraft.base })}
                        </span>
                    </p>
                ) : null}
                {sIsEdited && sBytes >= NEAR_BYTES ? (
                    <p className={editor.band} data-how={sIsOver ? 'over' : undefined} role={sIsOver ? 'alert' : 'status'} data-testid="library-size">
                        {t(sIsOver ? 'workspace.library.size.over.body' : 'workspace.library.size.near.body', { size: kilobytes(sBytes), most: kilobytes(MAX_CONTENT_BYTES) })}
                    </p>
                ) : null}
                {sIsEdited ? (
                    <DocumentEditor
                        key={currentId}
                        view={view}
                        text={sText}
                        onChange={(aText) => changeDraft({ id: view.id, version: view.version, content: latest }, aText)}
                        run={runs[currentId]}
                        time={times[currentId]}
                        runs={runner}
                        onExport={(aSource) => setDialog({ kind: 'export', id: view.id, source: { ...aSource, name: exportName(view.name) } })}
                        sizes={sSizes}
                        onSizes={setSizes}
                    />
                ) : (
                    <div key={`${currentId}-${revision}-${sLookNow}`} className={`${styles.content} ${sIsText || (sKind === 'wrk' && sLookNow !== 'content') ? styles.lines : ''}`}>
                        {body()}
                    </div>
                )}
            </section>
            {sHasVersions && view ? <VersionList kind={sKind} changes={view.changes} amounts={sAmounts} revision={revision} onSelect={pickVersion} onClose={closeVersions} /> : null}
            {view && sDialog?.kind === 'delete' && sDialog.id === view.id ? <DeleteModal pDoc={view} pOnDelete={() => handleDelete(view)} pOnClose={() => setDialog(undefined)} /> : null}
            {sSummary && sDialog?.kind === 'move' && sDialog.id === sSummary.id ? <MoveModal moved={{ kind: 'doc', id: sSummary.id }} name={sSummary.name} onClose={() => setDialog(undefined)} /> : null}
            {sDialog?.kind === 'export' && sDialog.id === currentId ? <SaveResultModal source={sDialog.source} onClose={() => setDialog(undefined)} /> : null}
            {view && saving.newer?.id === view.id ? (
                <NewerModal
                    base={saving.newer.base}
                    latest={saving.newer.latest}
                    isSaving={sIsSaving}
                    onSave={() => void saving.save(view, saving.newer?.latest)}
                    onOpen={() => saving.discard(view.id)}
                    onClose={saving.closeNewer}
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
                        goToLatest();
                        focusTitle();
                    }}
                />
            ) : null}
        </div>,
    );
};
