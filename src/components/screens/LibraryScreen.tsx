import { useEffect, useMemo, useState } from 'react';
import { LuExternalLink, LuTrash2, LuUndo2 } from 'react-icons/lu';
import { deleteWorkspaceDoc, getWorkspaceDoc, restoreWorkspaceDoc, type WorkspaceDocChange, type WorkspaceDocView } from '@/api/repository/workspaceDocs';
import { CodeView } from '@/components/monaco/CodeView';
import { requestSidePanel } from '@/components/workspaceNav/useNavActions';
import { Button, Screen, Toast } from '@/design-system/components';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { useReadTabsTransaction } from '@/features/tabs/runtime';
import { shortTime } from '@/utils/shortTime';
import { diffLines } from './library/diffLines';
import { ConflictModal, DeleteModal, type Conflict } from './library/DocumentDialogs';
import { canSaveTab, languageOf } from './library/documentKinds';
import { DocumentPreview } from './library/DocumentPreview';
import { SaveTabModal, useOpenSqlEditor } from './library/SaveTabModal';
import { useDocument } from './library/useDocument';
import { useLibrary } from './library/useLibrary';
import { useOpenDocument } from './library/useOpenDocument';
import styles from './library/Library.module.scss';

// My workspace (#1610): the document picked in the side panel (side/Library) — a version's content on the left, its
// versions on the right. Drawn as the mockup (neo-web-1610-시안소스/v3, M.library) without its accounts card and
// Publish button: a document can be shared once the database supports it. Restoring makes a new version; it and Delete
// name the version they were asked for on, and a newer one stops them.

const madeBy = ({ action, revision, source }: WorkspaceDocChange) => {
    if (action === 'restore') return `Restored from v${source}`;
    if (action === 'publish') return `Published v${source}`;
    return revision === 1 ? 'First saved' : 'Saved';
};

const count = (aNumber: number, aOne: string) => `${aNumber} ${aOne}${aNumber === 1 ? '' : 's'}`;

/** Puts the focus back on the screen's title, once the button that had it is gone. */
const focusTitle = () => requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid="screen-library"] [data-screen-title]')?.focus());

export const LibraryScreen = () => {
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
            header(SCREEN_TITLES.library),
            <Screen.State variant="denied" title="Only the SYS account can use My workspace for now">
                Other accounts will be able to use it when documents can be shared between accounts.
            </Screen.State>,
        );

    if (!sSummary && !view && loadedAt === undefined)
        return page(
            header(SCREEN_TITLES.library),
            error ? (
                <Screen.State variant="error" title="Could not load your documents" actions={<Button loading={loading} onClick={() => void reload()}>Try again</Button>}>
                    {error}
                </Screen.State>
            ) : null,
        );

    if (!currentId) {
        const sCanSave = read.getBoards().some(canSaveTab);
        return page(
            header(SCREEN_TITLES.library),
            <Screen.State
                variant="empty"
                title="No saved documents"
                actions={
                    <>
                        {sCanSave ? <Button onClick={() => setDialog('save')}>Save an open tab</Button> : null}
                        <Button variant={sCanSave ? 'secondary' : 'primary'} onClick={openSqlEditor}>
                            Open SQL editor
                        </Button>
                    </>
                }
            >
                Save an open tab to keep it here with its versions.
            </Screen.State>,
        );
    }

    if (!view && doc.failure?.cause === 'missing')
        return page(
            header(sSummary?.name ?? SCREEN_TITLES.library),
            <Screen.State
                variant="empty"
                title="This document is not here"
                actions={
                    <Button
                        onClick={() => {
                            pick('');
                            void reload();
                            requestSidePanel('LIBRARY');
                        }}
                    >
                        Choose another
                    </Button>
                }
            >
                It has been deleted.
            </Screen.State>,
        );

    const sVersion = view?.version ?? sSummary?.version;
    const sName = view?.name ?? sSummary?.name ?? SCREEN_TITLES.library;
    const sChange = view?.changes.find((aChange) => aChange.revision === revision);

    /** Someone saved first: the document is read again, and the version on screen stays. */
    const handleConflict = async (aAction: Conflict['action'], aId: string) => {
        const sResult = await getWorkspaceDoc(aId).catch(() => undefined);
        if (sResult?.ok) {
            doc.accept(sResult.data, true);
            put(sResult.data);
        }
        if (!doc.isCurrent(aId)) return void Toast.error(`Could not ${aAction} a document. A newer version was saved.`, { id: 'library-restore' });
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
                return void Toast.error(`Restored v${aRevision}, but could not load it. ${sResult.reason}`, { id: 'library-restore' });
            }
            Toast.error(`Could not restore v${aRevision}. ${sResult.reason}`, {
                id: 'library-restore',
                duration: 8000,
                action: { label: 'Try again', onClick: () => void handleRestore(aDoc, aRevision) },
            });
            return;
        }
        doc.accept(sResult.data);
        put(sResult.data);
        if (doc.isCurrent(aDoc.id)) {
            setIsComparing(false);
            focusTitle();
        }
        Toast.success(`Made v${sResult.data.version} from v${aRevision}.`, {
            id: 'library-restore',
            duration: 8000,
            action: { label: `Restore v${aDoc.version}`, onClick: () => void handleRestore(sResult.data, aDoc.version) },
        });
    };

    const handleDelete = async (aDoc: WorkspaceDocView) => {
        const sResult = await deleteWorkspaceDoc(aDoc.id, aDoc.version).catch(() => undefined);
        if (!sResult) return;
        if (!sResult.ok) return sResult.cause === 'conflict' ? void (await handleConflict('delete', aDoc.id)) : sResult.reason;
        setDialog(undefined);
        if (doc.isCurrent(aDoc.id)) pick('');
        drop(aDoc.id);
        focusTitle();
        Toast.success(`Deleted ${aDoc.name}.`, { id: 'library-delete' });
    };

    const sActions = (
        <>
            <Button variant="ghost" size="icon" icon={<LuTrash2 size={16} />} isToolTip toolTipContent="Delete document" disabled={!view} onClick={() => setDialog('delete')} data-testid="library-delete" />
            <Button size="sm" icon={<LuExternalLink size={16} />} disabled={!view || latest === undefined || view.kind === 'analysis'} onClick={() => view && latest !== undefined && openDocument(view, view.version, latest)} data-testid="library-open">
                Open
            </Button>
        </>
    );

    const sIsReady = content !== undefined;
    const sBody = doc.failure ? (
        <Screen.State variant="error" title={revision ? `Could not load v${revision}` : 'Could not load this document'} actions={<Button onClick={() => void doc.retry()}>Try again</Button>}>
            {doc.failure.reason}
        </Screen.State>
    ) : !sIsReady ? (
        <div className={styles.waiting} role="status" aria-label="Loading the content">
            {[38, 62, 30, 54, 46, 26].map((aWidth) => (
                <i key={aWidth} style={{ width: `${aWidth}%` }} />
            ))}
        </div>
    ) : sLines && view ? (
        <Compared lines={sLines} language={sLanguage as string} version={view.version} />
    ) : content === '' ? (
        <Screen.State variant="empty" title="This document is empty">{`v${revision} was saved with nothing in it.`}</Screen.State>
    ) : (
        <DocumentPreview kind={view?.kind ?? ''} content={content} />
    );

    return page(
        <Screen.Header title={sName} meta={sVersion ? `Latest v${sVersion}` : ''} actions={sActions} />,
        <Screen.Body>
            <div className={styles.page}>
                <section className={styles.card} aria-label="Content" data-testid="library-content">
                    <div className={styles.head}>
                        <h3>{revision ? `v${revision}` : ' '}</h3>
                        {sChange ? <small>{`${sChange.author} · ${shortTime(sChange.at)}`}</small> : null}
                        {view ? (
                            <div className={styles.headActions}>
                                {sIsOld && sLanguage ? (
                                    <div className={styles.segment} role="group" aria-label="How to look at this version">
                                        <button type="button" aria-pressed={!sIsComparing} disabled={!sIsReady} onClick={() => setIsComparing(false)}>
                                            Content
                                        </button>
                                        <button type="button" aria-pressed={sIsComparing} disabled={!sIsReady} onClick={() => setIsComparing(true)} data-testid="library-compare">
                                            {`Compare with v${view.version}`}
                                        </button>
                                    </div>
                                ) : null}
                                {sIsOld ? (
                                    <Button variant="secondary" size="sm" className={styles.plain} icon={<LuUndo2 size={16} />} loading={sBusy} disabled={!sIsReady} onClick={() => void handleRestore(view, revision)} data-testid="library-restore">
                                        {`Restore v${revision}`}
                                    </Button>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                    <div className={styles.content}>{sBody}</div>
                </section>
                <section className={styles.card} aria-label="Versions" data-testid="library-versions">
                    <div className={styles.titleRow}>
                        <h3>Versions</h3>
                    </div>
                    <ul className={styles.versions}>
                        {view?.changes.map((aChange) => (
                            <li key={aChange.revision}>
                                <button type="button" aria-current={aChange.revision === revision || undefined} onClick={() => doc.select(aChange.revision)} data-testid={`library-version-${aChange.revision}`}>
                                    <b>{`v${aChange.revision}`}</b>
                                    <span>{madeBy(aChange)}</span>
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
    const sAdded = lines.filter((aLine) => aLine.mark === '+').length;
    const sRemoved = lines.filter((aLine) => aLine.mark === '-').length;
    return (
        <>
            <p className={styles.compareNote}>
                {sAdded + sRemoved ? (
                    <>
                        <span>{`Green lines were added in v${version}, red lines were taken out.`}</span>
                        <span role="img" aria-label={`${count(sAdded, 'line')} added, ${count(sRemoved, 'line')} taken out`}>
                            {sAdded ? <i>{`+${sAdded}`}</i> : null}
                            {sRemoved ? <u>{`−${sRemoved}`}</u> : null}
                        </span>
                    </>
                ) : (
                    <span>{`The same as v${version}.`}</span>
                )}
            </p>
            <CodeView language={language} text={lines} data-testid="library-diff" />
        </>
    );
};
