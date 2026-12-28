import type { TFunction } from 'i18next';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { createWorkspaceDoc, saveWorkspaceDoc, type WorkspaceFailure } from '@/api/repository/workspaceDocs';
import { CodeView } from '@/components/monaco/CodeView';
import { SaveModal } from '@/components/side/FileExplorer/SaveModal';
import { Alert, Button, Input, Modal, Toast } from '@/design-system/components';
import { useReadTabsTransaction, useTabRuntimeCommands, type GBoardListType } from '@/features/tabs/runtime';
import { LiveText, showTranslatedToast } from '@/i18n/LiveText';
import { docLinkOf, linkToDoc, markSaved } from './docTab';
import { freeName, isNameless, languageOf, tabContent, withKind } from './documentKinds';
import { DocumentDialog } from './DocumentDialog';
import { FirstSaveModal } from './FirstSaveModal';
import { useDocTab, useShowDocument } from './useDocTab';
import { useLibrary } from './useLibrary';
import { useWorkspaceChoice, WorkspaceField } from './WorkspaceField';
import { workspaceFailureText } from './workspaceFailure';
import dialog from '../shared/Dialog.module.scss';
import styles from './AddDocumentModal.module.scss';

// Adding to My workspace (#1610), whichever dialog asks for it: the one with a list to pick from (AddDocumentModal), or
// the one a tab opens for itself (AddTabModal).

/** What is added: an open tab's content. */
export interface AddSource {
    key: string;
    /** The name the document is offered. */
    title: string;
    tab: GBoardListType;
}

export interface AddOptions {
    source?: AddSource;
    /** The offered name gives way to a document that has it, with a number. Otherwise it is saved as that document's next version. */
    isNumbered?: boolean;
    /** The page in view stays, and the message leads to the document. Otherwise the document is shown. */
    isStaying?: boolean;
    /** The workspace it is offered; without it, the one looked at last. */
    workspace?: string;
    onClose: () => void;
}

const NAME = '\uFFFC';
/** What is said of a document in one sentence. A long name is cut; the rest of the sentence is not. */
const NamedText = ({ name, render }: { name: string; render: (t: TFunction, aName: string) => string }) => {
    const { t } = useTranslation();
    const [sBefore, sAfter] = render(t, NAME).split(NAME);
    return (
        <span>
            {sBefore}
            <span className={styles.cut} title={name}>
                {name}
            </span>
            {sAfter}
        </span>
    );
};

export const useAddDocument = ({ source, isNumbered, isStaying, workspace, onClose }: AddOptions) => {
    const { t } = useTranslation();
    const read = useReadTabsTransaction();
    const commands = useTabRuntimeCommands();
    const showDocument = useShowDocument();
    const docTab = useDocTab();
    const { docs: sAllDocs, put, reload } = useLibrary();
    const choice = useWorkspaceChoice(workspace);
    // a name is one document's in its workspace only
    const docs = sAllDocs.filter(choice.holds);
    const [sTyped, setTyped] = useState<string>();
    const [sIsNameless, setIsNameless] = useState(false);
    const [sFailure, setFailure] = useState<WorkspaceFailure | 'closed'>();
    const [sIsSaving, setIsSaving] = useState(false);
    // the first document makes the table it is kept in: how that went, once it did not go through
    const [sSetup, setSetup] = useState<WorkspaceFailure['setup']>();

    const sTitle = source?.title ?? '';
    const sIsOffered = !!isNumbered && sTyped === undefined;
    const sName = sTyped ?? (isNumbered ? freeName(sTitle, docs) : sTitle);
    const sKind = source?.tab.type ?? 'sql';
    const sFull = withKind(sName.trim(), sKind);
    const sSame = sName.trim() ? docs.find((aDoc) => aDoc.name === sFull) : undefined;

    const rename = (aName: string) => {
        setTyped(aName);
        setIsNameless(false);
    };
    /** For another source: its own name, and nothing said yet. */
    const reset = () => {
        setTyped(undefined);
        setIsNameless(false);
        setFailure(undefined);
    };

    const save = async () => {
        if (sIsSaving || !source) return;
        if (isNameless(sName, sKind)) return setIsNameless(true);
        // its content now, not when the dialog opened
        const sTab = read.getBoards().find((aBoard) => aBoard.id === source.tab.id);
        if (!sTab) return setFailure('closed');
        const sLink = docLinkOf(sTab);
        setIsSaving(true);
        setFailure(undefined);
        if (sLink && sSame?.id === sLink.id) {
            // its own document: the same as saving it in its editor
            const sEnd = await docTab.save(sTab.id);
            setIsSaving(false);
            if (sEnd === 'failed') return;
            if (!isStaying) {
                if (sEnd === 'asked') commands.selectTab(sTab.id);
                else showDocument(sLink.id);
            }
            return onClose();
        }
        if (sSetup) setSetup({ ...sSetup, steps: [] });
        let sNew = sFull;
        let sWorkspace = '';
        if (!sSame) {
            // the list may not be read yet, or be old: one with that name takes this as its next version, once the dialog has said so
            const sList = await reload();
            const sThere = sList?.ok ? sList.data.docs.filter(choice.holds) : [];
            const sIsTaken = sThere.some((aDoc) => aDoc.name === sFull);
            if (!sList?.ok || (sIsTaken && !sIsOffered)) {
                setIsSaving(false);
                setSetup(undefined);
                return sList && !sList.ok ? setFailure(sList) : undefined;
            }
            if (sIsTaken) sNew = freeName(sTitle, sThere);
            const sPlace = await choice.settle(sList.data, sSetup && ((aSteps) => setSetup({ ...sSetup, steps: aSteps }))).catch(() => undefined);
            if (!sPlace?.ok) {
                setIsSaving(false);
                setSetup(sPlace?.setup);
                return sPlace && !sPlace.setup ? setFailure(sPlace) : undefined;
            }
            sWorkspace = sPlace.data;
        }
        const sSaved = tabContent(sTab);
        const create = () =>
            createWorkspaceDoc(sNew, sKind, sSaved, sWorkspace, sSetup && ((aSteps) => setSetup({ ...sSetup, steps: aSteps })));
        const sResult = await (sSame ? saveWorkspaceDoc(sSame, sSaved) : create()).catch(() => undefined);
        setIsSaving(false);
        if (!sResult) return;
        if (!sResult.ok) {
            if (sResult.cause === 'unread') {
                void reload();
                showTranslatedToast(Toast.error, (t) => t('workspace.library.save-unread.error', { name: sNew, reason: workspaceFailureText(sResult, t) }), {
                    id: 'library-save',
                });
                return onClose();
            }
            // the button names the version it would make: read the list again so it names the right one
            if (sResult.cause !== 'failed') void reload();
            setSetup(sResult.setup);
            if (sResult.setup) return;
            // it may be there after all: the next try finds it by this name, and makes no second one
            if (sResult.code === 'no-response') setTyped(sNew);
            return setFailure(sResult);
        }
        const sDoc = sResult.data;
        put(sDoc);
        // a tab on no file is this document's from now on; one on a file stays the file's
        if (!sTab.path)
            commands.updateBoards((aBoards) =>
                aBoards.map((aBoard) => (aBoard.id === sTab.id && !aBoard.path ? markSaved(linkToDoc(aBoard, sDoc), sTab) : aBoard)),
            );
        const say = (aT: TFunction, name: string) =>
            sSame ? aT('workspace.library.save.success', { name, version: sDoc.version }) : aT('workspace.library.add.done.success', { name });
        if (isStaying)
            Toast.success(say(t, sNew), {
                id: 'library-save',
                duration: 8000,
                content: <NamedText name={sNew} render={say} />,
                action: { label: <LiveText render={(aT) => aT('workspace.library.show.label')} />, onClick: () => showDocument(sDoc.id) },
            });
        else {
            showDocument(sDoc.id);
            showTranslatedToast(Toast.success, (aT) => say(aT, sNew), { id: 'library-save' });
        }
        onClose();
    };

    return {
        source,
        choice,
        kind: sKind,
        name: sName,
        isTyped: sTyped !== undefined,
        isNameless: sIsNameless,
        /** The document that has the name: it takes what is added as its next version. */
        same: sSame,
        setup: sSetup,
        failure: sFailure,
        isSaving: sIsSaving,
        rename,
        reset,
        save,
    };
};

export interface AddDocumentDialogProps {
    add: ReturnType<typeof useAddDocument>;
    onClose: () => void;
    /** What it is picked from, over its name. */
    children?: ReactNode;
    /** Said of a tab whose content is not text to look at. */
    summary?: string;
    nameRef?: React.Ref<HTMLInputElement>;
    isWide?: boolean;
    className?: string;
    /** For the dialog that tells the table could not be made, too. */
    ground: string;
}

/** The dialog: the name of what is added, what is in it, and what becomes of it. */
export const AddDocumentDialog = ({ add, onClose, children, summary, nameRef, isWide, className = '', ground }: AddDocumentDialogProps) => {
    const { t } = useTranslation();
    const read = useReadTabsTransaction();
    const sNameId = useId();
    const [sIsToFile, setIsToFile] = useState(false);
    const { source, same, failure } = add;
    const tab = source?.tab;
    const sText = tab && languageOf(add.kind) ? tabContent(tab) : '';

    // the file dialog takes over, and closes this one with it
    if (sIsToFile) return <SaveModal pIsSave owner={read.getBoards().find((aBoard) => aBoard.id === tab?.id)} setIsOpen={onClose} />;
    if (add.setup)
        return (
            <FirstSaveModal
                setup={add.setup}
                running={add.isSaving}
                onClose={onClose}
                onSaveFile={() => setIsToFile(true)}
                onRetry={() => void add.save()}
                className={ground}
            />
        );

    const hint = () => {
        if (same) return t('workspace.library.next-version.hint', { name: same.name, version: same.version });
        return tab?.path ? t('workspace.library.add.open-file.hint') : t('workspace.library.add.version.hint');
    };

    return (
        <DocumentDialog
            title={t('workspace.library.add.title')}
            isWide={isWide}
            isBusy={add.isSaving}
            onClose={onClose}
            className={`${className} ${ground}`}
            data-testid="library-add-modal"
            footer={
                <>
                    <Modal.Cancel className={dialog.plain}>{t('common.cancel.label')}</Modal.Cancel>
                    <Button loading={add.isSaving} disabled={!source} onClick={() => void add.save()} data-testid="library-add-confirm">
                        {same ? t('workspace.library.save-version.label', { version: same.version + 1 }) : t('group-widget.add.label')}
                    </Button>
                </>
            }
        >
            {children}
            {source ? (
                <>
                    <Input
                        ref={nameRef}
                        id={sNameId}
                        className={styles.name}
                        label={t('common.name.label')}
                        fullWidth
                        autoComplete="off"
                        maxLength={255}
                        value={add.name}
                        error={add.isNameless ? t('workspace.library.name.error') : undefined}
                        data-testid="library-add-name"
                        onChange={(aEvent) => add.rename(aEvent.target.value)}
                        onKeyDown={(aEvent) => {
                            if (aEvent.key === 'Enter' && !aEvent.nativeEvent.isComposing) void add.save();
                        }}
                    />
                    <WorkspaceField choice={add.choice} onEnter={() => void add.save()} />
                    {sText.trim() ? (
                        <details className={styles.peek} key={source.key}>
                            <summary data-testid="library-add-content">{t('workspace.library.add.peek.label')}</summary>
                            <div>
                                <CodeView language={languageOf(add.kind)!} text={sText} />
                            </div>
                        </details>
                    ) : summary ? (
                        <p className={styles.summary} data-testid="library-add-summary">
                            {summary}
                        </p>
                    ) : null}
                    <p>{hint()}</p>
                </>
            ) : null}
            {failure ? (
                <Alert
                    title={t('workspace.library.save.error')}
                    message={failure === 'closed' ? t('workspace.library.add.closed.error') : workspaceFailureText(failure, t)}
                />
            ) : null}
        </DocumentDialog>
    );
};
