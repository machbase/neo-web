// Exact decimal arithmetic for lossless SQL numbers (string or number) so small
// floats (e.g. 4e-7), large 64-bit integers, and differences (1 - 1.0000004)
// never pick up IEEE-754 display tails or 6-digit server rounding artifacts.
export type Decimal = { units: bigint; places: number };

const ZERO: Decimal = { units: 0n, places: 0 };

function parseDecimal(value: unknown): Decimal | undefined {
    if (value == null) return undefined;
    const text = String(value).trim();
    if (!text) return undefined;
    const num = Number(text);
    if (!Number.isFinite(num)) return undefined;
    if (num === 0) return ZERO;
    if (/^0[xob]/i.test(text)) return { units: BigInt(text), places: 0 };
    const [mantissa, exponent = '0'] = text.split(/[eE]/);
    const [whole, fraction = ''] = mantissa.split('.');
    if (!/^[+-]?\d+$/.test(whole + fraction)) return undefined;
    const exp = Number(exponent);
    if (!Number.isSafeInteger(exp)) return undefined;
    return { units: BigInt(whole + fraction), places: fraction.length - exp };
}

function scaled(value: Decimal, places: number): bigint {
    return value.units * 10n ** BigInt(places - value.places);
}

function formatDecimal({ units, places }: Decimal): string {
    if (units === 0n) return '0';
    const negative = units < 0n;
    const abs = negative ? -units : units;
    if (places <= 0) {
        return (negative ? '-' : '') + abs.toString() + '0'.repeat(-places);
    }
    const raw = abs.toString().padStart(places + 1, '0');
    const whole = raw.slice(0, raw.length - places);
    const fraction = raw.slice(raw.length - places).replace(/0+$/, '');
    return (negative ? '-' : '') + (fraction ? `${whole}.${fraction}` : whole);
}

/** Exact decimal difference `a - b` without binary floating-point tails. */
export function decimalDifference(a: unknown, b: unknown): Decimal {
    const left = parseDecimal(a) ?? ZERO;
    const right = parseDecimal(b) ?? ZERO;
    const places = Math.max(0, left.places, right.places);
    return { units: scaled(left, places) - scaled(right, places), places };
}

/** Compares absolute magnitudes `|aLeft|` vs `|aRight|` using exact BigInt scaling. Returns >0, 0, or <0. */
export function compareDecimalMagnitude(aLeft: unknown, aRight: unknown): number {
    const left = parseDecimal(aLeft);
    const right = parseDecimal(aRight);
    if (!left && !right) return 0;
    if (!left) return -1;
    if (!right) return 1;
    const places = Math.max(0, left.places, right.places);
    const leftScaled = scaled(left, places);
    const rightScaled = scaled(right, places);
    const absLeft = leftScaled < 0n ? -leftScaled : leftScaled;
    const absRight = rightScaled < 0n ? -rightScaled : rightScaled;
    return absLeft > absRight ? 1 : absLeft < absRight ? -1 : 0;
}

/** Exact decimal text for a raw SQL number or JS number; returns undefined for non-finite/null. */
export function exactNumberText(value: unknown): string | undefined {
    const parsed = parseDecimal(value);
    return parsed ? formatDecimal(parsed) : undefined;
}

/**
 * Exact difference `a - b` as a clean decimal string (no scientific notation, no trailing
 * IEEE-754 noise like -0.00000039999999999995595).
 */
export function exactDifferenceText(a: unknown, b: unknown): string | undefined {
    if (parseDecimal(a) === undefined || parseDecimal(b) === undefined) return undefined;
    return formatDecimal(decimalDifference(a, b));
}

/** Formats a decimal string with thousands separators on the integer part while keeping every fractional digit. */
export function formatDecimalText(aText: string, aSigned = false): string {
    const trimmed = aText.trim();
    if (!trimmed) return '–';
    const negative = trimmed.startsWith('-');
    const unsigned = negative || trimmed.startsWith('+') ? trimmed.slice(1) : trimmed;
    const [whole, fraction] = unsigned.split('.');
    if (!/^\d+$/.test(whole)) return trimmed;
    const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const isZero = /^0+$/.test(whole) && (!fraction || /^0+$/.test(fraction));
    const sign = isZero ? '' : negative ? '−' : aSigned ? '+' : '';
    return `${sign}${grouped}${fraction ? `.${fraction}` : ''}`;
}

/** Keep integral results as strings; return exact number only when JS Number preserves the decimal. */
export function decimalValue({ units, places }: Decimal, count = 1): string | number {
    const scale = 10n ** BigInt(places);
    const divisor = scale * BigInt(count);
    if (units % divisor === 0n) return String(units / divisor);

    const magnitude = units < 0n ? -units : units;
    const whole = (units < 0n ? '-' : '') + String(magnitude / divisor);
    let rest = magnitude % divisor;
    let fraction = '';
    while (rest && fraction.length < places + 52) {
        rest *= 10n;
        fraction += String(rest / divisor);
        rest %= divisor;
    }
    const text = whole + '.' + fraction;
    const number = Number(text);
    if (rest) {
        if (magnitude <= BigInt(Number.MAX_SAFE_INTEGER) * scale) return number;
        return whole + '.' + fraction.slice(0, places + 16) + '…';
    }
    if (!Number.isFinite(number)) return text;
    const printed = parseDecimal(number);
    if (!printed) return text;
    const precision = Math.max(places, printed.places);
    return scaled(printed, precision) * BigInt(count) === scaled({ units, places }, precision) ? number : text;
}
