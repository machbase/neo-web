import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { useState, useEffect } from 'react';
import { Modal } from '@/design-system/components/Modal';
import { TableHeader } from '@/assets/icons/Icon';
import { getStatzConfig, setStatzConfig } from '@/api/repository/statz';
import { Toast } from '@/design-system/components';
import { Input } from '@/design-system/components';

interface StatzTableModalProps {
    isOpen: boolean;
    onClose: () => void;
}

export const StatzTableModal = ({ isOpen, onClose }: StatzTableModalProps) => {
    const { t } = useTranslation();
    const [sTableName, setTableName] = useState<string>('');
    const [sIsLoading, setIsLoading] = useState<boolean>(false);

    const handleApply = async () => {
        if (sIsLoading) return;
        setIsLoading(true);
        try {
            const result: any = await setStatzConfig(sTableName);
            if (result && result.success) {
                onClose();
            } else {
                showTranslatedToast(Toast.error, t => t('statz.set-failed.label'));
            }
        } catch (error) {
            showTranslatedToast(Toast.error, t => t('statz.set-error.label'));
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        if (!isOpen) return;
        const loadCurrentConfig = async () => {
            try {
                const result: any = await getStatzConfig();
                if (result?.success && result.data?.out) setTableName(result.data.out);
            } catch {
                showTranslatedToast(Toast.error, t => t('statz.load-error.label'));
            }
        };
        void loadCurrentConfig();
    }, [isOpen]);

    const handleTableNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setTableName(e.target.value);
    };

    const handleEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.which === 13 || e.keyCode === 13) {
            e.preventDefault();
            if (!sIsLoading) {
                handleApply();
            }
        }
    };

    const handleClose = () => {
        if (!sIsLoading) {
            onClose();
        }
    };

    return (
        <Modal.Root isOpen={isOpen} onClose={handleClose} closeOnEscape={!sIsLoading} closeOnOutsideClick={!sIsLoading}>
            <Modal.Header>
                <Modal.Title>
                    <TableHeader />
                    {t('settings.statz-table.label')}
                </Modal.Title>
                {!sIsLoading && <Modal.Close />}
            </Modal.Header>
            <Modal.Body>
                <Input
                    autoFocus
                    label={t('statz.table.label')}
                    labelPosition="left"
                    placeholder={t('statz.placeholder.label')}
                    value={sTableName}
                    onChange={handleTableNameChange}
                    onKeyDown={handleEnter}
                />
            </Modal.Body>
            <Modal.Footer>
                <Modal.Confirm onClick={handleApply} disabled={sIsLoading} loading={sIsLoading}>
                    {t('common.apply.label')}
                </Modal.Confirm>
                <Modal.Cancel onClick={handleClose}>{t('common.cancel.label')}</Modal.Cancel>
            </Modal.Footer>
        </Modal.Root>
    );
};
