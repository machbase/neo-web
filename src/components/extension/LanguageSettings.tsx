import { showTranslatedToast } from '@/i18n/LiveText';
import { useCallback, useId, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { FiAlertCircle, FiCheck, FiDownload, FiHardDrive, FiLoader, FiRefreshCw, FiTrash2 } from 'react-icons/fi';
import { manifest } from 'virtual:language-packs';
import { Button, Toast } from '@/design-system/components';
import {
    DEFAULT_LANGUAGE,
    getAvailableLanguages,
    getPackActivity,
    getPreferenceError,
    hasLanguagePreferenceMismatch,
    installLanguagePack,
    isLanguageInstalled,
    isLanguagePackStale,
    persistLanguagePreference,
    refreshInstalledLanguages,
    selectLanguage,
    subscribePackActivity,
    uninstallLanguagePack,
} from '@/i18n';
import type { Language } from '@/i18n/languages';
import styles from './LanguageSettings.module.scss';

interface LanguageListProps {
    showPackSize?: boolean;
}

function LanguageRow({ code, name, htmlLang = code, showPackSize }: Language & LanguageListProps) {
    const nameId = useId();
    const actionId = useId();
    const { t, i18n } = useTranslation();
    const activity = useSyncExternalStore(subscribePackActivity, () => getPackActivity(code));
    const saveError = useSyncExternalStore(subscribePackActivity, () => getPreferenceError(code));
    const busy = activity === 'installing';
    const row = useRef<HTMLLIElement>(null);
    const restoreFocus = useRef(false);
    const subscribe = useCallback((notify: () => void) => {
        const onChange = (changed: string) => {
            if (code !== changed) return;
            // Capture focus before React replaces the button, including changes made in another tab.
            restoreFocus.current = !!row.current?.contains(document.activeElement);
            notify();
        };
        i18n.store.on('added', onChange);
        i18n.store.on('removed', onChange);
        return () => {
            i18n.store.off('added', onChange);
            i18n.store.off('removed', onChange);
        };
    }, [code, i18n]);
    const installed = useSyncExternalStore(subscribe, () => isLanguageInstalled(code));

    useLayoutEffect(() => {
        if (restoreFocus.current) row.current?.querySelector('button')?.focus();
        restoreFocus.current = false;
    }, [installed]);

    const changeInstallation = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (busy || event.detail >= 2) return;
        event.currentTarget.focus();
        const operation = installed ? uninstallLanguagePack(code) : installLanguagePack(code);
        void operation.catch(() => { /* The shared activity reports failures, including after a reopen. */ });
    };

    const selected = i18n.language === code;
    const options = { language: t(`settings.language.${code}.label`, { defaultValue: name }) };
    const packError = activity === 'failed' ? 'install' : activity === 'uninstall-failed' ? 'uninstall' : activity;
    const packErrorId = activity && !busy ? `${actionId}-pack-error` : undefined;
    const retryInstall = !installed && !!packErrorId;
    const action = busy ? 'installing' : installed ? 'uninstall' : retryInstall ? 'retry-install' : 'install';
    const actionLabel = t(`settings.language.${action}.label`, options);
    const ActionIcon = busy ? FiLoader : installed ? FiTrash2 : retryInstall ? FiRefreshCw : FiDownload;

    const handleSelect = async (event: React.MouseEvent<HTMLButtonElement>) => {
        if (event.detail >= 2) return;
        if (selected && hasLanguagePreferenceMismatch(code)) persistLanguagePreference(code);
        try {
            if (!selected || (isLanguagePackStale(code) && i18n.language === code)) await selectLanguage(code);
        } catch {
            showTranslatedToast(Toast.error, t => t('settings.language.select.error', {
                language: t(`settings.language.${code}.label`, { defaultValue: name }),
            }));
        }
    };

    const builtIn = code === DEFAULT_LANGUAGE;
    const translated = options.language !== name ? options.language : undefined;
    const bytes = showPackSize && !installed ? manifest[code]?.bytes : undefined;
    const packSize = bytes
        ? new Intl.NumberFormat(i18n.language, { style: 'unit', unit: 'kilobyte', maximumFractionDigits: 0 }).format(bytes / 1000)
        : undefined;
    const details = [
        translated,
        builtIn ? t('settings.language.built-in.label') : installed ? t('settings.language.installed.label') : undefined,
        packSize && t('settings.language.size.label', { size: packSize }),
    ].filter(Boolean);

    const identity = (
        <span className={styles.identity}>
            <span className={styles.code} aria-hidden="true">{code}</span>
            <span className={styles.names}>
                <span id={nameId} lang={htmlLang}>{name}</span>
                {details.length > 0 && <span className={styles.details}>{details.join(' · ')}</span>}
            </span>
        </span>
    );

    return (
        <li className={styles.entry} ref={row}>
            <div className={styles.row} data-current={selected}>
                {installed ? (
                    <button
                        type="button"
                        className={styles.choice}
                        data-testid={`language-${code}`}
                        aria-labelledby={nameId}
                        aria-describedby={saveError ? `${actionId}-error` : undefined}
                        aria-pressed={selected}
                        autoFocus={selected}
                        onClick={handleSelect}
                    >
                        {identity}
                        {selected && <FiCheck className={styles.current} aria-hidden="true" />}
                    </button>
                ) : identity}
                {!builtIn && (
                    <Button
                        key={installed ? 'uninstall' : 'install'}
                        type="button"
                        size="icon"
                        variant="ghost"
                        className={installed ? styles.uninstall : styles.install}
                        onClick={changeInstallation}
                        aria-disabled={busy}
                        aria-busy={busy}
                        aria-label={actionLabel}
                        aria-describedby={packErrorId}
                        title={actionLabel}
                        data-testid={`language-${installed ? 'uninstall' : 'install'}-${code}`}
                        icon={<ActionIcon className={busy ? styles.spin : undefined} aria-hidden="true" />}
                    />
                )}
            </div>
            {saveError && (
                <div id={`${actionId}-error`} role="alert" className={styles.error}>
                    <FiAlertCircle aria-hidden="true" />
                    {t(`settings.language.${saveError}.error`)}
                </div>
            )}
            {packErrorId && (
                <div id={packErrorId} role="alert" className={styles.error}>
                    <FiAlertCircle aria-hidden="true" />
                    {t(`settings.language.${packError}.error`, options)}
                </div>
            )}
        </li>
    );
}

export function LanguageList(props: LanguageListProps) {
    useLayoutEffect(() => {
        refreshInstalledLanguages();
        window.addEventListener('focus', refreshInstalledLanguages);
        return () => window.removeEventListener('focus', refreshInstalledLanguages);
    }, []);

    return (
        <ul
            className={styles.list}
            onKeyDown={event => {
                if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
            }}
        >
            {getAvailableLanguages().map(language => <LanguageRow key={language.code} {...language} {...props} />)}
        </ul>
    );
}

export function LanguagePage() {
    const { t } = useTranslation();
    return (
        <section className={styles.page} data-testid="language-page" aria-label={t('settings.language.label')}>
            <div className={styles.content}>
                <h1>{t('settings.language.display.title')}</h1>
                <p className={styles.description}>{t('settings.language.scope.description')}</p>
                <LanguageList showPackSize />
                <p className={styles.storage}><FiHardDrive aria-hidden="true" />{t('settings.language.storage.description')}</p>
            </div>
        </section>
    );
}
