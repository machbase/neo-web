import { useTranslation } from 'react-i18next';
import { getLanguage } from '@/i18n/languages';

export const formatMonthDay = (time: number, locale: string) => new Date(time).toLocaleDateString(locale, { month: 'short', day: 'numeric' });
export const formatClock = (time: number) => new Date(time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** Keep the workspace's 24-hour clock and show the date in the active language. */
export const useShortTime = () => {
    const { t, i18n } = useTranslation();
    const locale = getLanguage(i18n.resolvedLanguage)?.locale ?? 'en-US';
    const now = new Date();
    const today = now.toDateString();
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString();
    return (time: number | string) => {
        const date = new Date(time);
        const on = date.toDateString();
        const day =
            on === today
                ? t('workspace.history.today.label')
                : on === yesterday
                  ? t('workspace.history.yesterday.label')
                  : formatMonthDay(date.getTime(), locale);
        return `${day} ${formatClock(date.getTime())}`;
    };
};
