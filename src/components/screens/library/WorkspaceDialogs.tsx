import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    createWorkspace,
    deleteWorkspace,
    getWorkspaceContents,
    moveWorkspaceDoc,
    renameWorkspace,
    type Workspace,
    type WorkspaceContents,
    type WorkspaceDoc,
    type WorkspaceFailure,
} from '@/api/repository/workspaceDocs';
import { formatCount } from '@/components/screens/history/historyModel';
import { Alert, Button, Input, Modal, Toast } from '@/design-system/components';
import { useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { showTranslatedToast } from '@/i18n/LiveText';
import { isBoardSaved } from '@/utils/boardSaveStatus';
import icons from '@/utils/icons';
import { docLinkOf } from './docTab';
import { DocumentDialog } from './DocumentDialog';
import { useLibrary, workspaceName } from './useLibrary';
import { MAX_WORKSPACE_NAME, workspaceNameError } from './WorkspaceField';
import { workspaceFailureText } from './workspaceFailure';
import dialog from '../shared/Dialog.module.scss';
import list from '../shared/PickList.module.scss';
import styles from './Workspaces.module.scss';

/** Names a new workspace, or (`workspace`) gives one another name. */
export const WorkspaceNameModal = ({ workspace, onClose, onCreated }: { workspace?: Workspace; onClose: () => void; onCreated?: (aId: string) => void }) => {
    const { t } = useTranslation();
    const { reload, addWorkspace, renameRow } = useLibrary();
    const [sName, setName] = useState(() => (workspace ? workspaceName(workspace, t) : ''));
    const [sError, setError] = useState('');
    const [sFailure, setFailure] = useState<WorkspaceFailure>();
    const [sIsBusy, setIsBusy] = useState(false);
    const sField = useRef<HTMLInputElement>(null);
    useEffect(() => sField.current?.select(), []);

    const handleSave = async () => {
        if (sIsBusy) return;
        const sNew = sName.trim();
        if (workspace && sNew === workspaceName(workspace, t)) return onClose();
        setIsBusy(true);
        setFailure(undefined);
        // the list may not be read yet, or be old
        const sList = await reload();
        const sReason = sList?.ok
            ? workspaceNameError(
                  sNew,
                  sList.data.workspaces.filter(({ id }) => id !== workspace?.id).map((aOne) => workspaceName(aOne, t)),
              )
            : '';
        if (!sList?.ok || sReason) {
            setIsBusy(false);
            setError(sReason);
            return sList && !sList.ok ? setFailure(sList) : undefined;
        }
        const sResult = await (workspace ? renameWorkspace(workspace.id, sNew) : createWorkspace(sNew)).catch(() => undefined);
        setIsBusy(false);
        if (!sResult) return;
        if (!sResult.ok) return setFailure(sResult);
        if (workspace) renameRow(workspace.id, sNew);
        else if (sResult.data) {
            addWorkspace(sResult.data);
            showTranslatedToast(Toast.success, (aT) => aT('workspace.library.workspace.create.success', { name: sNew }), { id: 'library-workspace' });
        }
        onClose();
        if (sResult.data) onCreated?.(sResult.data.id);
    };

    return (
        <DocumentDialog
            title={t(workspace ? 'workspace.library.workspace.rename.title' : 'workspace.library.workspace.create.title')}
            isBusy={sIsBusy}
            onClose={onClose}
            className={dialog.ground}
            data-testid="library-workspace-modal"
            footer={
                <>
                    <Modal.Cancel className={dialog.plain}>{t('common.cancel.label')}</Modal.Cancel>
                    <Button loading={sIsBusy} onClick={() => void handleSave()} data-testid="library-workspace-confirm">
                        {t(workspace ? 'save-dialog.save.label' : 'workspace.library.workspace.create.label')}
                    </Button>
                </>
            }
        >
            <Input
                ref={sField}
                className={styles.field}
                label={t('common.name.label')}
                fullWidth
                autoFocus
                autoComplete="off"
                maxLength={MAX_WORKSPACE_NAME}
                value={sName}
                placeholder={t('workspace.library.workspace.name.placeholder')}
                error={sError ? t(sError) : undefined}
                onChange={(aEvent) => {
                    setName(aEvent.target.value);
                    setError('');
                }}
                onKeyDown={(aEvent) => aEvent.key === 'Enter' && !aEvent.nativeEvent.isComposing && void handleSave()}
                data-testid="library-workspace-name"
            />
            {sFailure ? (
                <Alert
                    title={t(workspace ? 'workspace.library.workspace.rename.error' : 'workspace.library.workspace.create.error')}
                    message={sFailure.cause === 'missing' ? t('workspace.library.workspace.gone.error') : workspaceFailureText(sFailure, t)}
                />
            ) : null}
        </DocumentDialog>
    );
};

/** Deletes a workspace with all that is in it: what that is, is read as the dialog opens. */
export const WorkspaceDeleteModal = ({ workspace, onClose }: { workspace: Workspace; onClose: () => void }) => {
    const { t } = useTranslation();
    const { reload, drop, currentId, pick } = useLibrary();
    const read = useReadTabsTransaction();
    const { closeTab } = useTabRuntimeCommands();
    const [sContents, setContents] = useState<WorkspaceContents>();
    const [sUnread, setUnread] = useState<WorkspaceFailure>();
    const [sFailure, setFailure] = useState<WorkspaceFailure>();
    const [sIsDeleting, setIsDeleting] = useState(false);
    const sName = workspaceName(workspace, t);

    const sIsLive = useRef(true);
    const readContents = useCallback(async () => {
        const sResult = await getWorkspaceContents(workspace.id).catch(() => undefined);
        if (!sResult || !sIsLive.current) return;
        setUnread(sResult.ok ? undefined : sResult);
        if (sResult.ok) setContents(sResult.data);
    }, [workspace.id]);
    useEffect(() => {
        sIsLive.current = true;
        void readContents();
        return () => {
            sIsLive.current = false;
        };
    }, [readContents]);

    const tabsOf = (aDocs: readonly WorkspaceDoc[]) => read.getBoards().filter((aBoard) => aDocs.some(({ id }) => id === docLinkOf(aBoard)?.id));
    const sHasUnsaved = tabsOf(sContents?.docs ?? []).some((aBoard) => !isBoardSaved(aBoard));

    const handleDelete = async () => {
        if (sIsDeleting || !sContents) return;
        setIsDeleting(true);
        setFailure(undefined);
        const sResult = await deleteWorkspace(workspace.id, sContents.docs).catch(() => undefined);
        if (sResult?.ok) {
            // the tabs go with their documents, as the dialog said
            for (const { id } of tabsOf(sContents.docs)) closeTab(id);
            if (sContents.docs.some(({ id }) => id === currentId)) pick('');
            for (const { id } of sContents.docs) drop(id);
            void reload();
            showTranslatedToast(Toast.success, (aT) => aT('workspace.library.workspace.delete.success', { name: sName }), { id: 'library-workspace' });
            return onClose();
        }
        // what is there now, for the next try to be of
        if (sResult) await Promise.all([reload(), readContents()]);
        setIsDeleting(false);
        setFailure(sResult);
    };

    const body = () => {
        if (sUnread && !sContents) return <Alert title={t('workspace.library.workspace.delete-unread.error')} message={workspaceFailureText(sUnread, t)} />;
        if (!sContents) return <p role="status">{t('workspace.library.workspace.delete-reading.message')}</p>;
        if (!sContents.docs.length) return <p>{t('workspace.library.workspace.delete-empty.body')}</p>;
        return (
            <p>
                {t('workspace.library.workspace.delete.body', { documents: formatCount(sContents.docs.length), versions: formatCount(sContents.versions) })}
                {sHasUnsaved ? (
                    <>
                        {' '}
                        <b>{t('workspace.library.workspace.delete-unsaved.body')}</b>
                    </>
                ) : null}
            </p>
        );
    };

    return (
        <DocumentDialog
            title={t('workspace.library.workspace.delete.title')}
            isBusy={sIsDeleting}
            onClose={onClose}
            className={dialog.ground}
            data-testid="library-workspace-delete-modal"
            footer={
                <>
                    <Button variant="secondary" autoFocus className={dialog.plain} disabled={sIsDeleting} onClick={onClose}>
                        {t('common.cancel.label')}
                    </Button>
                    <Button variant="danger" loading={sIsDeleting} disabled={!sContents} onClick={() => void handleDelete()} data-testid="library-workspace-delete-confirm">
                        {t('explorer.delete.label')}
                    </Button>
                </>
            }
        >
            <p>
                <b>{sName}</b>
            </p>
            {body()}
            {sFailure ? (
                <Alert
                    title={t('workspace.library.workspace.delete.error')}
                    message={sFailure.cause === 'conflict' ? t('workspace.library.workspace.delete-changed.message') : workspaceFailureText(sFailure, t)}
                />
            ) : null}
        </DocumentDialog>
    );
};

/** Puts a document in another workspace, its versions with it. One that has a document of the same name does not take it. */
export const MoveDocumentModal = ({ doc, onClose }: { doc: Pick<WorkspaceDoc, 'id' | 'name' | 'workspace'>; onClose: () => void }) => {
    const { t } = useTranslation();
    const { docs, workspaces, reload } = useLibrary();
    const sNow = docs.find(({ id }) => id === doc.id) ?? doc;
    const [sPicked, setPicked] = useState(doc.workspace);
    const [sFailure, setFailure] = useState<WorkspaceFailure>();
    const [sIsMoving, setIsMoving] = useState(false);
    const sList = useRef<HTMLDivElement>(null);
    const isTaken = (aDocs: readonly WorkspaceDoc[]) => sPicked !== sNow.workspace && aDocs.some((aDoc) => aDoc.id !== doc.id && aDoc.workspace === sPicked && aDoc.name === sNow.name);
    const sTarget = workspaces.find(({ id }) => id === sPicked);

    const handleMove = async () => {
        if (sIsMoving || !sTarget) return;
        setIsMoving(true);
        setFailure(undefined);
        // the name may have been taken there since, or the workspace deleted: the dialog says so once the list is read
        const sFresh = await reload();
        const sCanMove = !!sFresh?.ok && sFresh.data.workspaces.some(({ id }) => id === sPicked) && !isTaken(sFresh.data.docs);
        const sResult = sCanMove ? await moveWorkspaceDoc(doc.id, sPicked).catch(() => undefined) : sFresh;
        if (sCanMove) await reload();
        setIsMoving(false);
        if (!sResult) return;
        if (!sResult.ok) return setFailure(sResult);
        if (!sCanMove) return;
        showTranslatedToast(Toast.success, (aT) => aT('workspace.library.workspace.move.success', { name: workspaceName(sTarget, aT) }), { id: 'library-workspace' });
        onClose();
    };

    /** Up and Down pick the row before and after, as in any list of radio buttons. */
    const handleListKey = (aEvent: React.KeyboardEvent) => {
        const sStep = aEvent.key === 'ArrowDown' ? 1 : aEvent.key === 'ArrowUp' ? -1 : 0;
        if (!sStep) return;
        aEvent.preventDefault();
        const sNext = Math.min(workspaces.length - 1, Math.max(0, workspaces.findIndex(({ id }) => id === sPicked) + sStep));
        setPicked(workspaces[sNext].id);
        sList.current?.querySelectorAll<HTMLElement>('[role="radio"]')[sNext]?.focus();
    };

    return (
        <DocumentDialog
            title={t('workspace.library.workspace.move.title')}
            isWide
            isBusy={sIsMoving}
            onClose={onClose}
            className={dialog.ground}
            data-testid="library-move-modal"
            footer={
                <>
                    <Modal.Cancel className={dialog.plain}>{t('common.cancel.label')}</Modal.Cancel>
                    <Button
                        loading={sIsMoving}
                        disabled={!sTarget || sPicked === sNow.workspace || isTaken(docs)}
                        onClick={() => void handleMove()}
                        data-testid="library-move-confirm"
                    >
                        {t('workspace.library.workspace.move.label')}
                    </Button>
                </>
            }
        >
            <p>
                <b>{sNow.name}</b>
            </p>
            <div
                ref={sList}
                className={`${list.list} ${styles.targets}`}
                role="radiogroup"
                aria-label={t('workspace.library.workspace.move.aria-label')}
                onKeyDown={handleListKey}
            >
                {workspaces.map((aOne, aIndex) => {
                    const { id } = aOne;
                    const sCount = docs.filter(({ workspace }) => workspace === id).length;
                    return (
                        <button
                            key={id}
                            type="button"
                            role="radio"
                            aria-checked={id === sPicked}
                            tabIndex={id === sPicked || (!sTarget && aIndex === 0) ? 0 : -1}
                            autoFocus={id === sPicked}
                            onClick={() => setPicked(id)}
                            data-testid={`library-move-${id}`}
                        >
                            <i aria-hidden>{icons('closedDirectory')}</i>
                            <span>
                                <b title={workspaceName(aOne, t)}>{workspaceName(aOne, t)}</b>
                            </span>
                            <small>
                                {id === sNow.workspace
                                    ? t('workspace.library.workspace.move-here.label')
                                    : t('workspace.library.workspace.count.label', { count: sCount, countText: formatCount(sCount) })}
                            </small>
                        </button>
                    );
                })}
            </div>
            {!sTarget || isTaken(docs) ? (
                <p className={styles.refused} role="alert">
                    {t(sTarget ? 'workspace.library.workspace.move-taken.error' : 'workspace.library.workspace.gone.error')}
                </p>
            ) : (
                <p>{t('workspace.library.workspace.move.hint')}</p>
            )}
            {sFailure ? <Alert title={t('workspace.library.workspace.move.error')} message={workspaceFailureText(sFailure, t)} /> : null}
        </DocumentDialog>
    );
};
