import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WorkspaceFailure } from '@/api/repository/workspaceDocs';
import { Alert, Button, Modal, Toast } from '@/design-system/components';
import { useReadTabsTransaction, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { showTranslatedToast } from '@/i18n/LiveText';
import type { ClosingTabs } from '@/recoil/library';
import icons from '@/utils/icons';
import { DocumentDialog } from './DocumentDialog';
import { unsavedDocuments, useCloseTabs } from './useCloseTabs';
import { useDocTab, type SentTab } from './useDocTab';
import { workspaceFailureText } from './workspaceFailure';
import dialog from '../shared/Dialog.module.scss';
import styles from './CloseDocumentsModal.module.scss';

interface UnsavedDocument {
    tabId: string;
    name: string;
    type: string;
    /** Why it could not be saved, the last time. */
    failure?: WorkspaceFailure;
}

const NAME = '\uFFFC';

/** Asked before documents that are not saved are closed (#1610). No tab is closed until every one of them is saved, or let go. */
export const CloseDocumentsModal = ({ closing, onClose, ground }: { closing: ClosingTabs; onClose: () => void; ground: string }) => {
    const { t } = useTranslation();
    const read = useReadTabsTransaction();
    const { selectTab } = useTabRuntimeCommands();
    const { send, tellSaved, askAbout } = useDocTab();
    const { close } = useCloseTabs();
    const [sDocs, setDocs] = useState<UnsavedDocument[]>(() =>
        unsavedDocuments(read.getBoards(), closing).map(({ id, name, type }) => ({ tabId: id, name, type })),
    );
    const [sIsSaving, setIsSaving] = useState(false);
    /** How many were sent the last time, when not all of them went through. */
    const [sTried, setTried] = useState(0);
    const sSaved = useRef(0);

    const closeAll = () => {
        close(closing);
        onClose();
    };

    const saveAll = async () => {
        if (sIsSaving) return;
        setIsSaving(true);
        const sSent: { doc: UnsavedDocument; sent: SentTab }[] = [];
        for (const doc of sDocs) {
            const sent = await send(doc.tabId);
            if (sent.end === 'ended') return onClose();
            if (sent.end === 'saved') sSaved.current++;
            sSent.push({ doc, sent });
        }
        const sLeft = sSent.flatMap(({ doc, sent }) =>
            sent.end === 'failed' || sent.end === 'outdated' ? [{ ...doc, failure: sent.failure, isOutdated: sent.end === 'outdated' }] : [],
        );
        if (!sLeft.length) {
            closeAll();
            const sUnread = sSent.find(({ sent }) => sent.end === 'unread');
            if (sUnread) tellSaved(sUnread.sent);
            else if (sSaved.current > 1)
                showTranslatedToast(Toast.success, (aT) => aT('workspace.library.close.saved.success', { count: sSaved.current }), { id: 'library-save' });
            else sSent.forEach(({ sent }) => tellSaved(sent));
            return;
        }
        // the only ones left are to be decided on, one by one
        if (sLeft.every(({ isOutdated }) => isOutdated)) {
            selectTab(sLeft[0].tabId);
            return void (await askAbout(sLeft[0].tabId, sLeft[0].failure, closing));
        }
        setDocs(sLeft);
        setTried(sDocs.length);
        setIsSaving(false);
    };

    const sIsMany = sDocs.length > 1;
    const [sBefore, sAfter] = t('workspace.library.close.one.body', { name: NAME }).split(NAME);
    const failure = () => {
        if (sIsMany) return { title: t('workspace.library.close.failed-many.error', { count: sDocs.length }), message: t('workspace.library.close.none-closed.message') };
        const reason = workspaceFailureText(sDocs[0].failure!, t);
        return sTried > 1
            ? { title: t('workspace.library.close.failed-some.error', { count: sTried }), message: `${reason} ${t('workspace.library.close.none-closed.message')}` }
            : { title: t('workspace.library.close.failed.error'), message: `${reason} ${t('workspace.library.close.not-closed.message')}` };
    };

    return (
        <DocumentDialog
            title={t('workspace.studio.unsaved.title')}
            isBusy={sIsSaving}
            onClose={onClose}
            className={ground}
            data-testid="document-close-modal"
            footer={
                <>
                    <Button variant="secondary" className={dialog.plain} disabled={sIsSaving} onClick={onClose} data-testid="document-close-cancel">
                        {t('common.cancel.label')}
                    </Button>
                    <Button variant="secondary" className={dialog.plain} disabled={sIsSaving} onClick={closeAll} data-testid="document-close-discard">
                        {t(sIsMany ? 'workspace.library.close.discard-all.label' : 'workspace.library.close.discard.label')}
                    </Button>
                    {/* it loses the focus while it saves: once that failed, it is there anew */}
                    <Modal.Confirm key={String(!sIsSaving && sTried > 0)} autoFocus loading={sIsSaving} onClick={() => void saveAll()} data-testid="document-close-save">
                        {t(sTried ? 'new-board.try-again.label' : sIsMany ? 'workspace.library.close.save-all.label' : 'save-dialog.save.label')}
                    </Modal.Confirm>
                </>
            }
        >
            {sIsMany ? (
                <>
                    <p>{t('workspace.library.close.many.body', { count: sDocs.length })}</p>
                    <ul className={styles.list}>
                        {sDocs.map(({ tabId, name, type, failure: aFailure }) => (
                            <li key={tabId}>
                                <span className={styles.icon} aria-hidden="true">
                                    {icons(type)}
                                </span>
                                <div>
                                    {name}
                                    {aFailure ? <small>{workspaceFailureText(aFailure, t)}</small> : null}
                                </div>
                            </li>
                        ))}
                    </ul>
                </>
            ) : (
                <p>
                    {sBefore}
                    <b>{sDocs[0]?.name}</b>
                    {sAfter}
                </p>
            )}
            {sTried && !sIsSaving ? (
                <div role="alert">
                    <Alert {...failure()} />
                </div>
            ) : null}
        </DocumentDialog>
    );
};
