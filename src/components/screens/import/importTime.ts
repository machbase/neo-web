import type { TFunction } from 'i18next';

// A file's times (#1610): text in the picked format and zone → epoch nanoseconds, as text so no digit is lost.

export type TimeFormat = 'iso' | 'compact' | 'custom' | 's' | 'ms' | 'us' | 'ns';

/** How each is named, in the order they are offered. */
export const timeFormats = (t: TFunction): { value: TimeFormat; label: string }[] => [
    { value: 'iso', label: 'YYYY-MM-DD HH:mm:ss' },
    { value: 'compact', label: 'YYYYMMDDHHmmss' },
    { value: 'custom', label: t('workspace.import.time-format.custom.label') },
    { value: 's', label: t('workspace.import.time-format.s.label') },
    { value: 'ms', label: t('workspace.import.time-format.ms.label') },
    { value: 'us', label: t('workspace.import.time-format.us.label') },
    { value: 'ns', label: t('workspace.import.time-format.ns.label') },
];

const ISO = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:(?:\s*T\s*|\s+)(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;
const COMPACT = /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2})(?:\.?(\d{1,9}))?)?$/;
const NUMBER = /^(-?)(\d+)(?:\.(\d+))?$/;
/** Digits of a unit after the second, to those of a nanosecond. */
const PLACES = { s: 9, ms: 6, us: 3, ns: 0 } as const;
const MAX_NS = 9223372036854775807n;
const MAX_SECONDS = Number(MAX_NS / 1000000000n);

const QUARTER = 900_000;
const sZones = new Map<string, { format: Intl.DateTimeFormat; offsets: Map<number, number> }>();

// A file can have millions of times with the same zone, including the browser's LOCAL setting.
let sLastZone: { input: string; zone: string } | undefined;
export const normalizeTimeZone = (aZone: string): string => {
    if (aZone === 'UTC' || sZones.has(aZone)) return aZone;
    if (sLastZone?.input === aZone) return sLastZone.zone;
    let zone = aZone;
    if (zone !== 'LOCAL') {
        try {
            Intl.DateTimeFormat(undefined, { timeZone: zone });
        } catch (aError) {
            if (!(aError instanceof RangeError)) throw aError;
            zone = 'LOCAL';
        }
    }
    if (zone === 'LOCAL') zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    sLastZone = { input: aZone, zone };
    return zone;
};

/** What the zone's clock is ahead of UTC at a moment, in ms. Asked of Intl once for every quarter of an hour. */
const offsetInZone = (aZone: string, aMs: number): number => {
    if (aZone === 'UTC') return 0;
    let sZone = sZones.get(aZone);
    if (!sZone) {
        const format = new Intl.DateTimeFormat('en-US', {
            timeZone: aZone,
            hourCycle: 'h23',
            year: 'numeric',
            month: 'numeric',
            day: 'numeric',
            hour: 'numeric',
            minute: 'numeric',
            second: 'numeric',
        });
        sZones.set(aZone, (sZone = { format, offsets: new Map() }));
    }
    const sQuarter = Math.floor(aMs / QUARTER);
    let sOffset = sZone.offsets.get(sQuarter);
    if (sOffset === undefined) {
        const sAt = sQuarter * QUARTER;
        const p = Object.fromEntries(sZone.format.formatToParts(sAt).map(({ type, value }) => [type, Number(value)]));
        sOffset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - sAt;
        sZone.offsets.set(sQuarter, sOffset);
    }
    return sOffset;
};

export const zoneOffset = (aZone: string, aMs: number): number => offsetInZone(normalizeTimeZone(aZone), aMs);

/** The moment a zone's clock shows this time. */
const fromClock = (aClock: number, aZone: string) => {
    const sFirst = aClock - offsetInZone(aZone, aClock);
    const sInstant = aClock - offsetInZone(aZone, sFirst);
    // A skipped hour never comes back to the same clock reading. Either occurrence of a repeated hour does.
    return sInstant + offsetInZone(aZone, sInstant) === aClock ? sInstant : undefined;
};

const withDigits = (aWhole: string, aDigits: string) => `${aWhole}${aDigits}`.replace(/^(-?)0+(?=\d)/, '$1');

/** All calendar formats share the same validity checks, zone handling and nanosecond limits. */
const clockNs = (aZone: string, y: string, mo: string, d: string, h = '0', mi = '0', s = '0', sFraction = '', sOffset?: string): string | undefined => {
    if (+h > 23 || +mi > 59 || +s > 59) return undefined;
    const sDay = new Date(0);
    sDay.setUTCFullYear(+y, +mo - 1, +d);
    // the 31st of a month of 30 days goes on to the next one
    if (sDay.getUTCMonth() !== +mo - 1 || sDay.getUTCDate() !== +d) return undefined;
    const sClock = sDay.getTime() + (+h * 3600 + +mi * 60 + +s) * 1000;
    let sSeconds: number;
    if (sOffset && !/^z$/i.test(sOffset)) {
        const sHours = Number(sOffset.slice(1, 3));
        const sMinute = Number(sOffset.slice(-2));
        if (sHours > 23 || sMinute > 59) return undefined;
        const sMinutes = sHours * 60 + sMinute;
        sSeconds = sClock / 1000 - (sOffset[0] === '-' ? -sMinutes : sMinutes) * 60;
    } else {
        const sInstant = sOffset ? sClock : fromClock(sClock, aZone);
        if (sInstant === undefined) return undefined;
        sSeconds = sInstant / 1000;
    }
    const sDigits = sFraction.padEnd(9, '0');
    if (sSeconds > 0 && sSeconds < MAX_SECONDS) return `${sSeconds}${sDigits}`;
    // Before 1970 the fraction goes the other way. At either limit the last digits matter.
    const sNs = BigInt(sSeconds) * 1000000000n + BigInt(sDigits);
    return sNs < -MAX_NS || sNs > MAX_NS ? undefined : String(sNs);
};

const compilePattern = (aPattern: string): RegExp | undefined => {
    const sFields = new Set<string>();
    let sSource = '';
    let sPreviousNumeric = '';
    const variableWidth = (aToken: string) => /^[MDHms]$/.test(aToken);
    for (const sToken of aPattern.trim().match(/YYYY|YY|MM?|DD?|HH?|mm?|ss?|S{1,9}|ZZ?|\s+|./gu) ?? []) {
        const sField = sToken[0];
        if (!'MDHmsSZ'.includes(sField) && sToken !== 'YYYY' && sToken !== 'YY') {
            if (!/^\d$/.test(sToken)) sPreviousNumeric = '';
            sSource += /^\s/.test(sToken) ? '\\s+' : sToken.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
            continue;
        }
        if (sFields.has(sField)) return undefined;
        sFields.add(sField);
        if (sField !== 'Z' && sPreviousNumeric && (variableWidth(sPreviousNumeric) || variableWidth(sToken))) return undefined;
        sPreviousNumeric = sField === 'Z' ? '' : sToken;
        const sMatch =
            sField === 'S' ? '\\d{1,9}'
            : sToken === 'Z' ? 'Z|[+-]\\d{2}:\\d{2}'
            : sToken === 'ZZ' ? 'Z|[+-]\\d{2}:?\\d{2}'
            : sToken === 'YYYY' ? '\\d{4}'
            : sToken.length === 2 ? '\\d{2}'
            : '\\d{1,2}';
        sSource += `(?<${sField}>${sMatch})`;
    }
    if (!sFields.has('Y') || !sFields.has('M') || !sFields.has('D')) return undefined;
    try {
        return new RegExp('^' + sSource + '$');
    } catch {
        return undefined;
    }
};

// A whole file normally uses a single pattern. Keep only that one, including an invalid one while editing.
let sLastPattern: { text: string; regex?: RegExp } | undefined;
const patternOf = (aPattern: string) => {
    if (sLastPattern?.text !== aPattern) sLastPattern = { text: aPattern, regex: compilePattern(aPattern) };
    return sLastPattern.regex;
};

export const validateTimePattern = (aPattern: string): boolean => patternOf(aPattern) !== undefined;

export const parseCustomTime = (aText: string, aPattern: string, aZone: string): string | undefined => {
    const sParts = patternOf(aPattern)?.exec(aText.trim())?.groups;
    if (!sParts) return undefined;
    const { Y, M, D, H, m, s, S, Z } = sParts;
    return clockNs(normalizeTimeZone(aZone), Y.length === 2 ? '20' + Y : Y, M, D, H, m, s, S, Z);
};

/** Epoch nanoseconds; undefined when the text is not a time in this format. */
export const parseTime = (aText: string, aFormat: TimeFormat, aZone: string, aCustomPattern?: string): string | undefined => {
    if (aFormat === 'custom') return parseCustomTime(aText, aCustomPattern ?? '', aZone);
    const sText = aText.trim();
    if (aFormat !== 'iso' && aFormat !== 'compact') {
        const [, sSign, sWhole, sFraction = ''] = NUMBER.exec(sText) ?? [];
        if (!sWhole) return undefined;
        const sPlaces = PLACES[aFormat];
        const sNs = withDigits(sSign + sWhole, sFraction.slice(0, sPlaces).padEnd(sPlaces, '0'));
        return sNs.length > 18 && (sSign ? -BigInt(sNs) : BigInt(sNs)) > MAX_NS ? undefined : sNs;
    }
    const sParts = (aFormat === 'iso' ? ISO : COMPACT).exec(sText);
    if (!sParts) return undefined;
    const [, y, mo, d, h, mi, s, sFraction, sOffset] = sParts;
    return clockNs(normalizeTimeZone(aZone), y, mo, d, h, mi, s, sFraction, sOffset);
};

/** Epoch nanoseconds as the zone's clock shows them, with as many digits after the second as there are. */
export const formatTime = (aNs: string, aZone: string): string => {
    const sNs = BigInt(aNs);
    const sRest = ((sNs % 1000000000n) + 1000000000n) % 1000000000n;
    const sMs = Number((sNs - sRest) / 1000000n);
    const sFraction = sRest
        ? `.${String(sRest)
              .padStart(9, '0')
              .replace(/(?:000){1,2}$/, '')}`
        : '';
    return new Date(sMs + zoneOffset(aZone, sMs)).toISOString().slice(0, 19).replace('T', ' ') + sFraction;
};

const TIME_NAME = /^t$|time|date|stamp|epoch|(^|[^a-z])ts([^a-z]|$)|(^|_)at$|시각|시간|일시|날짜/i;
const DIGITS: Readonly<Record<number, TimeFormat>> = { 10: 's', 13: 'ms', 16: 'us', 19: 'ns' };
/** From September 2001 to 2050: a number outside it is more likely an amount. */
export const inRange = (aNs: string | undefined) => aNs?.length === 19 && aNs < '2524608000000000000';

/** A few bad values do not change what a column holds: the check finds them. */
export const mostly = <T>(aValues: readonly T[], aTest: (aValue: T) => boolean) => aValues.length > 0 && aValues.filter(aTest).length >= aValues.length * 0.9;

/** The format a column's values are written in. A number is a time only by its size and the column's name. */
export const detectTimeFormat = (aName: string, aValues: readonly string[], aNullValues?: readonly string[]): TimeFormat | undefined => {
    const sValues = aValues.map((aValue) => aValue.trim()).filter((aValue) => aValue && !aNullValues?.includes(aValue));
    const areAll = (aFormat: TimeFormat, aTest: (aNs: string | undefined) => boolean) => mostly(sValues, (aValue) => aTest(parseTime(aValue, aFormat, 'UTC')));
    if (areAll('iso', (aNs) => aNs !== undefined)) return 'iso';
    if (!TIME_NAME.test(aName)) return undefined;
    if (mostly(sValues, (aValue) => /^\d{8}(\d{6}(\.?\d{1,9})?)?$/.test(aValue)) && areAll('compact', (aNs) => aNs !== undefined && aNs[0] !== '-'))
        return 'compact';
    // the first may be of a clock that is not set: 0
    const sUnit = sValues.map((aValue) => (NUMBER.test(aValue) ? DIGITS[aValue.split('.')[0].length] : undefined)).find(Boolean);
    return sUnit && areAll(sUnit, inRange) ? sUnit : undefined;
};
