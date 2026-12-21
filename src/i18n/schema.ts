export type Bundle = Record<string, unknown>;

const isObject = (value: unknown): value is Bundle => !!value && typeof value === 'object' && !Array.isArray(value);
const has = (object: Bundle, key: string) => Object.prototype.hasOwnProperty.call(object, key);
function variables(text: string) {
    const tokens: string[] = [];
    // Keep literal command arguments such as {data_dir} distinct from i18next
    // placeholders and Moment tokens. A stray brace is never a placeholder.
    for (const [token, name] of text.matchAll(/{{\s*([^{}]+?)\s*}}|{[^{}]+}|%[sd]|[{}]/g)) {
        if (token === '{' || token === '}' || /[^\S \t]/.test(token)) return undefined;
        tokens.push(name ? '{{' + name + '}}' : token);
    }
    return tokens.sort().join('\0');
}

export type CalendarControls = {
    previousMonth: string;
    nextMonth: string;
    openPreviousView: string;
    openNextView: string;
    start: string;
    end: string;
    cancelButtonLabel: string;
    clearButtonLabel: string;
    okButtonLabel: string;
    todayButtonLabel: string;
    datePickerToolbarTitle: string;
    dateTimePickerToolbarTitle: string;
    timePickerToolbarTitle: string;
    dateRangePickerToolbarTitle: string;
    calendarWeekNumberHeaderLabel: string;
    calendarWeekNumberHeaderText: string;
    fieldClearLabel: string;
    timeTableLabel: string;
    dateTableLabel: string;
    switchToCalendarView: string;
    switchToYearView: string;
    viewHours: string;
    viewMinutes: string;
    viewSeconds: string;
    selectView: string;
    clockLabelEmpty: string;
    clockLabelSelected: string;
    hoursClockNumber: string;
    minutesClockNumber: string;
    secondsClockNumber: string;
    calendarWeekNumberAria: string;
    openDatePickerEmpty: string;
    openDatePickerSelected: string;
    openTimePickerEmpty: string;
    openTimePickerSelected: string;
};

export type CalendarLabels = {
    months: string[];
    weekdays: string[];
    weekdaysShort: string[];
    weekdaysMin?: string[];
    monthAndYear?: string;
    controls?: Partial<CalendarControls>;
};

function labels(value: unknown, length: number) {
    return Array.isArray(value) && value.length === length && value.every(label => typeof label === 'string' && label.trim());
}

export function isValidMonthAndYearFormat(value: unknown): value is string {
    if (typeof value !== 'string' || !value.trim()) return false;
    // Strip dayjs/moment escaped literal brackets `[...]` before inspecting format tokens.
    const tokens = value.replace(/\[[^\]]*\]/g, '');
    const yearTokens = tokens.match(/Y+/g) ?? [];
    const monthTokens = tokens.match(/M+/g) ?? [];
    return yearTokens.length > 0
        && yearTokens.every((token) => token === 'YY' || token === 'YYYY')
        && monthTokens.length > 0
        && monthTokens.every((token) => token.length >= 1 && token.length <= 4)
        && !/[HhmsSDdy]/.test(tokens);
}

export function isCalendarLocale(value: unknown): value is CalendarLabels {
    return isObject(value) && labels(value.months, 12) && labels(value.weekdays, 7) && labels(value.weekdaysShort, 7) &&
        (value.weekdaysMin === undefined || labels(value.weekdaysMin, 7)) &&
        (value.monthAndYear === undefined || isValidMonthAndYearFormat(value.monthAndYear)) &&
        (value.controls === undefined || isObject(value.controls));
}

// Only paired non-nested tags denote Trans/TaggedText components. A standalone <name>
// in a command example is literal text. Components may move but must balance flatly.
function components(text: string): string | undefined {
    const stack: string[] = [];
    const names: string[] = [];
    for (const [tag] of text.matchAll(/<[^<>]+>/g)) {
        const match = /^<(\/?)([\w-]+)>$/.exec(tag);
        if (!match) return undefined;
        const [, closing, name] = match;
        if (closing) {
            if (stack.pop() !== name) return undefined;
            names.push(name);
        } else {
            if (stack.length > 0) return undefined;
            stack.push(name);
        }
    }
    return stack.length ? undefined : names.sort().join('\0');
}

function matchesMessage(actual: unknown, expected: string): boolean {
    if (typeof actual !== 'string' || (expected !== '' && !actual.trim())) return false;
    // Disallow i18next $t(...) nesting in packs unless the reference message itself uses it,
    // so untrusted/interpolated runtime values (like script errors) can never be reinterpreted as keys.
    if (/\$t\s*\(/.test(actual) && !/\$t\s*\(/.test(expected)) return false;
    const tokens = variables(actual);
    if (tokens === undefined || tokens !== variables(expected)) return false;
    if (!/<([\w-]+)>[\s\S]*?<\/\1>/.test(expected)) return true;
    const required = components(expected);
    return required !== undefined && required === components(actual);
}

// One validator for packaging, downloads and cache reads. A previous release may
// have obsolete keys or different placeholders. Only its compatible leaves survive.
export function validateBundle(data: unknown, reference: Bundle, locale: string, stale = false): Bundle {
    const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;

    function invalid(path: string): undefined {
        if (!stale) throw new Error('Invalid language pack at ' + path);
        return undefined;
    }

    function visit(actual: unknown, expected: unknown, path: string, atomic = false): unknown {
        if (typeof expected === 'string') {
            if (path === `${locale}.calendar-locale.monthAndYear` && !isValidMonthAndYearFormat(actual)) return invalid(path);
            return matchesMessage(actual, expected) ? actual : invalid(path);
        }
        if (Array.isArray(expected)) {
            if (!Array.isArray(actual) || actual.length !== expected.length) return invalid(path);
            const entries = expected.map((entry, index) => visit(actual[index], entry, path + '.' + index, true));
            return entries.includes(undefined) ? invalid(path) : entries;
        }
        if (!isObject(actual) || !isObject(expected)) return invalid(path);
        const isTable = has(expected, 'columns') && has(expected, 'rows')
            && Array.isArray(expected.columns) && Array.isArray(expected.rows);

        const schema = { ...expected };
        if (expected === reference['calendar-locale'] && has(actual, 'weekdaysMin')) schema.weekdaysMin = expected.weekdaysShort;
        for (const key of Object.keys(expected)) {
            if (!key.endsWith('_other')) continue;
            const prefix = key.slice(0, -5);
            for (const form of categories) {
                const variant = prefix + form;
                schema[variant] ??= expected[key];
            }
            // i18next also allows an explicit zero override in any language.
            if (has(actual, prefix + 'zero')) schema[prefix + 'zero'] ??= expected[key];
            if (!categories.includes('one') && !has(actual, prefix + 'one')) delete schema[prefix + 'one'];
        }
        const result: Bundle = {};
        if (!stale) {
            for (const key of Object.keys(actual)) {
                if (!has(schema, key)) invalid(path + '.' + key);
            }
        }
        for (const [key, value] of Object.entries(schema)) {
            if (key === '__proto__' || key === 'constructor' || key === 'prototype') return invalid(path);
            if (stale && !has(actual, key)) {
                if (atomic) return invalid(path + '.' + key);
                continue;
            }
            const entry = visit(actual[key], value, path + '.' + key, atomic);
            if (entry === undefined) {
                if (atomic) return invalid(path + '.' + key);
                continue;
            }
            result[key] = entry;
        }
        // A table without both columns and rows renders an empty body because i18next does not
        // deep-merge partial returnObjects results with the fallback language.
        if (isTable && (!has(result, 'columns') || !has(result, 'rows'))) return invalid(path);
        return Object.keys(result).length ? result : invalid(path);
    }
    const result = visit(data, reference, locale);
    if (!isObject(result)) throw new Error('Empty language pack');
    return stale ? result : data as Bundle;
}
