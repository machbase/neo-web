import type en from '@/i18n/locales/en.json';
import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Modal, PasswordInput, Alert } from '@/design-system/components';
import { RiLockPasswordLine } from 'react-icons/ri';
import { chPasswd, getLogin } from '@/api/repository/login';
import { checkPwdPolicy, parsePwd, type PasswordIssue } from './utils';

const POLICY_KEYS: Record<PasswordIssue, keyof (typeof en)['password-policy']> = {
    confirm: 'confirm',
    minimum: 'minimum',
    maximum: 'maximum',
    semicolon: 'semicolon',
};

interface PasswordProps {
    isOpen: boolean;
    onClose: () => void;
}

export const PasswordModal = ({ isOpen, onClose }: PasswordProps) => {
    const { t } = useTranslation();
    const [sNewPassword, setNewPassword] = useState<string>('');
    const [sConfirmPassword, setConfirmPassword] = useState<string>('');
    const [sPwdDiff, setPwdDiff] = useState<PasswordIssue>();
    const [sRes, setRes] = useState<any>(undefined);
    const [sIsLoading, setIsLoading] = useState<boolean>(false);

    const handleChange = async () => {
        const sPolicyRes = checkPwdPolicy(sNewPassword, sConfirmPassword);
        if (sPolicyRes) return setPwdDiff(sPolicyRes);
        else setPwdDiff(undefined);

        setIsLoading(true);
        const sParsedNewPwd = parsePwd(sNewPassword);
        const sPwdRes = await chPasswd(sParsedNewPwd);
        const sParsedRes = sPwdRes?.data ? sPwdRes.data : sPwdRes;
        setRes(sParsedRes);
        setIsLoading(false);

        if (sParsedRes.success) {
            setTimeout(() => {
                onClose();
            }, 1000);
        }
    };

    const init = async () => {
        await getLogin();
    };

    useEffect(() => {
        init();
    }, []);

    const handleClose = () => {
        if (!sIsLoading) {
            onClose();
        }
    };

    const handleEnter = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && !sIsLoading) {
            handleChange();
        }
    };

    return (
        <Modal.Root isOpen={isOpen} onClose={handleClose} closeOnEscape={!sIsLoading} closeOnOutsideClick={!sIsLoading}>
            <Modal.Header>
                <Modal.Title>
                    <RiLockPasswordLine />
                    <span>{t('settings.password.label')}</span>
                </Modal.Title>
                {!sIsLoading && <Modal.Close />}
            </Modal.Header>
            <Modal.Body>
                {/* User Info */}
                {/* <span>User: {sCurrentUserName}</span> */}
                {/* New Password */}
                <PasswordInput label={t('password.new.label')} labelPosition="left" value={sNewPassword} onChange={(e) => setNewPassword(e.target.value)} onKeyDown={handleEnter} autoFocus />
                {/* Confirm Password */}
                <PasswordInput
                    label={t('password.confirm.label')}
                    labelPosition="left"
                    value={sConfirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    onKeyDown={handleEnter}
                />
                {/* Error Messages */}
                {sPwdDiff && <Alert variant="error" message={t(`password-policy.${POLICY_KEYS[sPwdDiff]}.error`)} />}
                {sRes && <Alert variant={sRes.success ? 'success' : 'error'} message={sRes.reason} />}
            </Modal.Body>
            <Modal.Footer>
                <Modal.Confirm onClick={handleChange} disabled={sIsLoading} loading={sIsLoading}>
                    {t('common.apply.label')}
                </Modal.Confirm>
                <Modal.Cancel onClick={onClose}>{t('common.cancel.label')}</Modal.Cancel>
            </Modal.Footer>
        </Modal.Root>
    );
};
