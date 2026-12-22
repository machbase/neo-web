import { showTranslatedToast } from '@/i18n/LiveText';
import { setSessionExpiredHandler, type SessionExpiredReason } from '@/api/core';
import { Toast } from '@/design-system/components/Toast';

export const registerSessionExpiredNotice = () => {
    setSessionExpiredHandler((reason: SessionExpiredReason) => {
        showTranslatedToast(Toast.error, t => reason === 'unable-to-connect'
            ? t('connection-status.unable-to-connect.message')
            : t('connection-status.session-expired.message'));
    });
};
