import { useTranslation } from 'react-i18next';
import { useState, useEffect } from 'react';
import { Save } from '@/assets/icons/Icon';
import { validateName } from '@/utils/fileName';
import { SavedToCSV } from '@/utils/SaveLocal';
import { Modal } from '@/design-system/components/Modal';
import { Input } from '@/design-system/components/Input';

export interface SaveDashboardModalProps {
    setIsOpen: (isOpen: boolean) => void;
    pIsDarkMode?: boolean;
    pPanelInfo: any;
    pChartRef: any;
}

export const SavedToLocalModal = (props: SaveDashboardModalProps) => {
    const { t } = useTranslation();
    const { setIsOpen, pPanelInfo, pChartRef } = props;
    const [sSaveFileName, setSaveFileName] = useState<string>('');

    const handleClose = () => {
        setIsOpen(false);
    };

    const changeSaveFileName = (aEvent: React.ChangeEvent<HTMLInputElement>) => {
        setSaveFileName(aEvent.target.value);
    };

    const getVisibleArr = () => {
        return pChartRef?.current?.getVisibleSeries?.();
    };

    const saveFile = async () => {
        SavedToCSV(sSaveFileName, pPanelInfo, getVisibleArr(), handleClose);
    };

    useEffect(() => {
        setSaveFileName('');
    }, []);

    return (
        <Modal.Root isOpen={true} onClose={handleClose} data-testid="save-csv-dialog" style={{ height: 'auto' }}>
            <Modal.Header>
                <Modal.Title>
                    <Save size={16} />
                    <span>{t('save-dialog.save-csv.label')}</span>
                </Modal.Title>
                <Modal.Close data-testid="close" />
            </Modal.Header>
            <Modal.Body>
                <Input data-testid="file-name" label={t('dashboard-save-ui.file-name.label')} labelPosition="left" autoFocus onChange={changeSaveFileName} value={sSaveFileName} fullWidth placeholder={t('dashboard-save-ui.enter-name.label')} />
            </Modal.Body>
            <Modal.Footer>
                <Modal.Confirm data-testid="confirm" onClick={saveFile} disabled={!validateName(sSaveFileName, { kind: 'folder' }).ok}>
                    {t('common.ok.label')}
                </Modal.Confirm>
                <Modal.Cancel data-testid="cancel">{t('common.cancel.label')}</Modal.Cancel>
            </Modal.Footer>
        </Modal.Root>
    );
};
