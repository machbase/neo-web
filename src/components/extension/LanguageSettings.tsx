import { useId, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { FiAlertCircle, FiCheck } from 'react-icons/fi';
import { Toast } from '@/design-system/components';
import { getAvailableLanguages, getPreferenceError, selectLanguage, subscribePreferenceError } from '@/i18n';
import { showTranslatedToast } from '@/i18n/LiveText';
import type { Language } from '@/i18n/languages';
import styles from './LanguageSettings.module.scss';

function LanguageRow({ code, name, htmlLang = code }: Language) {
    const nameId = useId();
    const errorId = useId();
    const { t, i18n } = useTranslation();
    const selected = i18n.language === code;
    const error = useSyncExternalStore(subscribePreferenceError, getPreferenceError);
    const saveError = selected && error?.code === code ? error.reason : undefined;
    const translated = t(`settings.language.${code}.label`, { defaultValue: name });

    const handleSelect = async () => {
        try {
            await selectLanguage(code);
        } catch {
            showTranslatedToast(Toast.error, t => t('settings.language.select.error', {
                language: t(`settings.language.${code}.label`, { defaultValue: name }),
            }));
        }
    };

    return (
        <li className={styles.entry}>
            <button
                type="button"
                className={styles.row}
                data-testid={`language-${code}`}
                aria-labelledby={nameId}
                aria-describedby={saveError ? errorId : undefined}
                aria-pressed={selected}
                autoFocus={selected}
                onClick={handleSelect}
            >
                <span className={styles.code} aria-hidden="true">{code}</span>
                <span className={styles.names}>
                    <span id={nameId} lang={htmlLang}>{name}</span>
                    {translated !== name && <span className={styles.details}>{translated}</span>}
                </span>
                {selected && <FiCheck className={styles.current} aria-hidden="true" />}
            </button>
            {saveError && (
                <div id={errorId} role="alert" className={styles.error}>
                    <FiAlertCircle aria-hidden="true" />
                    {t(`settings.language.${saveError}.error`)}
                </div>
            )}
        </li>
    );
}

export function LanguageList() {
    return (
        <ul
            className={styles.list}
            onKeyDown={event => {
                if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
            }}
        >
            {getAvailableLanguages().map(language => <LanguageRow key={language.code} {...language} />)}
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
                <LanguageList />
            </div>
        </section>
    );
}
