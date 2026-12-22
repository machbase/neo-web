import moment from 'moment';
import en from '@/i18n/locales/en.json';
import i18n from 'i18next';
import { DEFAULT_LANGUAGE, getLanguage } from '@/i18n/languages';

const installedLocaleLabels = new Map<string, string>();

/** Register separate Moment locales without changing the application's global locale. */
export const formatRelativeTime = (value: moment.MomentInput, language: string): string => {
    const lang = getLanguage(language)?.code ?? DEFAULT_LANGUAGE;
    const locale = `neo-ui-${lang}`;
    const packLabels = i18n.getResourceBundle(lang, 'translation')?.['relative-time'];
    const labels = { ...en['relative-time'], ...(packLabels && typeof packLabels === 'object' ? packLabels : {}) };
    const signature = JSON.stringify(labels);
    if (!moment.locales().includes(locale) || installedLocaleLabels.get(locale) !== signature) {
        const previousLocale = moment.locale();
        try {
            if (moment.locales().includes(locale)) moment.updateLocale(locale, { relativeTime: labels });
            else moment.defineLocale(locale, { parentLocale: 'en', relativeTime: labels });
            installedLocaleLabels.set(locale, signature);
        } finally {
            moment.locale(previousLocale);
        }
    }
    return moment(value).locale(locale).fromNow();
};
