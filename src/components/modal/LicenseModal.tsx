import { useTranslation } from 'react-i18next';
import { getLicense, postLicense } from '@/api/repository/api';
import { Modal, Button } from '@/design-system/components';
import { useEffect, useState } from 'react';
import { Key } from '@/assets/icons/Icon';
import './LicenseModal.scss';

export interface LicenseModalProps {
    isOpen: boolean;
    onClose: () => void;
}

export const LicenseModal = (props: LicenseModalProps) => {
    const { t } = useTranslation();
    const { isOpen, onClose } = props;
    const [sLicense, setLicense] = useState<any>();

    useEffect(() => {
        if (isOpen) {
            getLicenseData();
        }
    }, [isOpen]);

    const getLicenseData = async () => {
        const sResult: any = await getLicense();
        if (sResult.success) {
            setLicense(sResult.data);
        }
    };

    const onUploadLicense = async (aEvent: React.ChangeEvent<HTMLInputElement>) => {
        const sFormData: FormData = new FormData();
        const sInputEl = aEvent.target as HTMLInputElement;

        if (sInputEl.files !== null) {
            sFormData.append('license.dat', sInputEl.files[0]);

            const sResult: any = await postLicense(sFormData);

            if (sResult.success) {
                setLicense(sResult.data);
            } else {
                if (sResult.data.reason.indexOf('token') !== -1) onClose();
            }
        } else {
        }
    };

    return (
        <Modal.Root isOpen={isOpen} onClose={onClose}>
            <Modal.Header>
                <Modal.Title>
                    <Key />
                    <span>{t('settings.license.label')}</span>
                </Modal.Title>
                <Modal.Close />
            </Modal.Header>

            <Modal.Body className="license-modal-body">
                <Modal.Content>
                    <div className="license-modal-content">
                        <div>{t('license.type.label')}</div>
                        <div>{sLicense?.type}</div>
                    </div>
                </Modal.Content>
                <Modal.Content>
                    <div className="license-modal-content">
                        <div>{t('license.customer.label')}</div>
                        <div>{sLicense?.customer}</div>
                    </div>
                </Modal.Content>
                <Modal.Content>
                    <div className="license-modal-content">
                        <div>{t('license.country.label')}</div>
                        <div>{sLicense?.countryCode}</div>
                    </div>
                </Modal.Content>
                <Modal.Content>
                    <div className="license-modal-content">
                        <div>{t('license.project.label')}</div>
                        <div>{sLicense?.project}</div>
                    </div>
                </Modal.Content>
                <Modal.Content>
                    <div className="license-modal-content">
                        <div>{t('license.date.label')}</div>
                        <div>{sLicense?.installDate}</div>
                    </div>
                </Modal.Content>
                <Modal.Content>
                    <div className="license-modal-content">
                        <div>{t('license.status.label')}</div>
                        <div>{sLicense?.licenseStatus}</div>
                    </div>
                </Modal.Content>
            </Modal.Body>

            <Modal.Footer className="license-modal-footer">
                <Button variant="secondary">
                    <div className="license-modal-register">
                        <label htmlFor="license-register">{t('license.register.label')}</label>
                        <input id="license-register" type="file" onChange={onUploadLicense} />
                    </div>
                </Button>
                <Modal.Cancel onClick={onClose}>{t('common.cancel.label')}</Modal.Cancel>
            </Modal.Footer>
        </Modal.Root>
    );
};
