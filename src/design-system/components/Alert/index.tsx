import { useTranslation } from 'react-i18next';
import React from 'react';
import styles from './index.module.scss';

export type AlertVariant = 'error' | 'warning' | 'info' | 'success';

export interface AlertProps {
    variant?: AlertVariant;
    title?: string;
    message: string;
    /** Small under the message: the server's own words. */
    detail?: string;
    icon?: React.ReactNode;
    onClose?: () => void;
    className?: string;
}

const defaultIcons: Record<AlertVariant, string> = {
    error: '⚠',
    warning: '⚠',
    info: 'ℹ',
    success: '✓',
};

export const Alert = ({ variant = 'error', title, message, detail, icon, onClose, className }: AlertProps) => {
    const { t } = useTranslation();
    if (!message || message.length === 0) return null;

    const alertClasses = [styles.alert, styles[`alert--${variant}`], className].filter(Boolean).join(' ');

    const displayIcon = icon !== undefined ? icon : defaultIcons[variant];

    return (
        <div className={alertClasses}>
            <div className={styles['alert__content']}>
                {displayIcon && <span className={styles['alert__icon']}>{displayIcon}</span>}
                <div className={styles['alert__text']}>
                    {title && <div className={styles['alert__title']}>{title}</div>}
                    <div className={styles['alert__message']}>{message}</div>
                    {detail ? <small className={styles['alert__detail']}>{detail}</small> : null}
                </div>
                {onClose && (
                    <button className={styles['alert__close']} onClick={onClose} aria-label={t('common-controls.close-alert.label')}>
                        ×
                    </button>
                )}
            </div>
        </div>
    );
};

Alert.displayName = 'Alert';
