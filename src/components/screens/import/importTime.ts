import type { TFunction } from 'i18next';

// A file's times (#1610): text in the picked format and zone → epoch nanoseconds, as text so no digit is lost.

export type TimeFormat = 'iso' | 'compact' | 's' | 'ms' | 'us' | 'ns';

/** How each is named, in the order they are offered. */
export const timeFormats = (t: TFunction): { value: TimeFormat; label: string }[] => [
    { value: 'iso', label: 'YYYY-MM-DD HH:mm:ss' },
    { value: 'compact', label: 'YYYYMMDDHHmmss' },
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

const QUARTER = 900_000;
const sZones = new Map<string, { format: Intl.DateTimeFormat; offsets: Map<number, number> }>();

/** What the zone's clock is ahead of UTC at a moment, in ms. Asked of Intl once for every quarter of an hour. */
export const zoneOffset = (aZone: string, aMs: number): number => {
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

/** The moment a zone's clock shows this time. */
const fromClock = (aClock: number, aZone: string) => {
    const sFirst = aClock - zoneOffset(aZone, aClock);
    return aClock - zoneOffset(aZone, sFirst);
};

const withDigits = (aWhole: string, aDigits: string) => `${aWhole}${aDigits}`.replace(/^(-?)0+(?=\d)/, '$1');

/** Epoch nanoseconds; undefined when the text is not a time in this format. */
export const parseTime = (aText: string, aFormat: TimeFormat, aZone: string): string | undefined => {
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
    const [, y, mo, d, h = '0', mi = '0', s = '0', sFraction = '', sOffset] = sParts;
    if (+h > 23 || +mi > 59 || +s > 59) return undefined;
    const sDay = new Date(0);
    sDay.setUTCFullYear(+y, +mo - 1, +d);
    // the 31st of a month of 30 days goes on to the next one
    if (sDay.getUTCMonth() !== +mo - 1 || sDay.getUTCDate() !== +d) return undefined;
    const sClock = sDay.getTime() + (+h * 3600 + +mi * 60 + +s) * 1000;
    let sSeconds: number;
    if (sOffset && !/^z$/i.test(sOffset)) {
        const sMinutes = Number(sOffset.slice(1, 3)) * 60 + Number(sOffset.slice(-2));
        sSeconds = sClock / 1000 - (sOffset[0] === '-' ? -sMinutes : sMinutes) * 60;
    } else sSeconds = (sOffset ? sClock : fromClock(sClock, aZone)) / 1000;
    const sDigits = sFraction.padEnd(9, '0');
    if (sSeconds > 0) return sSeconds > 9223372035 ? undefined : `${sSeconds}${sDigits}`;
    // before 1970 the fraction goes the other way
    const sNs = BigInt(sSeconds) * 1000000000n + BigInt(sDigits);
    return sNs < -MAX_NS ? undefined : String(sNs);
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
export const detectTimeFormat = (aName: string, aValues: readonly string[]): TimeFormat | undefined => {
    const sValues = aValues.map((aValue) => aValue.trim()).filter(Boolean);
    const areAll = (aFormat: TimeFormat, aTest: (aNs: string | undefined) => boolean) => mostly(sValues, (aValue) => aTest(parseTime(aValue, aFormat, 'UTC')));
    if (areAll('iso', (aNs) => aNs !== undefined)) return 'iso';
    if (!TIME_NAME.test(aName)) return undefined;
    if (mostly(sValues, (aValue) => /^\d{8}(\d{6}(\.?\d{1,9})?)?$/.test(aValue)) && areAll('compact', (aNs) => aNs !== undefined && aNs[0] !== '-'))
        return 'compact';
    // the first may be of a clock that is not set: 0
    const sUnit = sValues.map((aValue) => (NUMBER.test(aValue) ? DIGITS[aValue.split('.')[0].length] : undefined)).find(Boolean);
    return sUnit && areAll(sUnit, inRange) ? sUnit : undefined;
};
