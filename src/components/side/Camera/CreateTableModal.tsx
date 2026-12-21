import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { useState, useEffect } from 'react';
import { Alert, Button, Input, Modal, Page, TextHighlight, Toast } from '@/design-system/components';
import { createTable } from '@/api/repository/mediaSvr';

export type CreateTableModalProps = {
    isOpen: boolean;
    onClose: (keepTab: boolean) => void;
    onCreated: (tableName: string) => void;
    baseUrl?: string;
};

export const CreateTableModal = ({ isOpen, onClose, onCreated, baseUrl }: CreateTableModalProps) => {
    const { t } = useTranslation();
    const [tableName, setTableName] = useState('');
    const [error, setError] = useState<{ kind: 'local'; key: 'required' | 'failed' } | { kind: 'server'; message: string }>();
    const [isLoading, setIsLoading] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setTableName('');
            setError(undefined);
        }
    }, [isOpen]);

    const handleConfirm = async () => {
        setError(undefined);

        if (!tableName.trim()) {
            setError({ kind: 'local', key: 'required' });
            return;
        }

        setIsLoading(true);
        try {
            const res = await createTable({ table_name: tableName.trim() }, baseUrl);
            if (res.success && res.data?.created) {
                showTranslatedToast(Toast.success, t => t('camera-controls.created.success', { name: tableName.trim() }));
                onCreated(tableName.trim());
                onClose(true);
            } else {
                showTranslatedToast(Toast.error, t => res.reason || t('camera-controls.failed.error'));
                setError(res.reason ? { kind: 'server', message: res.reason } : { kind: 'local', key: 'failed' });
            }
        } catch (err) {
            showTranslatedToast(Toast.error, t => t('camera-controls.failed.error'));
            setError({ kind: 'local', key: 'failed' });
        } finally {
            setIsLoading(false);
        }
    };

    const handleClose = () => {
        if (!isLoading) {
            setTableName('');
            setError(undefined);
            onClose(false);
        }
    };

    return (
        <Modal.Root isOpen={isOpen} onClose={handleClose}>
            <Modal.Header>
                <Modal.Title>{t('camera-controls.create-table.label')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <Modal.Content style={{ gap: '8px' }}>
                    <TextHighlight variant="neutral" style={{ fontSize: '12px', marginBottom: '12px', paddingBottom: '8px' }}>
                        {t('camera-controls.table.description')}
                    </TextHighlight>
                    <Page.Space />
                    <Input label={t('camera-controls.table-name.label')} placeholder={t('camera-controls.enter-table.label')} fullWidth value={tableName} onChange={(e) => setTableName(e.target.value)} />
                </Modal.Content>
                <Alert variant="error" message={error ? (error.kind === 'local' ? t(`camera-controls.${error.key}.error`) : error.message) : ''} onClose={() => setError(undefined)} />
            </Modal.Body>
            <Modal.Footer>
                <Button.Group>
                    <Modal.Confirm onClick={handleConfirm} loading={isLoading} disabled={!tableName.trim() || isLoading}>
                        {t('camera-controls.create.label')}
                    </Modal.Confirm>
                    <Modal.Cancel onClick={handleClose} />
                </Button.Group>
            </Modal.Footer>
        </Modal.Root>
    );
};
