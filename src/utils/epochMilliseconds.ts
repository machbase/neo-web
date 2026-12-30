import { parseDistanceValue } from './distanceRange';

/** A dashboard time window carries epoch milliseconds, including sub-millisecond precision. */
export function parseEpochMilliseconds(input: unknown): number | undefined {
    if (typeof input !== 'string') return undefined;
    const text = input.trim();
    if (!text.endsWith('ms')) return undefined;
    const value = parseDistanceValue(text.slice(0, -2));
    return value !== null && Math.abs(value) <= Number.MAX_SAFE_INTEGER ? value : undefined;
}
