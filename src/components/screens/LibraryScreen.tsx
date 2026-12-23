import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCopy, LuPencil, LuPlus, LuTextCursorInput, LuTrash2, LuUndo2 } from 'react-icons/lu';
import { useRecoilState } from 'recoil';
import { deleteWorkspaceDoc, getWorkspaceDoc, restoreWorkspaceDoc, type WorkspaceDocView } from '@/api/repository/workspaceDocs';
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
import { useDocument } from './library/useDocument';
import { useLibrary } from './library/useLibrary';
import { useOpenDocument } from './library/useOpenDocument';
import { useRename } from './library/useRename';
import { workspaceFailureText } from './library/workspaceFailure';
import { VersionChanges } from './library/VersionChanges';
import { compareVersions, describeChange, describeDiff, versionChanges, type VersionChange } from './library/compareVersions';
import { actionNote, VersionList } from './library/VersionList';
import styles from './library/Library.module.scss';

// My workspace (#1610): the document picked in the side panel (side/Library) — the version on screen over the whole
// width, its versions in a list on the right. Drawn as the mockup (neo-web-1610-시안소스/v3, lib0.js) without its
// accounts and Publish button: a document can be shared once the database supports it. Restoring makes a new version;
// it and Delete name the version they were asked for on, and a newer one stops them.

/** How a version is looked at: what it holds, what it changed from the one before it, what the latest has changed since. */
type Look = 'content' | 'changes' | 'latest';
/** Each with the key of its label. */
const LOOKS: readonly (readonly [Look, string])[] = [
    ['content', 'workspace.library.content.title'],
    ['changes', 'workspace.library.looks.changes.label'],
    ['latest', 'workspace.library.looks.latest.label'],
];

const Waiting = ({ label }: { label: string }) => (
    <div className={styles.waiting} role="status" aria-label={label}>
        {[38, 62, 30, 54, 46, 26].map((aWidth) => (
            <i key={aWidth} style={{ width: `${aWidth}%` }} />
        ))}
    </div>
);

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
    const library = useLibrary();
    const { docs, allowed, loadedAt, loading, error, currentId, reload, put, drop, pick } = library;
    const sSummary = docs.find((aDoc) => aDoc.id === currentId);
    const doc = useDocument(currentId, sSummary);
    const openDocument = useOpenDocument();
    const openSqlEditor = useOpenSqlEditor();
    const [sDialog, setDialog] = useState<'delete' | 'add'>();
    const [sConflict, setConflict] = useState<Conflict>();
    const [sLook, setLook] = useState<{ id: string; look: Look }>({ id: '', look: 'content' });
    const [sBusy, setBusy] = useState(false);

    // the side panel reads the list too; the screen reads it when it is there without the panel
    useEffect(() => {
        if (loadedAt === undefined && !loading) void reload();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const { view, revision, content, latest, contents, unread } = doc;
    const sKind = view?.kind ?? '';
    const sIsOld = !!view && revision !== view.version;

    // how much each version changed: a version stays as it is, so each is worked out once
    const sKnown = useRef({ id: '', changes: new Map<number, VersionChange>() });
    if (sKnown.current.id !== currentId) sKnown.current = { id: currentId, changes: new Map() };
    const sAmounts = useMemo(() => versionChanges(sKind, view?.changes ?? [], contents, unread, sKnown.current.changes), [sKind, view, contents, unread]);

    const sIndex = view?.changes.findIndex((aChange) => aChange.revision === revision) ?? -1;
    const sBefore = sIndex < 0 ? undefined : view?.changes[sIndex + 1]?.revision;
    const sLooks = LOOKS.filter(([aLook]) => aLook === 'content' || (aLook === 'changes' ? sBefore !== undefined : sIsOld));
    // the look stays from version to version; one that this version does not have falls back to its nearest
    const sWanted = sLook.id === currentId ? sLook.look : 'content';
    const sLookNow = sLooks.some(([aLook]) => aLook === sWanted) ? sWanted : sWanted !== 'content' && sBefore !== undefined ? 'changes' : 'content';
    const look = (aLook: Look) => setLook({ id: currentId, look: aLook });
    const sSince = useMemo(() => (sLookNow === 'latest' && content !== undefined && latest !== undefined ? compareVersions(sKind, content, latest) : undefined), [sLookNow, sKind, content, latest]);

    /** Someone saved first: the document is read again, and the version on screen stays. */
    const handleConflict = async (aAction: Conflict['action'], aId: string) => {
        const sResult = await getWorkspaceDoc(aId).catch(() => undefined);
        if (sResult?.ok) {
            doc.accept(sResult.data, true);
            put(sResult.data);
        }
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
    });

    // asked for in the side panel, which has just picked the document
    const [sAsk, setAsk] = useRecoilState(gLibraryAsk);
    useEffect(() => {
        if (sAsk?.kind !== 'delete' || view?.id !== sAsk.id) return;
        setAsk(undefined);
        setDialog('delete');
    }, [sAsk, setAsk, view?.id]);

    const header = (aTitle: string) => <Screen.Header title={aTitle} />;
    const page = (aHeader: React.ReactNode, aBody: React.ReactNode) => (
        <Screen.Root data-testid="screen-library">
            {aHeader}
            {aBody}
            {sDialog === 'add' ? <AddDocumentModal onClose={() => setDialog(undefined)} /> : null}
        </Screen.Root>
    );

    if (!allowed)
        return page(
            header(t('workspace.library.title')),
            <Screen.State variant="denied" title={t('workspace.library.denied.title')}>
                {t('workspace.library.denied.body')}
            </Screen.State>,
        );

    if (!sSummary && !view && loadedAt === undefined)
        return page(
            header(t('workspace.library.title')),
            error ? (
                <Screen.State variant="error" title={t('workspace.library.load.error')} actions={<Button loading={loading} onClick={() => void reload()}>{t('new-board.try-again.label')}</Button>}>
                    {error}
                </Screen.State>
            ) : null,
        );

    if (!currentId) {
        return page(
            header(t('workspace.library.title')),
            <Screen.State
                variant="empty"
                title={t('workspace.library.empty.title')}
                actions={
                    <>
                        <Button icon={<LuPlus size={16} />} onClick={() => setDialog('add')} data-testid="library-empty-add">
                            {t('group-widget.add.label')}
                        </Button>
                        <Button variant="secondary" onClick={openSqlEditor}>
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
                {t('workspace.library.missing.body')}
            </Screen.State>,
        );

    const sVersion = view?.version ?? sSummary?.version;
    const sName = view?.name ?? sSummary?.name ?? t('workspace.library.title');
    const sChange = view?.changes[sIndex];

    const handleRestore = async (aDoc: WorkspaceDocView, aRevision: number) => {
        if (sBusy) return;
        setBusy(true);
        const sResult = await restoreWorkspaceDoc(aDoc, aRevision).catch(() => undefined);
        setBusy(false);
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
        focusTitle();
        showTranslatedToast(Toast.success, (t) => t('workspace.library.delete.success', { name: aDoc.name }), { id: 'library-delete' });
    };

    const sRename = <Button variant="ghost" size="icon" icon={<LuTextCursorInput size={16} />} isToolTip toolTipContent={t('explorer.rename.label')} disabled={!view} onClick={rename.begin} data-testid="library-rename" />;
    const sActions = (
        <>
            <Button variant="ghost" size="icon" icon={<LuTrash2 size={16} />} isToolTip toolTipContent={t('workspace.library.delete.title')} disabled={!view} onClick={() => setDialog('delete')} data-testid="library-delete" />
            <Button size="sm" icon={<LuPencil size={16} />} disabled={!view || latest === undefined} onClick={() => view && latest !== undefined && openDocument(view, view.version, latest)} data-testid="library-open">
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
                <Screen.State variant="error" title={revision ? t('workspace.library.load-version.error', { version: revision }) : t('workspace.library.load-document.error')} actions={<Button onClick={() => void doc.retry()}>{t('new-board.try-again.label')}</Button>}>
                    {workspaceFailureText(doc.failure, t)}
                </Screen.State>
            );
        if (content === undefined || !view) return <Waiting label={t('workspace.library.loading.label')} />;
        if (sLookNow === 'latest' && latest !== undefined)
            return (
                <>
                    {sSince ? <p className={styles.note}>{t('workspace.library.since.summary', { version: view.version, changes: describeDiff(sKind, sSince, t) })}</p> : null}
                    <VersionChanges kind={sKind} from={content} to={latest} sameAs={view.version} />
                </>
            );
        if (sLookNow === 'changes' && sBefore !== undefined) {
            const sWas = contents[sBefore];
            if (sWas !== undefined)
                return (
                    <>
                        {sChange?.action === 'rename' ? <p className={styles.note}>{t('workspace.library.renamed.summary', { from: view.changes[sIndex + 1]?.name, to: sChange.name })}</p> : null}
                        <VersionChanges kind={sKind} from={sWas} to={content} sameAs={sBefore} />
                    </>
                );
            if (!(sBefore in unread)) return <Waiting label={t('workspace.library.working-out.label')} />;
            return (
                <Screen.State variant="error" title={t('workspace.library.load-version.error', { version: sBefore })} actions={<Button onClick={() => void doc.load(sBefore)}>{t('new-board.try-again.label')}</Button>}>
                    {t('workspace.library.worked-out-from.body', { reason: workspaceFailureText(unread[sBefore], t) })}
                </Screen.State>
            );
        }
        if (content === '') return <Screen.State variant="empty" title={t('workspace.library.empty-document.title')}>{t('workspace.library.empty-document.body', { version: revision })}</Screen.State>;
        return <DocumentPreview kind={sKind} content={content} />;
    };

    // a version alone has no list to say how it was made
    const sNotes = !sChange ? [] : sHasList ? [shortTime(sChange.at), sChange.author, actionNote(sChange, t)] : [actionNote(sChange, t) || describeChange(sKind, sAmounts.get(revision) ?? { state: 'pending' }, t), sChange.author, shortTime(sChange.at)];

    return page(
        <Screen.Header title={sName} titleField={rename.field} titleAction={sRename} meta={rename.field ? rename.note : sVersion ? t('workspace.library.latest.label', { version: sVersion }) : ''} actions={sActions} />,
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
                                <Button variant="secondary" size="sm" className={styles.plain} icon={<LuUndo2 size={16} />} loading={sBusy} disabled={!sIsReady} onClick={() => void handleRestore(view, revision)} data-testid="library-restore">
                                    {t('workspace.library.restore.label', { version: revision })}
                                </Button>
                            ) : null}
                        </div>
                    ) : null}
                </div>
                <div key={`${currentId}-${revision}-${sLookNow}`} className={`${styles.content} ${sIsText || (sKind === 'wrk' && sLookNow !== 'content') ? styles.lines : ''}`}>
                    {body()}
                </div>
            </section>
            {sHasList ? <VersionList kind={sKind} changes={view.changes} amounts={sAmounts} revision={revision} onSelect={doc.select} /> : null}
            {view && sDialog === 'delete' ? <DeleteModal pDoc={view} pOnDelete={() => handleDelete(view)} pOnClose={() => setDialog(undefined)} /> : null}
            {sConflict ? (
                <ConflictModal
                    pConflict={sConflict}
                    pOnClose={() => setConflict(undefined)}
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
