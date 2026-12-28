import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SetupStep } from '@/api/repository/ownTableSetup';
import { createWorkspaceDoc, getWorkspaceDocContent, saveWorkspaceDoc, type WorkspaceDoc, type WorkspaceFailure } from '@/api/repository/workspaceDocs';
import { LiveText, showTranslatedToast } from '@/i18n/LiveText';
import { Alert, Button, Input, Modal, Toast } from '@/design-system/components';
import { compareString } from '@/utils';
import { withKind } from '../library/documentKinds';
import { FirstSaveModal } from '../library/FirstSaveModal';
import { useShowDocument } from '../library/useDocTab';
import { useLibrary } from '../library/useLibrary';
import { useWorkspaceChoice, WorkspaceField } from '../library/WorkspaceField';
import { workspaceFailureText } from '../library/workspaceFailure';
import { encodeStudio, placeName, sourceName, studioErrorText, type StudioSetup } from './studioModel';
import {
    askStudio,
    getStudio,
    getStudioDraftId,
    getStudioUncertainNames,
    isStudioChanged,
    isStudioUncertainDoc,
    loadStudio,
    markStudioUncertainDoc,
    markStudioUncertainName,
    relinkStudio,
    settleStudio,
    unlinkStudio,
    type StudioDoc,
} from './studioStore';
import dialog from '../shared/Dialog.module.scss';
import styles from '../library/DocumentTab.module.scss';

interface StudioNameOptions {
    name?: string;
    blocked?: readonly string[];
    uncertain?: boolean;
}
export type StudioDialog = ({ kind: 'name' } & StudioNameOptions) | { kind: 'newer' } | undefined;

let sIsSaving = false;

const load = (aDoc: StudioDoc, aContent: string) => {
    try {
        loadStudio(aDoc, aContent);
    } catch (aError) {
        showTranslatedToast(Toast.error, (t) => t('workspace.library.open.error', { name: aDoc.name, reason: studioErrorText(aError, t) }), { id: 'workspace-open' });
    }
};

/** Opens the newest version of the document in place of what is here. */
const useOpenLatest = () => {
    const [isOpening, setIsOpening] = useState(false);
    const open = async (aDoc: WorkspaceDoc) => {
        if (isOpening) return;
        const sDraftId = getStudioDraftId();
        setIsOpening(true);
        const sResult = await getWorkspaceDocContent(aDoc.id, aDoc.version).catch(() => undefined);
        setIsOpening(false);
        if (!sResult || getStudioDraftId() !== sDraftId) return;
        if (!sResult.ok)
            return void showTranslatedToast(
                Toast.error,
                (t) => t('workspace.library.open-version.error', { version: aDoc.version, reason: workspaceFailureText(sResult, t) }),
                { id: 'workspace-open' },
            );
        load(aDoc, sResult.data);
    };
    return { open, isOpening };
};

const fullName = (aName: string) => withKind(aName.trim(), 'analysis');

/** Saves the analysis on screen as its document's next version, as an editor's tab is (library/useDocTab). */
export const useStudioDoc = () => {
    const { put, reload } = useLibrary();
    const showDocument = useShowDocument();
    const [sDialog, setDialog] = useState<StudioDialog>();

    const save = useCallback(async (): Promise<'saved' | 'asked' | 'failed'> => {
        const sNow = getStudio();
        const sDraftId = getStudioDraftId();
        const { doc } = sNow;
        if (!doc) {
            const sUncertain = getStudioUncertainNames();
            setDialog({ kind: 'name', ...(sUncertain.length ? { blocked: sUncertain, uncertain: true } : {}) });
            return 'asked';
        }
        if (sIsSaving) return 'failed';
        if (isStudioUncertainDoc(doc)) {
            setDialog({ kind: 'name', name: doc.name, blocked: [doc.name], uncertain: true });
            return 'asked';
        }
        if (!isStudioChanged(sNow)) {
            showTranslatedToast(Toast.info, (t) => t('workspace.library.tab.unchanged.message', { version: doc.version }), { id: 'library-save' });
            return 'saved';
        }
        const sContent = encodeStudio(sNow.setup);
        sIsSaving = true;
        const sResult = await saveWorkspaceDoc({ ...doc, kind: 'analysis' }, sContent)
            .catch(() => undefined)
            .finally(() => (sIsSaving = false));
        // the session ended
        if (!sResult) return 'failed';
        const isSameDraft = () => getStudioDraftId() === sDraftId && getStudio().doc?.id === doc.id;
        const settle = (aDoc: StudioDoc) => isSameDraft() && settleStudio(aDoc, sContent, sDraftId);
        if (sResult.ok) {
            const { id, name, version } = sResult.data;
            // If another window wrote a higher revision right after our INSERT, settle baseline to the version we wrote.
            const sWritten = version > doc.version + 1 ? doc.version + 1 : version;
            const sWrittenName = version > doc.version + 1 ? doc.name : name;
            settle({ id, name: sWrittenName, version: sWritten });
            put(sResult.data);
            showTranslatedToast(Toast.success, (t) => t('workspace.library.tab.saved.success', { version: sWritten }), {
                id: 'library-save',
                duration: 8000,
                action: { label: <LiveText render={(t) => t('workspace.library.tab.see-versions.label')} />, onClick: () => showDocument(id) },
            });
            return 'saved';
        }
        if (sResult.cause === 'unread') {
            settle({ ...doc, version: doc.version + 1 });
            void reload();
            showTranslatedToast(
                Toast.error,
                (t) => t('workspace.library.save-unread.error', { name: `v${doc.version + 1}`, reason: workspaceFailureText(sResult, t) }),
                { id: 'library-save' },
            );
            return 'saved';
        }
        if (sResult.cause === 'failed') {
            if (sResult.code === 'no-response' && !sResult.beforeWrite) {
                // The write might have landed. Block duplicate writes to this version/name and refresh list without settling.
                markStudioUncertainDoc(doc, sDraftId);
                markStudioUncertainName(fullName(doc.name), sDraftId);
                void reload();
                showTranslatedToast(Toast.error, (t) => t('workspace.studio.save-uncertain.error', { name: doc.name }), {
                    id: 'library-save',
                    duration: 8000,
                    action: {
                        label: <LiveText render={(t) => t('workspace.library.tab.save-copy.label')} />,
                        onClick: () => {
                            if (isSameDraft()) setDialog({ kind: 'name', name: doc.name, blocked: [doc.name], uncertain: true });
                        },
                    },
                });
                return 'failed';
            }
            showTranslatedToast(Toast.error, (t) => t('workspace.library.tab.save-failed.error', { name: doc.name, reason: workspaceFailureText(sResult, t) }), {
                id: 'library-save',
                duration: 8000,
                action: {
                    label: <LiveText render={(t) => t('new-board.try-again.label')} />,
                    onClick: () => {
                        if (isSameDraft()) void save();
                    },
                },
            });
            return 'failed';
        }
        // a newer version, or none at all: the list says which, and the dialog what can be done
        await reload();
        if (!isSameDraft()) return 'failed';
        setDialog(sResult.cause === 'conflict' ? { kind: 'newer' } : { kind: 'name', name: doc.name });
        return 'asked';
    }, [put, reload, showDocument]);

    return { save, dialog: sDialog, setDialog };
};

/** `motor_01 and motor_02`, with the tables only when they are what tells them apart. */
const suggestName = ({ sources }: StudioSetup) => {
    const sNames = sources.map(sourceName);
    return sources
        .map((aSource, i) => (sNames.indexOf(sNames[i]) === i && sNames.lastIndexOf(sNames[i]) === i ? sNames[i] : `${placeName(aSource)} ${sNames[i]}`))
        .join(', ')
        .replace(/[\\/:*?"<>|]/g, ' ')
        .slice(0, 120);
};

const mergeBlocked = (aInitial: readonly string[], aStored: readonly string[]) => {
    const sList: string[] = [];
    for (const aName of [...aInitial, ...aStored]) {
        const sFull = fullName(aName);
        if (sFull && !sList.some((aOne) => compareString(aOne, sFull))) sList.push(sFull);
    }
    return sList;
};

/** Names the analysis, and makes it a document of My workspace. */
export const StudioNameModal = ({
    name,
    blocked = [],
    uncertain,
    onClose,
    onSaved,
    ground = '',
}: StudioNameOptions & { onClose: () => void; onSaved?: () => void; ground?: string }) => {
    const { t } = useTranslation();
    const { put, reload } = useLibrary();
    const choice = useWorkspaceChoice();
    const showDocument = useShowDocument();
    const [sName, setName] = useState(() => name ?? suggestName(getStudio().setup));
    const [sBlocked, setBlocked] = useState<string[]>(() => mergeBlocked(blocked, getStudioUncertainNames()));
    const sFull = fullName(sName);
    const sIsBlocked = sBlocked.some((aName) => compareString(aName, sFull));
    const sUncertainName = uncertain || sBlocked.length > 0 ? sBlocked[sBlocked.length - 1] : undefined;
    /** Empty, or the name there is already. */
    const [sError, setError] = useState<{ taken?: string }>();
    const [sFailure, setFailure] = useState<WorkspaceFailure>();
    const [sSetup, setSetup] = useState<WorkspaceFailure['setup']>();
    const [sIsBusy, setIsBusy] = useState(false);

    const handleSave = async () => {
        if (sIsBusy || sIsBlocked) return;
        if (!sName.trim()) return setError({});
        const sDraftId = getStudioDraftId();
        const sContent = encodeStudio(getStudio().setup);
        setIsBusy(true);
        setFailure(undefined);
        if (sSetup) setSetup({ ...sSetup, steps: [] });
        // the list may not be read yet, or be old
        const sList = await reload();
        if (getStudioDraftId() !== sDraftId) {
            setIsBusy(false);
            return onClose();
        }
        if (!sList?.ok || sList.data.docs.some((aDoc) => choice.holds(aDoc) && aDoc.name === sFull)) {
            setIsBusy(false);
            setSetup(undefined);
            if (sList?.ok) setError({ taken: sFull });
            else if (sList) setFailure(sList);
            return;
        }
        const report = sSetup && ((aSteps: SetupStep[]) => setSetup({ ...sSetup, steps: aSteps }));
        const sPlace = await choice.settle(sList.data, report).catch(() => undefined);
        if (!sPlace?.ok) {
            setIsBusy(false);
            setSetup(sPlace?.setup);
            return sPlace && !sPlace.setup ? setFailure(sPlace) : undefined;
        }
        const sResult = await createWorkspaceDoc(sFull, 'analysis', sContent, sPlace.data, report).catch(() => undefined);
        setIsBusy(false);
        if (!sResult) return;
        const sDraftChanged = getStudioDraftId() !== sDraftId;
        if (!sResult.ok) {
            if (sResult.cause === 'unread') {
                void reload();
                showTranslatedToast(
                    Toast.error,
                    (translate) => translate('workspace.library.save-unread.error', { name: sFull, reason: workspaceFailureText(sResult, translate) }),
                    { id: 'library-save' },
                );
                return onClose();
            }
            if (sDraftChanged) return onClose();
            setSetup(sResult.setup);
            if (sResult.cause === 'failed' && sResult.code === 'no-response' && !sResult.beforeWrite) {
                markStudioUncertainName(sFull, sDraftId);
                setBlocked((aNames) => (aNames.some((aOne) => compareString(aOne, sFull)) ? aNames : [...aNames, sFull]));
                void reload();
                return;
            }
            return sResult.setup ? undefined : setFailure(sResult);
        }
        const { id, version } = sResult.data;
        const sWritten = version > 1 ? 1 : version;
        const sWrittenName = version > 1 ? sFull : sResult.data.name;
        put(sResult.data);
        if (!sDraftChanged) settleStudio({ id, name: sWrittenName, version: sWritten }, sContent, sDraftId);
        showTranslatedToast(Toast.success, (translate) => translate('workspace.studio.saved-new.success', { name: sFull }), {
            id: 'library-save',
            duration: 8000,
            action: { label: <LiveText render={(translate) => translate('workspace.studio.show.label')} />, onClick: () => showDocument(id) },
        });
        onClose();
        if (!sDraftChanged) onSaved?.();
    };

    if (sSetup) return <FirstSaveModal setup={sSetup} running={sIsBusy} onClose={onClose} onRetry={() => void handleSave()} className={ground} />;
    return (
        <Modal.Root isOpen onClose={onClose} className={`${styles.dialog} ${ground}`} data-testid="studio-save-modal">
            <Modal.Header>
                <Modal.Title>{t('workspace.studio.save-new.title')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <Input
                    fullWidth
                    autoFocus
                    label={t('common.name.label')}
                    autoComplete="off"
                    maxLength={240}
                    value={sName}
                    error={
                        sIsBlocked
                            ? t('workspace.studio.name-uncertain.error')
                            : sError && (sError.taken ? t('workspace.studio.name-taken.error', { name: sError.taken }) : t('workspace.library.name.error'))
                    }
                    onChange={(aEvent) => {
                        setName(aEvent.target.value);
                        setError(undefined);
                    }}
                    onKeyDown={(aEvent) => aEvent.key === 'Enter' && !aEvent.nativeEvent.isComposing && void handleSave()}
                    data-testid="studio-save-name"
                />
                <WorkspaceField choice={choice} onEnter={() => void handleSave()} />
                <p>{t('workspace.studio.save-new.hint')}</p>
                {sUncertainName ? <Alert variant="warning" message={t('workspace.studio.save-uncertain.error', { name: sUncertainName })} /> : null}
                {sFailure ? <Alert title={t('workspace.studio.save-new.error')} message={workspaceFailureText(sFailure, t)} /> : null}
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel className={dialog.plain}>{t('common.cancel.label')}</Modal.Cancel>
                <Modal.Confirm loading={sIsBusy} disabled={sIsBlocked} onClick={() => void handleSave()} data-testid="studio-save-confirm">
                    {t('save-dialog.save.label')}
                </Modal.Confirm>
            </Modal.Footer>
        </Modal.Root>
    );
};

/** Asked before the analysis is saved over a version it has not seen. */
export const StudioNewerModal = ({ doc, onSave, onClose }: { doc: StudioDoc; onSave: () => Promise<unknown>; onClose: () => void }) => {
    const { t } = useTranslation();
    const { docs } = useLibrary();
    const latest = useOpenLatest();
    const [sIsBusy, setIsBusy] = useState(false);
    const sLatest = docs.find(({ id }) => id === doc.id);
    return (
        <Modal.Root isOpen onClose={onClose} className={`${styles.dialog} ${dialog.ground}`} data-testid="document-newer-modal">
            <Modal.Header>
                <Modal.Title>{t('workspace.library.conflict.title')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <p>
                    {sLatest
                        ? t('workspace.library.newer.body', { latest: sLatest.version, version: doc.version, next: sLatest.version + 1 })
                        : t('workspace.library.newer-unread.body', { version: doc.version })}
                </p>
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel className={dialog.plain}>{t('common.cancel.label')}</Modal.Cancel>
                {sLatest ? (
                    <>
                        <Button
                            variant="secondary"
                            loading={latest.isOpening}
                            onClick={async () => {
                                await latest.open(sLatest);
                                onClose();
                            }}
                            data-testid="document-newer-open"
                        >
                            {t('workspace.library.tab.open-version.label', { version: sLatest.version })}
                        </Button>
                        <Modal.Confirm
                            loading={sIsBusy}
                            onClick={async () => {
                                setIsBusy(true);
                                relinkStudio(sLatest);
                                onClose();
                                await onSave();
                            }}
                            data-testid="document-newer-save"
                        >
                            {t('workspace.library.save-version.label', { version: sLatest.version + 1 })}
                        </Modal.Confirm>
                    </>
                ) : null}
            </Modal.Footer>
        </Modal.Root>
    );
};

/** Shown when the document has moved on without this screen, or is gone (library/DocumentTab's band). */
export const StudioBand = ({ doc, isChanged, onSaveNew }: { doc: StudioDoc; isChanged: boolean; onSaveNew: () => void }) => {
    const { t } = useTranslation();
    const { docs, isGone } = useLibrary();
    const latest = useOpenLatest();
    const sLatest = docs.find(({ id }) => id === doc.id);
    if (sLatest ? sLatest.version <= doc.version : !isGone(doc.id)) return null;
    return (
        <div className={`${styles.band} ${sLatest && !isChanged ? styles.notice : ''}`} role="status" data-testid="document-band">
            {sLatest ? (
                <>
                    <p>
                        <b>{t('workspace.library.tab.newer.title', { version: sLatest.version })}</b>{' '}
                        {t(isChanged ? 'workspace.library.tab.newer-edited.body' : 'workspace.library.tab.newer-clean.body', { version: doc.version })}
                    </p>
                    <Button size="sm" variant="secondary" loading={latest.isOpening} onClick={() => void latest.open(sLatest)} data-testid="document-band-open">
                        {t('workspace.library.tab.open-version.label', { version: sLatest.version })}
                    </Button>
                    {isChanged ? (
                        <Button size="sm" variant="secondary" onClick={() => relinkStudio(sLatest)} data-testid="document-band-keep">
                            {t('workspace.library.tab.keep.label')}
                        </Button>
                    ) : null}
                </>
            ) : (
                <>
                    <p>
                        <b>{t('workspace.library.tab.deleted.title')}</b> {t('workspace.library.tab.deleted.body')}
                    </p>
                    <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                            unlinkStudio();
                            onSaveNew();
                        }}
                        data-testid="document-band-add"
                    >
                        {t('workspace.library.tab.save-new.label')}
                    </Button>
                </>
            )}
        </div>
    );
};

/** Asked before a document takes the place of changes that are not saved. */
export const StudioReplaceModal = ({ asked, onSave }: { asked: { doc: StudioDoc; content: string }; onSave: () => void }) => {
    const { t } = useTranslation();
    const { doc } = getStudio();
    const close = () => askStudio(undefined);
    return (
        <Modal.Root isOpen onClose={close} className={`${styles.dialog} ${dialog.ground}`} data-testid="studio-replace-modal">
            <Modal.Header>
                <Modal.Title>{t('workspace.studio.unsaved.title')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <p>
                    {doc
                        ? t('workspace.studio.unsaved-doc.body', { name: doc.name, next: asked.doc.name })
                        : t('workspace.studio.unsaved-new.body', { next: asked.doc.name })}
                </p>
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel className={dialog.plain}>{t('common.cancel.label')}</Modal.Cancel>
                <Button variant="secondary" onClick={() => load(asked.doc, asked.content)} data-testid="studio-replace-open">
                    {t('workspace.studio.open-unsaved.label')}
                </Button>
                <Modal.Confirm onClick={onSave} data-testid="studio-replace-save">
                    {t('workspace.studio.save-first.label')}
                </Modal.Confirm>
            </Modal.Footer>
        </Modal.Root>
    );
};
