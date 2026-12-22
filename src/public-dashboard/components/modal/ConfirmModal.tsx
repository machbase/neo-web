import { useTranslation } from 'react-i18next';
import './ConfirmModal.scss';
import { Close } from '../../assets/icons/Icon';
import { TextButton } from '../buttons/TextButton';
import Modal from './Modal';
import React from 'react';
import { VscQuestion } from 'react-icons/vsc';

export interface DeleteModalProps {
    setIsOpen: any;
    pContents: React.ReactNode;
    pCallback: () => void;
    pIsDarkMode?: boolean;
}

export const ConfirmModal = (props: DeleteModalProps) => {
    const { t } = useTranslation();
    const { setIsOpen, pIsDarkMode, pContents, pCallback } = props;

    const handleClose = () => {
        setIsOpen(false);
    };

    const handleCallback = () => {
        pCallback();
    };

    return (
        <div className="confirm-modal">
            <Modal pIsDarkMode={pIsDarkMode} onOutSideClose={handleClose}>
                <Modal.Header>
                    <div className="confirm-modal-title">
                        <div className="confirm-modal-title-content">
                            <div className="confirm-modal-title-icon">
                                <VscQuestion />
                            </div>
                            <span>{t('common.confirm.title')}</span>
                        </div>
                        <Close className="close" onClick={handleClose} />
                    </div>
                </Modal.Header>
                <Modal.Body>
                    <div className="confirm-modal-body">{pContents}</div>
                </Modal.Body>
                <Modal.Footer>
                    <div className="button-group">
                        <TextButton pText={t('common.ok.label')} pBackgroundColor="var(--neo-accent-main, #4199ff)" pFontColor="var(--neo-text-on-accent, #f8f8f8)" onClick={() => handleCallback()} />
                        <div style={{ width: '10px' }}></div>
                        <TextButton pText={t('common.cancel.label')} pBackgroundColor="var(--neo-neutral-main, #6f7173)" onClick={handleClose} />
                    </div>
                </Modal.Footer>
            </Modal>
        </div>
    );
};