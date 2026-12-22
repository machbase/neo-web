import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { VscWarning } from '@/assets/icons/Icon';
import { FileTreeType, FileType, Type } from '@/utils/fileTreeParser';
import { gDeleteFileList } from '@/recoil/fileTree';
import { useRecoilValue } from 'recoil';
import { Button, Modal, Checkbox, Page } from '@/design-system/components';

export interface DeleteModalProps {
    setIsOpen: any;
    pFileInfo?: FileType | FileTreeType;
    pCallback: (isBool: boolean) => void;
}

export const DeleteModal = (props: DeleteModalProps) => {
    const { t } = useTranslation();
    const { setIsOpen, pFileInfo, pCallback } = props;
    const [sIsRecursive, setIsRecursive] = useState<boolean>(false);
    const selected: (FileType | FileTreeType)[] = useRecoilValue(gDeleteFileList) ?? [];
    // Match FileExplorer's delete request even when the context item is a fresh copy.
    const targets = pFileInfo && !selected.some((item) => item.path === pFileInfo.path && item.name === pFileInfo.name)
        ? [...selected, pFileInfo]
        : selected;
    const count = targets.length;
    const folders = targets.filter((item) => item.type === Type.DIRECTORY || 'dirs' in item).length;
    const names = targets.map((item) => item.name).join(', ');

    const handleClose = () => {
        setIsOpen(false);
    };

    const handleDelete = (aBool: boolean) => {
        pCallback(aBool);
    };

    const question = () => {
        if (count === 1) return t('file-delete.question.body', { type: t(folders ? 'file-delete.folder.label' : 'file-delete.file.label') });
        if (folders === 0) return t('file-delete.question.files.body', { count });
        if (folders === count) return t('file-delete.question.folders.body', { count });
        return t('file-delete.question.mixed.body', { count });
    };

    return (
        <Modal.Root
            data-testid="file-delete-dialog"
            isOpen={true}
            onClose={handleClose}
        >
            <Modal.Header>
                <Modal.Title>
                    <VscWarning />
                    <span>{t('save-dialog.delete.label')}</span>
                </Modal.Title>
                <Modal.Close />
            </Modal.Header>

            <Modal.Body>
                <Page.DpRow style={{ display: 'flex', flexDirection: 'row', flexWrap: 'wrap' }}>
                    <span>{question()} (<span>{names}</span>)</span>
                </Page.DpRow>
                {folders > 0 ? (
                    <Page.DpRow>
                        <Checkbox size="sm" label={t('file-delete.recursive.label')} checked={sIsRecursive} onChange={(e) => setIsRecursive(e.target.checked)} />
                    </Page.DpRow>
                ) : null}
            </Modal.Body>

            <Modal.Footer>
                <Button.Group>
                    <Modal.Confirm
                        data-testid="file-delete-confirm"
                        onClick={() => handleDelete(sIsRecursive)}
                    >
                        {t('common.ok.label')}
                    </Modal.Confirm>
                    <Modal.Cancel>{t('common.cancel.label')}</Modal.Cancel>
                </Button.Group>
            </Modal.Footer>
        </Modal.Root>
    );
};
