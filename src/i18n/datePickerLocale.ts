import type { LocalizationProviderProps } from '@mui/x-date-pickers/LocalizationProvider';
import dayjs from 'dayjs';
import moment from 'moment';
import i18n from 'i18next';
import { DEFAULT_LANGUAGE, getLanguage } from './languages';
import { isCalendarLocale, type CalendarControls } from './schema';

export type PickerText = LocalizationProviderProps<unknown, string>['localeText'];

type Adapter = 'dayjs' | 'moment';
const registeredLabels = new Map<string, object>();
const localeTextCache = new WeakMap<object, PickerText>();
const english: { adapterLocale: string; dateFormats?: { weekdayShort: string; monthAndYear?: string }; localeText?: PickerText } = {
    adapterLocale: DEFAULT_LANGUAGE,
};

function calendarLabels(language: string | undefined) {
    if (!language || language === DEFAULT_LANGUAGE || !getLanguage(language)) return;
    const labels = i18n.getResourceBundle(language, 'translation')?.['calendar-locale'];
    return isCalendarLocale(labels) ? labels : undefined;
}

function narrowWeekdays(language: string, short: string[]) {
    // MUI renders just the first character. Keep ordinary abbreviations, but
    // use native narrow labels when all seven start with the same prefix (周).
    if (!short.every(day => day[0] === short[0][0])) return short;
    const format = new Intl.DateTimeFormat(language, { weekday: 'narrow', timeZone: 'UTC' });
    return short.map((_, day) => format.format(Date.UTC(2023, 0, 1 + day))); // Sunday first
}

const fill = (template: string, vars: Record<string, string>) =>
    template.replace(/\{\{[ \t]*([^{}\r\n]+?)[ \t]*\}\}/g, (_, key) => vars[key] ?? '');

const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

function buildLocaleText(controls: Partial<CalendarControls> | undefined): PickerText | undefined {
    if (!controls) return undefined;
    const cached = localeTextCache.get(controls);
    if (cached) return cached;

    const text: Record<string, unknown> = {};
    const stringKeys = [
        'previousMonth', 'nextMonth', 'openPreviousView', 'openNextView',
        'start', 'end', 'cancelButtonLabel', 'clearButtonLabel', 'okButtonLabel', 'todayButtonLabel',
        'datePickerToolbarTitle', 'dateTimePickerToolbarTitle', 'timePickerToolbarTitle', 'dateRangePickerToolbarTitle',
        'calendarWeekNumberHeaderLabel', 'calendarWeekNumberHeaderText', 'fieldClearLabel', 'timeTableLabel', 'dateTableLabel',
    ] as const;
    for (const key of stringKeys) {
        if (nonEmpty(controls[key])) text[key] = controls[key];
    }

    const viewLabel = (view: string) => {
        if (view === 'hours' && nonEmpty(controls.viewHours)) return controls.viewHours;
        if (view === 'minutes' && nonEmpty(controls.viewMinutes)) return controls.viewMinutes;
        if (view === 'seconds' && nonEmpty(controls.viewSeconds)) return controls.viewSeconds;
        return view;
    };

    if (nonEmpty(controls.switchToCalendarView) && nonEmpty(controls.switchToYearView)) {
        const toCalendar = controls.switchToCalendarView;
        const toYear = controls.switchToYearView;
        text.calendarViewSwitchingButtonAriaLabel = (view: string) => (view === 'year' ? toCalendar : toYear);
    }
    if (nonEmpty(controls.selectView)) {
        const tpl = controls.selectView;
        text.selectViewText = (view: string) => fill(tpl, { view: viewLabel(view) });
    }
    if (nonEmpty(controls.clockLabelEmpty) && nonEmpty(controls.clockLabelSelected)) {
        const emptyTpl = controls.clockLabelEmpty;
        const selectedTpl = controls.clockLabelSelected;
        text.clockLabelText = (view: string, time: unknown, adapter: { format: (v: unknown, fmt: string) => string }) =>
            time === null
                ? fill(emptyTpl, { view: viewLabel(view) })
                : fill(selectedTpl, { view: viewLabel(view), time: adapter.format(time, 'fullTime') });
    }
    if (nonEmpty(controls.hoursClockNumber)) {
        const tpl = controls.hoursClockNumber;
        text.hoursClockNumberText = (hours: string) => fill(tpl, { hours });
    }
    if (nonEmpty(controls.minutesClockNumber)) {
        const tpl = controls.minutesClockNumber;
        text.minutesClockNumberText = (minutes: string) => fill(tpl, { minutes });
    }
    if (nonEmpty(controls.secondsClockNumber)) {
        const tpl = controls.secondsClockNumber;
        text.secondsClockNumberText = (seconds: string) => fill(tpl, { seconds });
    }
    if (nonEmpty(controls.calendarWeekNumberAria)) {
        const tpl = controls.calendarWeekNumberAria;
        text.calendarWeekNumberAriaLabelText = (weekNumber: number) => fill(tpl, { weekNumber: String(weekNumber) });
    }
    if (nonEmpty(controls.openDatePickerEmpty) && nonEmpty(controls.openDatePickerSelected)) {
        const emptyTpl = controls.openDatePickerEmpty;
        const selectedTpl = controls.openDatePickerSelected;
        text.openDatePickerDialogue = (value: unknown, utils: { isValid: (v: unknown) => boolean; format: (v: unknown, fmt: string) => string }) =>
            value !== null && utils.isValid(value)
                ? fill(selectedTpl, { date: utils.format(value, 'fullDate') })
                : emptyTpl;
    }
    if (nonEmpty(controls.openTimePickerEmpty) && nonEmpty(controls.openTimePickerSelected)) {
        const emptyTpl = controls.openTimePickerEmpty;
        const selectedTpl = controls.openTimePickerSelected;
        text.openTimePickerDialogue = (value: unknown, utils: { isValid: (v: unknown) => boolean; format: (v: unknown, fmt: string) => string }) =>
            value !== null && utils.isValid(value)
                ? fill(selectedTpl, { time: utils.format(value, 'fullTime') })
                : emptyTpl;
    }

    if (Object.keys(text).length === 0) return undefined;
    const result = text as PickerText;
    localeTextCache.set(controls, result);
    return result;
}

function pickerLocale(language: string | undefined, adapter: Adapter) {
    const labels = calendarLabels(language);
    if (!language || !labels) return english;
    const code = language.toLowerCase();
    const adapterLocale = adapter === 'dayjs' ? code : `neo-calendar-${code}`;
    // Existing dates still reference this locale after the UI switches back to English.
    if (registeredLabels.get(adapterLocale) !== labels) {
        const config = {
            months: labels.months,
            monthsShort: labels.months,
            weekdays: labels.weekdays,
            weekdaysShort: labels.weekdaysShort,
            weekdaysMin: labels.weekdaysMin ?? narrowWeekdays(language, labels.weekdaysShort),
        };
        if (adapter === 'dayjs') {
            dayjs.locale(code, { ...(dayjs.Ls[code] ?? dayjs.Ls.en), name: code, ...config }, true);
        } else {
            const previous = moment.locale();
            try {
                if (moment.locales().includes(adapterLocale)) moment.updateLocale(adapterLocale, config);
                else moment.defineLocale(adapterLocale, { parentLocale: 'en', ...config });
            } finally {
                moment.locale(previous);
            }
        }
        registeredLabels.set(adapterLocale, labels);
    }
    const monthAndYear = labels.monthAndYear;
    const localeText = buildLocaleText(labels.controls);
    return {
        adapterLocale,
        dateFormats: { weekdayShort: 'dd', ...(monthAndYear && { monthAndYear }) },
        localeText,
    };
}

// Month, weekday, header format and MUI picker controls all live in the installed language pack,
// so calendars render fully localized offline with no non-English strings in JS chunks.
export function useDatePickerLocale(language: string | undefined, adapter: Adapter = 'dayjs') {
    return pickerLocale(language, adapter);
}
