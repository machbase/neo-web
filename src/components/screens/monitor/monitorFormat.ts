import i18n from '@/i18n';
import { formatMonthDay } from '@/utils/shortTime';
import { historyLocale } from '../history/historyModel';

// How the monitoring screens write numbers and times (#1610), in the language of the moment: a component that shows them
// uses `useTranslation`, so it draws them again when the language changes.

/** Why a read failed, as `usePolled` keeps it. */
export const reasonText = (aReason: string) => aReason || i18n.t('workspace.no-response.error');

/** `3.55M`, `162K`, `309`: three digits at most, for tiles and axes. */
export const compact = (aValue: number): string =>
    Math.abs(aValue) < 1000
        ? String(+aValue.toFixed(Math.abs(aValue) < 10 ? 2 : Math.abs(aValue) < 100 ? 1 : 0))
        : aValue.toLocaleString('en-US', { notation: 'compact', maximumSignificantDigits: 3 });

/** `742 GiB`, `1.8 TiB`. */
export const gibibytes = (aValue: number): string => (aValue < 1024 ? `${compact(aValue)} GiB` : `${compact(aValue / 1024)} TiB`);

export const whole = (aValue: number): string => Math.round(aValue).toLocaleString('en-US');

const two = (aNumber: number) => String(aNumber).padStart(2, '0');

export const clock = (aTime: number, aSeconds = false): string => {
    const sDate = new Date(aTime);
    return `${two(sDate.getHours())}:${two(sDate.getMinutes())}${aSeconds ? `:${two(sDate.getSeconds())}` : ''}`;
};

const dayStart = (aTime: number) => new Date(aTime).setHours(0, 0, 0, 0);
export const isSameDay = (aLeft: number, aRight: number) => dayStart(aLeft) === dayStart(aRight);

/** `14:02`, `Yesterday 17:30`, `Dec 3 17:30`, `Dec 3, 2025 17:30`. */
export const dayClock = (aTime: number, aNow: number, aSeconds = false): string => {
    const sTime = clock(aTime, aSeconds);
    if (isSameDay(aTime, aNow)) return sTime;
    if (dayStart(aTime) === dayStart(dayStart(aNow) - 1)) return i18n.t('workspace.monitor.yesterday.label', { time: sTime });
    const sIsThisYear = new Date(aTime).getFullYear() === new Date(aNow).getFullYear();
    const sDay = sIsThisYear
        ? formatMonthDay(aTime, historyLocale())
        : new Date(aTime).toLocaleDateString(historyLocale(), { year: 'numeric', month: 'short', day: 'numeric' });
    return `${sDay} ${sTime}`;
};

/** `2 ms`, `4 min 12 s`, `3 h 5 min`, `12 days`. */
export const span = (aMs: number): string => {
    if (aMs < 1000) return `${+aMs.toFixed(aMs < 10 ? 1 : 0)} ms`;
    const sSeconds = aMs / 1000;
    if (sSeconds < 60) return i18n.t('workspace.monitor.seconds.label', { value: +sSeconds.toFixed(sSeconds < 10 ? 1 : 0) });
    const part = (aUnit: 'hours' | 'minutes' | 'seconds', value: number) => (value ? i18n.t(`workspace.monitor.${aUnit}.label`, { value }) : '');
    const pair = (...aParts: string[]) => aParts.filter(Boolean).join(' ');
    const sWhole = Math.round(sSeconds);
    if (sWhole < 3600) return pair(part('minutes', Math.floor(sWhole / 60)), part('seconds', sWhole % 60));
    const sMinutes = Math.round(sSeconds / 60);
    if (sMinutes < 1440) return pair(part('hours', Math.floor(sMinutes / 60)), part('minutes', sMinutes % 60));
    const sDays = Math.round(sSeconds / 86_400);
    return i18n.t('workspace.monitor.days.label', { count: sDays, countText: whole(sDays) });
};

/** What stands beside a chart's title. */
export const noteOf = (...aParts: (string | undefined)[]): string => aParts.filter(Boolean).join(' · ');

/** For a chart that tells the period's total: `Total in the period · Last at 13:42`. */
export const totalNote = (aLastAt: number | undefined, aStepMinutes: number, aNow: number): string =>
    aLastAt === undefined
        ? i18n.t('workspace.monitor.none.hint')
        : noteOf(
              i18n.t('workspace.collect.total.label'),
              i18n.t(aStepMinutes === 1 ? 'workspace.monitor.last-at.hint' : 'workspace.monitor.last-around.hint', { time: dayClock(aLastAt, aNow) }),
          );

/** `per minute`, `per 20 minutes`, `per 2 hours`. */
export const perStep = (aMinutes: number): string => 
    aMinutes === 1
        ? i18n.t('workspace.monitor.per-minute.label')
        : aMinutes < 60
          ? i18n.t('workspace.monitor.per-minutes.label', { minutes: aMinutes })
          : i18n.t('workspace.monitor.per-hours.label', { hours: aMinutes / 60 });

/** `13:20 to 14:00`. */
export const periodText = (aFrom: number, aTo: number, aNow: number) =>
    i18n.t('workspace.monitor.range.label', { from: dayClock(aFrom, aNow), to: isSameDay(aFrom, aTo) ? clock(aTo) : dayClock(aTo, aNow) });
