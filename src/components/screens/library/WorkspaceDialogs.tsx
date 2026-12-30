import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    createWorkspace,
    deleteWorkspace,
    getWorkspaceContents,
    renameWorkspace,
    withFolders,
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
import { pathName, pathOf, useLibrary, workspaceName } from './useLibrary';
import { judgeMove, moveAnswerText, nameOf, placeOf, refusedLines, refusedText, someNames, useMove, type Moved } from './useMove';
import { MAX_WORKSPACE_NAME, workspaceNameError } from './WorkspaceField';
import { workspaceFailureText } from './workspaceFailure';
import dialog from '../shared/Dialog.module.scss';
import list from '../shared/PickList.module.scss';
import styles from './Workspaces.module.scss';

/** How the dialogs of a workspace and those of a folder say it. */
const wordsOf = (aIsFolder: boolean) => (aIsFolder ? 'workspace.library.folder' : 'workspace.library.workspace');

interface WorkspaceNameModalProps {
    /** The one given another name; none for a new one. */
    workspace?: Workspace;
    /** What a new folder is made in; none for a new workspace. */
    parent?: string;
    onClose: () => void;
    onCreated?: (aId: string) => void;
}

/** Names a new workspace or folder, or gives one another name. */
export const WorkspaceNameModal = ({ workspace, parent = workspace?.parent, onClose, onCreated }: WorkspaceNameModalProps) => {
    const { t } = useTranslation();
    const { reload, addWorkspace, renameRow } = useLibrary();
    const sWords = wordsOf(!!parent);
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
                  sList.data.workspaces.filter((aOne) => aOne.id !== workspace?.id && aOne.parent === parent).map((aOne) => workspaceName(aOne, t)),
                  !!parent,
              )
            : '';
        if (!sList?.ok || sReason) {
            setIsBusy(false);
            setError(sReason);
            return sList && !sList.ok ? setFailure(sList) : undefined;
        }
        const sResult = await (workspace ? renameWorkspace(workspace.id, sNew) : createWorkspace(sNew, parent)).catch(() => undefined);
        setIsBusy(false);
        if (!sResult) return;
        if (!sResult.ok) return setFailure(sResult);
        if (workspace) renameRow(workspace.id, sNew);
        else if (sResult.data) {
            addWorkspace(sResult.data);
            showTranslatedToast(Toast.success, (aT) => aT(`${sWords}.create.success`, { name: sNew }), { id: 'library-workspace' });
        }
        onClose();
        if (sResult.data) onCreated?.(sResult.data.id);
    };

    return (
        <DocumentDialog
            title={t(`${sWords}.${workspace ? 'rename' : 'create'}.title`)}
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
                placeholder={t(`${sWords}.name.placeholder`)}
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
                    title={t(`${sWords}.${workspace ? 'rename' : 'create'}.error`)}
                    message={sFailure.cause === 'missing' ? t('workspace.library.workspace.gone.error') : workspaceFailureText(sFailure, t)}
                />
            ) : null}
        </DocumentDialog>
    );
};

/** Deletes a workspace or a folder with all that is in it: what that is, is read as the dialog opens. */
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
    const sWords = wordsOf(!!workspace.parent);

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
            showTranslatedToast(Toast.success, (aT) => aT(`${sWords}.delete.success`, { name: sName }), { id: 'library-workspace' });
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
        const sFolders = sContents.folders ? ` ${t('workspace.library.folder.delete-inside.body', { count: sContents.folders, countText: formatCount(sContents.folders) })}` : '';
        if (!sContents.docs.length)
            return (
                <p>
                    {t(`${sWords}.delete-empty.body`)}
                    {sFolders}
                </p>
            );
        return (
            <p>
                {t(`${sWords}.delete.body`, { documents: formatCount(sContents.docs.length), versions: formatCount(sContents.versions) })}
                {sFolders}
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
            title={t(`${sWords}.delete.title`)}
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
                    title={t(`${sWords}.delete.error`)}
                    message={sFailure.cause === 'conflict' ? t(`${sWords}.delete-changed.message`) : workspaceFailureText(sFailure, t)}
                />
            ) : null}
        </DocumentDialog>
    );
};

interface MoveModalProps {
    moved: readonly Moved[];
    onClose: () => void;
    onMoved?: (aMoved: Moved[]) => void;
}
/** Puts documents, the versions of each with it, and folders with all that is in them, in another workspace or folder. */
export const MoveModal = ({ moved, onClose, onMoved }: MoveModalProps) => {
    const { t } = useTranslation();
    const { docs, workspaces } = useLibrary();
    const move = useMove();
    const sLibrary = { docs, workspaces };
    // still told once one is gone
    const [sNames] = useState(() => moved.map((aOne) => nameOf(sLibrary, aOne)));
    const sFroms = new Set(moved.map((aOne) => placeOf(sLibrary, aOne)));
    /** Where they all are. */
    const sFrom = sFroms.size === 1 ? [...sFroms][0] : undefined;
    const [sPicked, setPicked] = useState(sFrom ?? '');
    const [sFailure, setFailure] = useState<WorkspaceFailure>();
    const [sIsMoving, setIsMoving] = useState(false);
    const sList = useRef<HTMLDivElement>(null);
    const sIsMany = moved.length > 1;
    const sIsFolder = moved[0].kind === 'folder';
    // a folder is not offered itself, nor what is in it
    const sInside = new Set(moved.flatMap(({ kind, id }) => (kind === 'folder' ? [...withFolders(workspaces, id)] : [])));
    const sPlaces = workspaces.filter(({ id }) => !sInside.has(id));
    const { going, refused } = sPicked || !sIsMany ? judgeMove(sLibrary, moved, sPicked) : { going: [], refused: [] };
    const sTarget = sPlaces.find(({ id }) => id === sPicked);

    const handleMove = async () => {
        if (sIsMoving || !sTarget) return;
        setIsMoving(true);
        setFailure(undefined);
        const sAnswer = await move(moved, sPicked);
        setIsMoving(false);
        if (!sAnswer) return;
        // why none can go is told from the list, which was read again
        if (!sAnswer.moved.length) {
            const [sFirst] = sAnswer.refused;
            return 'failure' in sFirst ? setFailure(sFirst.failure) : undefined;
        }
        const sIsWhole = !sAnswer.refused.length;
        showTranslatedToast(sIsWhole ? Toast.success : Toast.warning, (aT) => moveAnswerText(sAnswer, pathName(workspaces, sPicked, aT), aT), { id: 'library-workspace' });
        onMoved?.(sAnswer.moved);
        onClose();
    };

    /** Up and Down pick the row before and after, as in any list of radio buttons. */
    const handleListKey = (aEvent: React.KeyboardEvent) => {
        const sStep = aEvent.key === 'ArrowDown' ? 1 : aEvent.key === 'ArrowUp' ? -1 : 0;
        if (!sStep) return;
        aEvent.preventDefault();
        const sNext = Math.min(sPlaces.length - 1, Math.max(0, sPlaces.findIndex(({ id }) => id === sPicked) + sStep));
        setPicked(sPlaces[sNext].id);
        sList.current?.querySelectorAll<HTMLElement>('[role="radio"]')[sNext]?.focus();
    };

    return (
        <DocumentDialog
            title={sIsMany ? t('workspace.library.move-many.title', { count: moved.length, countText: formatCount(moved.length) }) : t('workspace.library.workspace.move.title')}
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
                        disabled={!sTarget || !going.length}
                        onClick={() => void handleMove()}
                        data-testid="library-move-confirm"
                    >
                        {t('workspace.library.workspace.move.label')}
                    </Button>
                </>
            }
        >
            <p>
                <b>{someNames(sNames, t)}</b>
            </p>
            <div
                ref={sList}
                className={`${list.list} ${styles.targets}`}
                role="radiogroup"
                aria-label={t('workspace.library.workspace.move.aria-label')}
                onKeyDown={handleListKey}
            >
                {sPlaces.map((aOne, aIndex) => {
                    const { id } = aOne;
                    const sDepth = pathOf(workspaces, id).length - 1;
                    const sHeld = withFolders(workspaces, id);
                    const sCount = docs.filter(({ workspace }) => sHeld.has(workspace)).length;
                    return (
                        <button
                            key={id}
                            type="button"
                            role="radio"
                            aria-checked={id === sPicked}
                            tabIndex={id === sPicked || (!sTarget && aIndex === 0) ? 0 : -1}
                            autoFocus={id === sPicked}
                            style={sDepth ? { paddingLeft: 10 + sDepth * 18 } : undefined}
                            onClick={() => setPicked(id)}
                            data-testid={`library-move-${id}`}
                        >
                            <i aria-hidden>{icons('closedDirectory')}</i>
                            <span>
                                <b title={pathName(workspaces, id, t)}>{workspaceName(aOne, t)}</b>
                            </span>
                            <small>
                                {id === sFrom
                                    ? t('workspace.library.workspace.move-here.label')
                                    : t('workspace.library.workspace.count.label', { count: sCount, countText: formatCount(sCount) })}
                            </small>
                        </button>
                    );
                })}
            </div>
            {refused.length ? (
                <p className={styles.refused} role="alert">
                    {sIsMany
                        ? [t('workspace.library.move-many.stay.message', { count: refused.length, countText: formatCount(refused.length) }), ...refusedLines(refused, t)].map((aLine) => (
                              <span key={aLine}>{aLine}</span>
                          ))
                        : refusedText(refused[0], t)}
                </p>
            ) : (
                <p>{t(sIsMany ? 'workspace.library.move-many.hint' : sIsFolder ? 'workspace.library.folder.move.hint' : 'workspace.library.workspace.move.hint')}</p>
            )}
            {sFailure ? (
                <Alert
                    title={
                        sIsMany
                            ? t('workspace.library.move-many.error', { count: moved.length, totalText: formatCount(moved.length) })
                            : t(sIsFolder ? 'workspace.library.folder.move.error' : 'workspace.library.workspace.move.error')
                    }
                    message={workspaceFailureText(sFailure, t)}
                />
            ) : null}
        </DocumentDialog>
    );
};
