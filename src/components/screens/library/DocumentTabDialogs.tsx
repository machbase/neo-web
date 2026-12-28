import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRecoilState } from 'recoil';
import { Button, Modal } from '@/design-system/components';
import { isScreenKind } from '@/features/tabs/core/screens';
import { useActiveTabKind, useReadTabsTransaction, useTabById } from '@/features/tabs/runtime';
import { gLibraryTabDialog } from '@/recoil/library';
import { StudioNameModal } from '../studio/useStudioDoc';
import { isBoardSaved } from '@/utils/boardSaveStatus';
import { AddTabModal } from './AddTabModal';
import { CloseDocumentsModal } from './CloseDocumentsModal';
import { docLinkOf } from './docTab';
import { DocumentDialog } from './DocumentDialog';
import { useOpenNewer } from './DocumentTab';
import { useCloseTabs } from './useCloseTabs';
import { useDocTab } from './useDocTab';
import { useLibrary } from './useLibrary';
import dialog from '../shared/Dialog.module.scss';

/** Asked before a tab is saved over a version it has not seen. */
const NewerVersionModal = ({ tabId, onClose, ground }: { tabId: string; onClose: () => void; ground: string }) => {
    const { t } = useTranslation();
    const sTab = useTabById(tabId);
    const sLink = docLinkOf(sTab);
    const { docs } = useLibrary();
    const { save } = useDocTab();
    const newer = useOpenNewer(tabId, false);
    const [sIsSaving, setIsSaving] = useState(false);
    const sLatest = sLink && docs.find((aDoc) => aDoc.id === sLink.id);
    if (!sTab || !sLink) return null;

    return (
        <DocumentDialog
            title={t('workspace.library.conflict.title')}
            onClose={onClose}
            className={ground}
            data-testid="document-newer-modal"
            footer={
                <>
                    <Modal.Cancel className={dialog.plain}>{t('common.cancel.label')}</Modal.Cancel>
                    {sLatest ? (
                        <>
                            <Button
                                variant="secondary"
                                className={dialog.plain}
                                loading={newer.isOpening}
                                onClick={async () => {
                                    await newer.open(sLatest);
                                    onClose();
                                }}
                                data-testid="document-newer-open"
                            >
                                {t('workspace.library.tab.open-version.label', { version: sLatest.version })}
                            </Button>
                            <Modal.Confirm
                                loading={sIsSaving}
                                onClick={async () => {
                                    setIsSaving(true);
                                    const sEnd = await save(tabId, sLatest);
                                    setIsSaving(false);
                                    // a version came in between once more: this dialog names it now
                                    if (sEnd === 'saved' || sEnd === 'none') onClose();
                                }}
                                data-testid="document-newer-save"
                            >
                                {t('workspace.library.save-version.label', { version: sLatest.version + 1 })}
                            </Modal.Confirm>
                        </>
                    ) : null}
                </>
            }
        >
            <p>
                {sLatest
                    ? t('workspace.library.newer.body', { latest: sLatest.version, version: sLink.version, next: sLatest.version + 1 })
                    : t('workspace.library.newer-unread.body', { version: sLink.version })}
            </p>
        </DocumentDialog>
    );
};

/** The dialogs a tab's Save, band and menu ask for, over whichever page is open. */
export const DocumentTabDialogs = () => {
    const [sDialog, setDialog] = useRecoilState(gLibraryTabDialog);
    // one of the new screens' dialogs over them, one of the editors' over an editor
    const sGround = isScreenKind(useActiveTabKind()) ? dialog.ground : '';
    const read = useReadTabsTransaction();
    const { request } = useCloseTabs();
    if (!sDialog) return null;
    const { kind, tabId, name, closing } = sDialog;
    /** This one only: saving may have asked the next question by now. */
    const close = () => setDialog((aNow) => (aNow === sDialog ? undefined : aNow));
    if (kind === 'close') return closing ? <CloseDocumentsModal closing={closing} onClose={close} ground={sGround} /> : null;
    /** On the way to closing tabs: once this one is saved the closing starts over. Left as it was, all of them stay. */
    const closeAndGoOn = () => {
        close();
        const sTab = closing && read.getBoards().find((aBoard) => aBoard.id === tabId);
        if (sTab && isBoardSaved({ ...sTab, hasUnsavedTazChanges: false })) request(closing);
    };
    if (kind === 'studio') return <StudioNameModal key={tabId} name={name} onClose={close} ground={sGround} />;
    return kind === 'newer' ? (
        <NewerVersionModal key={tabId} tabId={tabId} onClose={closeAndGoOn} ground={sGround} />
    ) : (
        <AddTabModal key={tabId} tabId={tabId} name={name} onClose={closeAndGoOn} ground={sGround} />
    );
};
