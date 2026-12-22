import type { TFunction } from 'i18next';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuSearch } from 'react-icons/lu';
import { withClocks } from '@/api/repository/catalog';
import { listStageFiles, stageFileQuery, type StageFile, type StageFiles, type StageResult } from '@/api/repository/stages';
import { createWorkspaceDoc, saveWorkspaceDoc, type WorkspaceFailure } from '@/api/repository/workspaceDocs';
import { CodeView } from '@/components/monaco/CodeView';
import { newBoardFields } from '@/components/newBoard/useNewBoardOpen';
import { SaveModal } from '@/components/side/FileExplorer/SaveModal';
import { Alert, Button, Input, Modal, Toast } from '@/design-system/components';
import { useReadTabsTransaction, useTabRuntimeCommands, useTabsRuntimeStore, type GBoardListType } from '@/features/tabs/runtime';
import { showTranslatedToast } from '@/i18n/LiveText';
import { TaggedText } from '@/i18n/TaggedText';
import { isBoardSaved } from '@/utils/boardSaveStatus';
import icons from '@/utils/icons';
import { useShortTime } from '@/utils/shortTime';
import { useRead } from '../catalog/useRead';
import { formatCount, formatSize } from '../history/historyModel';
import { StageModal } from '../shared/StageModal';
import { docLinkOf, linkToDoc, markSaved } from './docTab';
import { canSaveTab, languageOf, suggestName, tabContent, tabSummary, withKind } from './documentKinds';
import { FirstSaveModal } from './FirstSaveModal';
import { useDocTab, useShowDocument } from './useDocTab';
import { useLibrary } from './useLibrary';
import { workspaceFailureText } from './workspaceFailure';
import dialog from '../shared/Dialog.module.scss';
import list from '../shared/PickList.module.scss';
import styles from './AddDocumentModal.module.scss';

/** Rows drawn at once: the rest is found by searching. */
const SHOWN_ROWS = 200;

/** A new SQL editor tab: where a document starts. */
export const useOpenSqlEditor = () => {
    const { commands: store } = useTabsRuntimeStore();
    const commands = useTabRuntimeCommands();
    return () => {
        const sId = store.openTab({ kind: 'new' });
        commands.updateBoards((aBoards) =>
            aBoards.map((aBoard) =>
                aBoard.id === sId ? ({ ...aBoard, ...newBoardFields({ type: 'sql', label: 'SQL' }), id: aBoard.id } as typeof aBoard) : aBoard,
            ),
        );
    };
};

/** An open tab with something to keep: one that holds a document as it was saved has nothing. */
export const canAddTab = (aBoard: GBoardListType) => canSaveTab(aBoard) && !(docLinkOf(aBoard) && isBoardSaved(aBoard));

type Source = 'tabs' | 'stages';
interface Row {
    key: string;
    icon: string;
    name: string;
    detail: string;
    note: string;
    /** The name the document is offered. */
    title: string;
    tab?: GBoardListType;
    file?: StageFile;
}

const tabRow = (aTab: GBoardListType, t: TFunction): Row => {
    const sLink = docLinkOf(aTab);
    return {
        key: aTab.id,
        icon: aTab.type,
        name: aTab.name,
        detail: tabSummary(aTab, t),
        note: sLink ? t('workspace.library.add.edited.hint', { version: sLink.version }) : t('workspace.library.add.unsaved.hint'),
        title: suggestName(aTab),
        tab: aTab,
    };
};
const fileRow = (aFile: StageFile, aTime: (aAt: number) => string): Row => {
    const sName = aFile.path.slice(aFile.path.lastIndexOf('/') + 1);
    return {
        key: `${aFile.stage}/${aFile.path}`,
        icon: sName.slice(sName.lastIndexOf('.') + 1),
        name: aFile.path,
        detail: `${aFile.stage} · ${formatSize(aFile.size)} · ${aTime(aFile.modified)}`,
        note: aFile.format,
        title: `${sName.replace(/\..*$/, '') || sName}.sql`,
        file: aFile,
    };
};

export interface AddDocumentModalProps {
    onClose: () => void;
    /** The tab picked at first; the one on screen without it. */
    tabId?: string;
    /** The name offered for that tab, in place of its own. */
    name?: string;
}

/**
 * Adds to My workspace: an open tab, or the query that reads a file of a stage. One is picked from a list, and
 * its name with it. A name that is there already takes it as that document's next version.
 */
export const AddDocumentModal = ({ onClose, tabId, name }: AddDocumentModalProps) => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const read = useReadTabsTransaction();
    const commands = useTabRuntimeCommands();
    const openSqlEditor = useOpenSqlEditor();
    const showDocument = useShowDocument();
    const docTab = useDocTab();
    const { docs, loadedAt, put, reload } = useLibrary();
    const sNameId = useId();
    const sListRef = useRef<HTMLDivElement>(null);
    const [sBoards] = useState(() => read.getBoards().filter((aTab) => aTab.id === tabId || canAddTab(aTab)));
    const sTabs = sBoards.map((aTab) => tabRow(aTab, t));
    const [sStages, setStages] = useState<StageResult<StageFiles>>();
    const [sSource, setSource] = useState<Source>(sTabs.length ? 'tabs' : 'stages');
    const [sPicked, setPicked] = useState<Row | undefined>(() => sTabs.find((aRow) => aRow.key === (tabId ?? read.getSelectedTabId())) ?? sTabs[0]);
    const [sName, setName] = useState(() => (tabId && name) || sPicked?.title || '');
    const [sQuery, setQuery] = useState('');
    const [sIsNameless, setIsNameless] = useState(false);
    const [sFailure, setFailure] = useState<WorkspaceFailure | 'closed'>();
    const [sIsSaving, setIsSaving] = useState(false);
    // the first document makes the table it is kept in: how that went, once it did not go through
    const [sSetup, setSetup] = useState<WorkspaceFailure['setup']>();
    const [sTakenOver, setTakenOver] = useState<'file' | 'stage'>();

    const choose = (aRow: Row | undefined) => {
        setPicked(aRow);
        setName(aRow?.title ?? '');
        setIsNameless(false);
        setFailure(undefined);
    };

    const sIsLive = useRef(true);
    const loadStages = async () => {
        setStages(undefined);
        const sResult = await listStageFiles().catch(() => undefined);
        if (!sResult || !sIsLive.current) return;
        setStages(sResult);
        return sResult;
    };
    useEffect(() => {
        sIsLive.current = true;
        // opened over an editor, the list may not have been read yet
        if (loadedAt === undefined) void reload();
        void loadStages().then((aResult) => {
            // with no tab to add, the files are what is shown
            if (!sTabs.length && aResult?.ok && aResult.data.files.length) choose(fileRow(aResult.data.files[0], shortTime));
        });
        return () => {
            sIsLive.current = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const sFiles = sStages?.ok ? sStages.data.files.map((aFile) => fileRow(aFile, shortTime)) : [];
    const sIsStages = sSource === 'stages';
    const sText = sQuery.trim().toLowerCase();
    const search = (aText: string) =>
        (sIsStages ? sFiles : sTabs).filter((aRow) => `${aRow.name}\n${aRow.detail}\n${aRow.note}`.toLowerCase().includes(aText.trim().toLowerCase()));
    const sRows = search(sQuery);
    const sShown = sRows.slice(0, SHOWN_ROWS);

    const sKind = sPicked?.tab?.type ?? 'sql';
    const sFull = withKind(sName.trim(), sKind);
    const sSame = sName.trim() ? docs.find((aDoc) => aDoc.name === sFull) : undefined;
    // how a file writes its times is read from the file, once what is saved is asked for
    const [sPeeked, setPeeked] = useState<string>();
    const sFile = sPicked?.file;
    const sQueryText = useRead(sFile && sPeeked === sPicked.key ? sPicked.key : null, async () => stageFileQuery(await withClocks(sFile!)));
    const sContent = sFile ? (sQueryText.data ?? stageFileQuery(sFile)) : sPicked?.tab && languageOf(sKind) ? tabContent(sPicked.tab) : undefined;

    const handleSource = (aSource: Source) => {
        if (aSource === sSource) return;
        setSource(aSource);
        setQuery('');
        choose((aSource === 'stages' ? sFiles : sTabs)[0]);
    };

    /** What is added is always in sight: with its row gone, the first one left is picked. A row that stays keeps the name typed for it. */
    const handleSearch = (aText: string) => {
        setQuery(aText);
        const sLeft = search(aText).slice(0, SHOWN_ROWS);
        if (!sPicked || !sLeft.some(({ key }) => key === sPicked.key)) choose(sLeft[0]);
    };

    /** Up and Down pick the row before and after, as in any list of radio buttons. */
    const handleListKey = (aEvent: React.KeyboardEvent) => {
        const sStep = aEvent.key === 'ArrowDown' ? 1 : aEvent.key === 'ArrowUp' ? -1 : 0;
        if (!sStep || !sShown.length) return;
        aEvent.preventDefault();
        const sNext = Math.min(sShown.length - 1, Math.max(0, sShown.findIndex((aRow) => aRow.key === sPicked?.key) + sStep));
        choose(sShown[sNext]);
        sListRef.current?.querySelectorAll<HTMLElement>('[role="radio"]')[sNext]?.focus();
    };

    const handleSave = async () => {
        if (sIsSaving || !sPicked) return;
        if (!sName.trim()) return setIsNameless(true);
        // its content now, not when the dialog opened
        const sTab = sPicked.tab && read.getBoards().find((aBoard) => aBoard.id === sPicked.key);
        if (sPicked.tab && !sTab) return setFailure('closed');
        const sLink = docLinkOf(sTab);
        setIsSaving(true);
        setFailure(undefined);
        if (sTab && sLink && sSame?.id === sLink.id) {
            // its own document: the same as saving it in its editor
            const sEnd = await docTab.save(sTab.id);
            setIsSaving(false);
            if (sEnd === 'failed') return;
            if (sEnd === 'asked') commands.selectTab(sTab.id);
            else showDocument(sLink.id);
            return onClose();
        }
        if (sSetup) setSetup({ ...sSetup, steps: [] });
        if (!sSame) {
            // the list may not be read yet, or be old: one with that name takes this as its next version, once the dialog has said so
            const sList = await reload();
            if (!sList?.ok || sList.data.some((aDoc) => aDoc.name === sFull)) {
                setIsSaving(false);
                setSetup(undefined);
                return sList && !sList.ok ? setFailure(sList) : undefined;
            }
        }
        const sSaved = sPicked.file ? stageFileQuery(await withClocks(sPicked.file)) : tabContent(sTab!);
        const create = () =>
            sSetup ? createWorkspaceDoc(sFull, sKind, sSaved, (aSteps) => setSetup({ ...sSetup, steps: aSteps })) : createWorkspaceDoc(sFull, sKind, sSaved);
        const sResult = await (sSame ? saveWorkspaceDoc(sSame, sSaved) : create()).catch(() => undefined);
        setIsSaving(false);
        if (!sResult) return;
        if (!sResult.ok) {
            if (sResult.cause === 'unread') {
                void reload();
                showTranslatedToast(Toast.error, (t) => t('workspace.library.save-unread.error', { name: sFull, reason: workspaceFailureText(sResult, t) }), {
                    id: 'library-save',
                });
                return onClose();
            }
            // the button names the version it would make: read the list again so it names the right one
            if (sResult.cause !== 'failed') void reload();
            setSetup(sResult.setup);
            return sResult.setup ? undefined : setFailure(sResult);
        }
        const sDoc = sResult.data;
        put(sDoc);
        // a tab on no file is this document's from now on; one on a file stays the file's
        if (sTab && !sTab.path)
            commands.updateBoards((aBoards) =>
                aBoards.map((aBoard) => (aBoard.id === sTab.id && !aBoard.path ? markSaved(linkToDoc(aBoard, sDoc), sTab) : aBoard)),
            );
        showDocument(sDoc.id);
        showTranslatedToast(
            Toast.success,
            (t) =>
                sSame ? t('workspace.library.save.success', { name: sFull, version: sDoc.version }) : t('workspace.library.add.done.success', { name: sFull }),
            { id: 'library-save' },
        );
        onClose();
    };

    // the file dialog takes over, and closes this one with it
    if (sTakenOver === 'file') return <SaveModal pIsSave owner={read.getBoards().find((aBoard) => aBoard.id === sPicked?.key)} setIsOpen={onClose} />;
    if (sTakenOver === 'stage')
        return (
            <StageModal
                pOnClose={() => setTakenOver(undefined)}
                pOnDone={() => {
                    setTakenOver(undefined);
                    void loadStages();
                }}
            />
        );
    if (sSetup)
        return (
            <FirstSaveModal
                setup={sSetup}
                running={sIsSaving}
                onClose={onClose}
                onSaveFile={sPicked?.tab ? () => setTakenOver('file') : undefined}
                onRetry={() => void handleSave()}
            />
        );

    const none = () => {
        if (sIsStages && !sStages) return <p role="status">{t('workspace.library.add.loading.message')}</p>;
        if (sIsStages && sStages && !sStages.ok)
            return (
                <p role="alert">
                    {t('workspace.library.add.stages-unusable.error')} <span>{sStages.reason}</span>
                </p>
            );
        if (sText) return <p>{t('workspace.library.add.no-match.message')}</p>;
        if (sIsStages) return <p>{t('workspace.library.add.no-files.message')}</p>;
        return (
            <p>
                {t('workspace.library.add.no-tabs.message')}{' '}
                <button
                    type="button"
                    className={list.link}
                    onClick={() => {
                        onClose();
                        openSqlEditor();
                    }}
                >
                    {t('workspace.open-sql.label')}
                </button>
            </p>
        );
    };

    const sUnread = sStages?.ok ? sStages.data.unread : [];
    const sCut = sStages?.ok ? sStages.data.cut : [];

    return (
        <Modal.Root isOpen onClose={onClose} className={list.dialog} data-testid="library-add-modal">
            <Modal.Header>
                <Modal.Title>{t('workspace.library.add.title')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <div className={list.head}>
                    <div className={list.segment} role="group" aria-label={t('workspace.library.add.sources.aria-label')}>
                        {(
                            [
                                ['tabs', 'workspace.library.add.tabs.label', sTabs.length],
                                ['stages', 'workspace.library.add.stages.label', sStages?.ok ? sFiles.length : ''],
                            ] as const
                        ).map(([aSource, aLabel, aCount]) => (
                            <button
                                key={aSource}
                                type="button"
                                aria-pressed={aSource === sSource}
                                onClick={() => handleSource(aSource)}
                                data-testid={`library-add-${aSource}`}
                            >
                                {t(aLabel)} <span>{aCount}</span>
                            </button>
                        ))}
                    </div>
                    <label className={list.search}>
                        <LuSearch size={16} aria-hidden />
                        <input
                            type="text"
                            value={sQuery}
                            placeholder={t(sIsStages ? 'workspace.library.add.search-stages.placeholder' : 'workspace.library.add.search-tabs.placeholder')}
                            aria-label={t(sIsStages ? 'workspace.library.add.search-stages.placeholder' : 'workspace.library.add.search-tabs.placeholder')}
                            onChange={(aEvent) => handleSearch(aEvent.target.value)}
                            data-testid="library-add-search"
                        />
                    </label>
                </div>
                <div
                    className={list.list}
                    role="radiogroup"
                    aria-label={t(sIsStages ? 'workspace.library.add.stages.label' : 'workspace.library.add.tabs.label')}
                    ref={sListRef}
                    onKeyDown={handleListKey}
                    data-testid="library-add-list"
                >
                    {sShown.map((aRow, aIndex) => {
                        const sIsPicked = aRow.key === sPicked?.key;
                        return (
                            <button
                                key={aRow.key}
                                type="button"
                                role="radio"
                                aria-checked={sIsPicked}
                                tabIndex={sIsPicked || (aIndex === 0 && !sShown.some((aOther) => aOther.key === sPicked?.key)) ? 0 : -1}
                                autoFocus={sIsPicked}
                                onClick={() => choose(aRow)}
                                data-testid={`library-add-row-${aRow.key}`}
                            >
                                <i aria-hidden>{icons(aRow.icon)}</i>
                                <span>
                                    <b title={aRow.name}>{aRow.name}</b>
                                    <em>{aRow.detail}</em>
                                </span>
                                <small>{aRow.note}</small>
                            </button>
                        );
                    })}
                    {sShown.length === 0 ? none() : null}
                    {sRows.length > sShown.length ? (
                        <p>{t('workspace.library.add.more.message', { countText: formatCount(sRows.length - sShown.length) })}</p>
                    ) : null}
                    {sIsStages && sCut.length ? <p>{t('workspace.library.add.cut.message', { stages: sCut.join(', ') })}</p> : null}
                    {sIsStages
                        ? sUnread.map(({ stage, reason }) => (
                              <p key={stage} role="alert">
                                  {t('workspace.library.add.unlisted.error', { stage })} <span>{reason}</span>
                              </p>
                          ))
                        : null}
                </div>
                {sIsStages && sStages?.ok ? (
                    <p className={list.note}>
                        <TaggedText
                            i18nKey="workspace.library.add.folder.hint"
                            values={{}}
                            components={{
                                stage: <button type="button" className={list.link} onClick={() => setTakenOver('stage')} data-testid="library-add-stage" />,
                            }}
                        />
                    </p>
                ) : null}
                {sPicked ? (
                    <>
                        <Input
                            id={sNameId}
                            label={t('common.name.label')}
                            fullWidth
                            autoComplete="off"
                            maxLength={255}
                            value={sName}
                            error={sIsNameless ? t('workspace.library.name.error') : undefined}
                            data-testid="library-add-name"
                            onChange={(aEvent) => {
                                setName(aEvent.target.value);
                                setIsNameless(false);
                            }}
                            onKeyDown={(aEvent) => {
                                if (aEvent.key === 'Enter' && !aEvent.nativeEvent.isComposing) void handleSave();
                            }}
                        />
                        {sContent ? (
                            <details
                                className={styles.peek}
                                key={sPicked.key}
                                onToggle={(aEvent) => setPeeked(aEvent.currentTarget.open ? sPicked.key : undefined)}
                            >
                                <summary data-testid="library-add-content">{t('workspace.library.add.peek.label')}</summary>
                                <div>
                                    <CodeView language={languageOf(sKind)!} text={sContent} />
                                </div>
                            </details>
                        ) : null}
                        <p className={list.note}>
                            {sSame
                                ? t('workspace.library.next-version.hint', { name: sSame.name, version: sSame.version })
                                : sPicked.file
                                  ? t('workspace.library.add.file.hint')
                                  : t('workspace.library.add.version.hint')}
                        </p>
                    </>
                ) : null}
                {sFailure ? (
                    <Alert
                        title={t('workspace.library.save.error')}
                        message={sFailure === 'closed' ? t('workspace.library.add.closed.error') : workspaceFailureText(sFailure, t)}
                    />
                ) : null}
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel className={dialog.plain}>{t('common.cancel.label')}</Modal.Cancel>
                <Button loading={sIsSaving} disabled={!sPicked} onClick={() => void handleSave()} data-testid="library-add-confirm">
                    {sSame ? t('workspace.library.save-version.label', { version: sSame.version + 1 }) : t('group-widget.add.label')}
                </Button>
            </Modal.Footer>
        </Modal.Root>
    );
};
