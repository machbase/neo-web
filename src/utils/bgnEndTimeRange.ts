import moment from 'moment';
import { parseDistanceValue } from './distanceRange';
import { parseEpochMilliseconds } from './epochMilliseconds';

type Bounds = { min: number; max: number };
const relativeTime = /^(now|last)(?:\s*([+-])\s*(\d+(?:\.\d*)?|\.\d+)\s*([a-z]+))?$/i;

function parseRelativeTime(value: unknown) {
    if (typeof value !== 'string') return;
    const match = relativeTime.exec(value.trim());
    if (!match) return;
    const amount = Number(match[3] ?? 0) * (match[2] === '-' ? -1 : 1);
    // Preserve Moment's unit aliases, in particular 'M' (month) and 'm' (minute).
    const unit = moment.normalizeUnits((match[4] ?? 'ms') as moment.unitOfTime.Base);
    if (!Number.isFinite(amount) || !unit) return;
    return { anchor: match[1].toLowerCase(), amount, unit };
}

export const isRelativeRangeEdge = (value: unknown) => parseRelativeTime(value) !== undefined;

const usesFullExtent = (start: unknown, end: unknown) => start === '' && typeof end === 'string';

/** A data change only affects the full extent or an edge anchored to the last row. */
export function usesDataTimeRange(range?: { start?: unknown; end?: unknown }) {
    return usesFullExtent(range?.start, range?.end) || parseRelativeTime(range?.start)?.anchor === 'last' || parseRelativeTime(range?.end)?.anchor === 'last';
}

export function defaultTimeBounds(max = Date.now()): Bounds {
    return { min: max - 3_600_000, max };
}

// Moment rounds fractional days and months. Keep whole calendar shifts, then
// use hours for the remaining day fraction (0.5d = 12h, even at a DST change).
function calendarOffset(base: number, amount: number, unit: 'day' | 'month') {
    const whole = Math.trunc(amount);
    const fraction = amount - whole;
    const start = moment(base).add(whole, unit).valueOf();
    const shifted = start + (base - Math.trunc(base));
    if (!fraction) return shifted;
    if (unit === 'day') return shifted + fraction * 86_400_000;
    // Always measure both month boundaries from the original date (e.g. March 31).
    const end = moment(base).add(whole + Math.sign(fraction), unit).valueOf();
    return shifted + (end - start) * Math.abs(fraction);
}

function applyOffset(base: number, amount: number, unit: string) {
    if (!amount) return base;
    switch (unit) {
        case 'millisecond': return base + amount;
        case 'second': return base + amount * 1000;
        case 'minute': return base + amount * 60_000;
        case 'hour': return base + amount * 3_600_000;
        case 'day': return calendarOffset(base, amount, 'day');
        case 'week':
        case 'isoWeek': return calendarOffset(base, amount * 7, 'day');
        case 'month': return calendarOffset(base, amount, 'month');
        case 'quarter': return calendarOffset(base, amount * 3, 'month');
        case 'year': return calendarOffset(base, amount * 12, 'month');
    }
}

// Legacy Moment components use a zero-based month. Do not let missing
// years or an empty input silently select today's date.
function legacyMilliseconds(value: object) {
    if (value instanceof Date || moment.isMoment(value)) {
        const ms = value.valueOf();
        return Number.isFinite(ms) ? ms : undefined;
    }
    let parts: number[];
    if (Array.isArray(value)) {
        if (!value.length || value.length > 7 || !Array.from(value).every(Number.isInteger)) return;
        parts = value;
    } else {
        const units = ['year', 'month', 'date', 'hour', 'minute', 'second', 'millisecond'];
        const seen = new Set<number>();
        parts = [0, 0, 1, 0, 0, 0, 0];
        for (const [key, component] of Object.entries(value)) {
            const unit = moment.normalizeUnits(key as moment.unitOfTime.Base);
            const index = units.indexOf(unit === 'day' ? 'date' : unit);
            if (index < 0 || !Number.isInteger(component) || (seen.has(index) && parts[index] !== component)) return;
            seen.add(index);
            parts[index] = component;
        }
        if (!seen.has(0)) return;
    }
    const ms = moment(parts).valueOf();
    return Number.isFinite(ms) ? ms : undefined;
}

export function absoluteTimeMilliseconds(value: unknown): number | undefined {
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
    if (value && typeof value === 'object') return legacyMilliseconds(value);
    if (typeof value !== 'string' || !value.trim()) return;
    // Bare digits have always meant milliseconds here, even four-digit values.
    const milliseconds = parseEpochMilliseconds(value) ?? parseDistanceValue(value);
    if (milliseconds !== null) return milliseconds;
    const date = moment(value.trim(), [moment.ISO_8601, 'YYYY/MM/DD'], true);
    return date.isValid() ? date.valueOf() : undefined;
}

// Standalone inputs have no data source and historically fall back to now for 'last'.
export function resolveDashboardTime(value: unknown, now: number, last = now): number | undefined {
    const relative = parseRelativeTime(value);
    if (!relative) return absoluteTimeMilliseconds(value);
    const result = applyOffset(relative.anchor === 'last' ? last : now, relative.amount, relative.unit);
    return Number.isFinite(result) ? result : undefined;
}

/** Legacy callers pass a reference in nanoseconds and expect milliseconds. */
export const subtractTime = (aTime: number, aSubtract: string) => {
    const base = aTime / 1_000_000;
    const relative = parseRelativeTime(aSubtract.startsWith('-') ? 'last' + aSubtract : aSubtract);
    return relative ? applyOffset(base, relative.amount, relative.unit) ?? base : base;
};

export const timeMinMaxConverter = (aStart: string | number, aEnd: string | number, aSvrRes?: Bounds, now = Date.now()): Bounds | undefined => {
    // Before the read completes only fixed dates and the wall clock are known.
    if (!aSvrRes && usesDataTimeRange({ start: aStart, end: aEnd })) return;
    if (usesFullExtent(aStart, aEnd)) return aSvrRes;
    const min = resolveDashboardTime(aStart, now, aSvrRes?.max);
    const max = resolveDashboardTime(aEnd, now, aSvrRes?.max);
    return min !== undefined && max !== undefined ? { min, max } : undefined;
};
