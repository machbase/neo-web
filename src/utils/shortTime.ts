import { useTranslation } from 'react-i18next';
import { getLanguage } from '@/i18n/languages';

export const formatMonthDay = (time: number, locale: string) => new Date(time).toLocaleDateString(locale, { month: 'short', day: 'numeric' });
export const formatClock = (time: number) => new Date(time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** Keep the workspace's 24-hour clock and show the date in the active language. */
export const useShortTime = () => {
    const { t, i18n } = useTranslation();
    const locale = getLanguage(i18n.resolvedLanguage)?.locale ?? 'en-US';
    const today = new Date().toDateString();
    return (time: number | string) => {
        const date = new Date(time);
        const day = date.toDateString() === today ? t('workspace.history.today.label') : formatMonthDay(date.getTime(), locale);
        return `${day} ${formatClock(date.getTime())}`;
    };
};
