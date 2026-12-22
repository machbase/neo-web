import { LiveText, showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useState } from 'react';
import { LuExternalLink, LuTrash2, LuUndo2 } from 'react-icons/lu';
import { deleteWorkspaceDoc, getWorkspaceDoc, restoreWorkspaceDoc, type WorkspaceDocChange, type WorkspaceDocView } from '@/api/repository/workspaceDocs';
import { CodeView } from '@/components/monaco/CodeView';
import { requestSidePanel } from '@/components/workspaceNav/useNavActions';
import { Button, Screen, Toast } from '@/design-system/components';
import type { TFunction } from 'i18next';
import { useReadTabsTransaction } from '@/features/tabs/runtime';
import { useShortTime } from '@/utils/shortTime';
import { diffLines } from './library/diffLines';
import { ConflictModal, DeleteModal, type Conflict } from './library/DocumentDialogs';
import { canSaveTab, languageOf } from './library/documentKinds';
import { DocumentPreview } from './library/DocumentPreview';
import { SaveTabModal, useOpenSqlEditor } from './library/SaveTabModal';
import { useDocument } from './library/useDocument';
import { useLibrary } from './library/useLibrary';
import { workspaceFailureText } from './library/workspaceFailure';
import { useOpenDocument } from './library/useOpenDocument';
import styles from './library/Library.module.scss';

// My workspace (#1610): the document picked in the side panel (side/Library) — a version's content on the left, its
// versions on the right. Drawn as the mockup (neo-web-1610-시안소스/v3, M.library) without its accounts card and
// Publish button: a document can be shared once the database supports it. Restoring makes a new version; it and Delete
// name the version they were asked for on, and a newer one stops them.

const madeBy = ({ action, revision, source }: WorkspaceDocChange, t: TFunction) => {
    if (action === 'restore') return t('workspace.library.restored.label', { version: source });
    if (action === 'publish') return t('workspace.library.published.label', { version: source });
    return revision === 1 ? t('workspace.library.created.label') : t('workspace.library.saved.label');
};

/** Puts the focus back on the screen's title, once the button that had it is gone. */
const focusTitle = () => requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid="screen-library"] [data-screen-title]')?.focus());

export const LibraryScreen = () => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const library = useLibrary();
    const { docs, allowed, loadedAt, loading, error, currentId, reload, put, drop, pick } = library;
    const sSummary = docs.find((aDoc) => aDoc.id === currentId);
    const doc = useDocument(currentId, sSummary);
    const openDocument = useOpenDocument();
    const openSqlEditor = useOpenSqlEditor();
    const read = useReadTabsTransaction();
    const [sDialog, setDialog] = useState<'delete' | 'save'>();
    const [sConflict, setConflict] = useState<Conflict>();
    const [sIsComparing, setIsComparing] = useState(false);
    const [sBusy, setBusy] = useState(false);

    // the side panel reads the list too; the screen reads it when it is there without the panel
    useEffect(() => {
        if (loadedAt === undefined && !loading) void reload();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const { view, revision, content, latest } = doc;
    const sIsOld = !!view && revision !== view.version;
    const sLanguage = view && languageOf(view.kind);
    const sLines = useMemo(() => (sIsOld && sIsComparing && sLanguage && content !== undefined && latest !== undefined ? diffLines(content, latest) : undefined), [sIsOld, sIsComparing, sLanguage, content, latest]);

    const header = (aTitle: string) => <Screen.Header title={aTitle} />;
    const page = (aHeader: React.ReactNode, aBody: React.ReactNode) => (
        <Screen.Root data-testid="screen-library">
            {aHeader}
            {aBody}
            {sDialog === 'save' ? <SaveTabModal onClose={() => setDialog(undefined)} /> : null}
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
        const sCanSave = read.getBoards().some(canSaveTab);
        return page(
            header(t('workspace.library.title')),
            <Screen.State
                variant="empty"
                title={t('workspace.library.empty.title')}
                actions={
                    <>
                        {sCanSave ? <Button onClick={() => setDialog('save')}>{t('workspace.library.save-tab.title')}</Button> : null}
                        <Button variant={sCanSave ? 'secondary' : 'primary'} onClick={openSqlEditor}>
                            {t('workspace.open-sql.label')}
                        </Button>
                    </>
                }
            >
                {t('workspace.library.empty.body')}
            </Screen.State>,
        );
    }

    if (!view && doc.failure?.cause === 'missing')
        return page(
            header(sSummary?.name ?? t('workspace.library.title')),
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
    const sChange = view?.changes.find((aChange) => aChange.revision === revision);

    /** Someone saved first: the document is read again, and the version on screen stays. */
    const handleConflict = async (aAction: Conflict['action'], aId: string) => {
        const sResult = await getWorkspaceDoc(aId).catch(() => undefined);
        if (sResult?.ok) {
            doc.accept(sResult.data, true);
            put(sResult.data);
        }
        if (!doc.isCurrent(aId)) return void showTranslatedToast(Toast.error, t => t(aAction === 'restore' ? 'workspace.library.conflict-restore.error' : 'workspace.library.conflict-delete.error'), { id: 'library-restore' });
        setDialog(undefined);
        setConflict({ action: aAction, version: sResult?.ok ? sResult.data.version : undefined });
    };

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
                return void showTranslatedToast(Toast.error, t => t('workspace.library.restore-unread.error', { version: aRevision, reason: workspaceFailureText(sResult, t) }), { id: 'library-restore' });
            }
            showTranslatedToast(Toast.error, t => t('workspace.library.restore-version.error', { version: aRevision, reason: workspaceFailureText(sResult, t) }), {
                id: 'library-restore',
                duration: 8000,
                action: { label: <LiveText render={t => t('new-board.try-again.label')} />, onClick: () => void handleRestore(aDoc, aRevision) },
            });
            return;
        }
        doc.accept(sResult.data);
        put(sResult.data);
        if (doc.isCurrent(aDoc.id)) {
            setIsComparing(false);
            focusTitle();
        }
        showTranslatedToast(Toast.success, t => t('workspace.library.restore.success', { version: sResult.data.version, source: aRevision }), {
            id: 'library-restore',
            duration: 8000,
            action: { label: <LiveText render={t => t('workspace.library.restore.label', { version: aDoc.version })} />, onClick: () => void handleRestore(sResult.data, aDoc.version) },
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
        showTranslatedToast(Toast.success, t => t('workspace.library.delete.success', { name: aDoc.name }), { id: 'library-delete' });
    };

    const sActions = (
        <>
            <Button variant="ghost" size="icon" icon={<LuTrash2 size={16} />} isToolTip toolTipContent={t('workspace.library.delete.title')} disabled={!view} onClick={() => setDialog('delete')} data-testid="library-delete" />
            <Button size="sm" icon={<LuExternalLink size={16} />} disabled={!view || latest === undefined || view.kind === 'analysis'} onClick={() => view && latest !== undefined && openDocument(view, view.version, latest)} data-testid="library-open">
                {t('new-board.open.label')}
            </Button>
        </>
    );

    const sIsReady = content !== undefined;
    const sBody = doc.failure ? (
        <Screen.State variant="error" title={revision ? t('workspace.library.load-version.error', { version: revision }) : t('workspace.library.load-document.error')} actions={<Button onClick={() => void doc.retry()}>{t('new-board.try-again.label')}</Button>}>
            {workspaceFailureText(doc.failure, t)}
        </Screen.State>
    ) : !sIsReady ? (
        <div className={styles.waiting} role="status" aria-label={t('workspace.library.loading.label')}>
            {[38, 62, 30, 54, 46, 26].map((aWidth) => (
                <i key={aWidth} style={{ width: `${aWidth}%` }} />
            ))}
        </div>
    ) : sLines && view ? (
        <Compared lines={sLines} language={sLanguage as string} version={view.version} />
    ) : content === '' ? (
        <Screen.State variant="empty" title={t('workspace.library.empty-document.title')}>{t('workspace.library.empty-document.body', { version: revision })}</Screen.State>
    ) : (
        <DocumentPreview kind={view?.kind ?? ''} content={content} />
    );

    return page(
        <Screen.Header title={sName} meta={sVersion ? t('workspace.library.latest.label', { version: sVersion }) : ''} actions={sActions} />,
        <Screen.Body>
            <div className={styles.page}>
                <section className={styles.card} aria-label={t('workspace.library.content.title')} data-testid="library-content">
                    <div className={styles.head}>
                        <h3>{revision ? `v${revision}` : ' '}</h3>
                        {sChange ? <small>{`${sChange.author} · ${shortTime(sChange.at)}`}</small> : null}
                        {view ? (
                            <div className={styles.headActions}>
                                {sIsOld && sLanguage ? (
                                    <div className={styles.segment} role="group" aria-label={t('workspace.library.mode.aria-label')}>
                                        <button type="button" aria-pressed={!sIsComparing} disabled={!sIsReady} onClick={() => setIsComparing(false)}>
                                            {t('workspace.library.content.title')}
                                        </button>
                                        <button type="button" aria-pressed={sIsComparing} disabled={!sIsReady} onClick={() => setIsComparing(true)} data-testid="library-compare">
                                            {t('workspace.library.compare.label', { version: view.version })}
                                        </button>
                                    </div>
                                ) : null}
                                {sIsOld ? (
                                    <Button variant="secondary" size="sm" className={styles.plain} icon={<LuUndo2 size={16} />} loading={sBusy} disabled={!sIsReady} onClick={() => void handleRestore(view, revision)} data-testid="library-restore">
                                        {t('workspace.library.restore.label', { version: revision })}
                                    </Button>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                    <div className={styles.content}>{sBody}</div>
                </section>
                <section className={styles.card} aria-label={t('workspace.library.versions.title')} data-testid="library-versions">
                    <div className={styles.titleRow}>
                        <h3>{t('workspace.library.versions.title')}</h3>
                    </div>
                    <ul className={styles.versions}>
                        {view?.changes.map((aChange) => (
                            <li key={aChange.revision}>
                                <button type="button" aria-current={aChange.revision === revision || undefined} onClick={() => doc.select(aChange.revision)} data-testid={`library-version-${aChange.revision}`}>
                                    <b>{`v${aChange.revision}`}</b>
                                    <span>{madeBy(aChange, t)}</span>
                                    <small>{`${aChange.author} · ${shortTime(aChange.at)}`}</small>
                                </button>
                            </li>
                        ))}
                    </ul>
                </section>
            </div>
            {view && sDialog === 'delete' ? <DeleteModal pDoc={view} pOnDelete={() => handleDelete(view)} pOnClose={() => setDialog(undefined)} /> : null}
            {sConflict ? (
                <ConflictModal
                    pConflict={sConflict}
                    pOnClose={() => setConflict(undefined)}
                    pOnShow={() => {
                        setConflict(undefined);
                        setIsComparing(false);
                        if (view) doc.select(view.version);
                        focusTitle();
                    }}
                />
            ) : null}
        </Screen.Body>,
    );
};

/** An old version against the latest: what the latest added and took out. */
const Compared = ({ lines, language, version }: { lines: ReturnType<typeof diffLines>; language: string; version: number }) => {
    const { t } = useTranslation();
    const sAdded = lines.filter((aLine) => aLine.mark === '+').length;
    const sRemoved = lines.filter((aLine) => aLine.mark === '-').length;
    return (
        <>
            <p className={styles.compareNote}>
                {sAdded + sRemoved ? (
                    <>
                        <span>{t('workspace.library.changes.body', { version })}</span>
                        <span role="img" aria-label={t('workspace.library.changes.aria-label', { added: sAdded, removed: sRemoved })}>
                            {sAdded ? <i>{`+${sAdded}`}</i> : null}
                            {sRemoved ? <u>{`−${sRemoved}`}</u> : null}
                        </span>
                    </>
                ) : (
                    <span>{t('workspace.library.unchanged.body', { version })}</span>
                )}
            </p>
            <CodeView language={language} text={lines} data-testid="library-diff" />
        </>
    );
};
