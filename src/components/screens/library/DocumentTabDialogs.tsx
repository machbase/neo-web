import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRecoilState } from 'recoil';
import { Button, Modal } from '@/design-system/components';
import { useTabById } from '@/features/tabs/runtime';
import { gLibraryTabDialog } from '@/recoil/library';
import { AddDocumentModal } from './AddDocumentModal';
import { docLinkOf } from './docTab';
import { useOpenNewer } from './DocumentTab';
import { useDocTab } from './useDocTab';
import { useLibrary } from './useLibrary';
import styles from './DocumentTab.module.scss';
import library from './Library.module.scss';

/** Asked before a tab is saved over a version it has not seen. */
const NewerVersionModal = ({ tabId, onClose }: { tabId: string; onClose: () => void }) => {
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
        <Modal.Root isOpen onClose={onClose} className={styles.dialog} data-testid="document-newer-modal">
            <Modal.Header>
                <Modal.Title>{t('workspace.library.conflict.title')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <p>
                    {sLatest
                        ? t('workspace.library.newer.body', { latest: sLatest.version, version: sLink.version, next: sLatest.version + 1 })
                        : t('workspace.library.newer-unread.body', { version: sLink.version })}
                </p>
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel className={library.plain}>{t('common.cancel.label')}</Modal.Cancel>
                {sLatest ? (
                    <>
                        <Button
                            variant="secondary"
                            className={library.plain}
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
            </Modal.Footer>
        </Modal.Root>
    );
};

/** The dialogs an editor's Save and its band ask for, over whichever page is open. */
export const DocumentTabDialogs = () => {
    const [sDialog, setDialog] = useRecoilState(gLibraryTabDialog);
    if (!sDialog) return null;
    const close = () => setDialog(undefined);
    return sDialog.kind === 'newer' ? (
        <NewerVersionModal key={sDialog.tabId} tabId={sDialog.tabId} onClose={close} />
    ) : (
        <AddDocumentModal key={sDialog.tabId} tabId={sDialog.tabId} name={sDialog.name} onClose={close} />
    );
};
