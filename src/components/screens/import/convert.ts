import { isInstant, isLocalTime, type StageColumn } from '@/api/repository/stages';
import { detectTimeFormat, inRange, mostly, parseTime, type TimeFormat } from './importTime';
import { count, type Words } from './text';

// A file's text as the values of a table's columns (#1610). The engine cuts a long text at its size, in the middle of a
// character, and wraps a number that is too large for its type, without a word: both are found here, before loading.

export interface TargetColumn {
    name: string;
    /** As in DDL, without a size: VARCHAR, DATETIME, DOUBLE. */
    type: string;
    /** VARCHAR: bytes; DECIMAL: all digits. */
    size?: number;
    scale?: number;
    /** What the column is for, when a row cannot be saved without it. */
    needed?: Needed;
}
export type Needed = 'tag' | 'key' | 'time' | 'distance' | 'value';
export const NEEDED: Readonly<Record<Needed, Exclude<Words, string>>> = {
    tag: (t) => t('workspace.import.needed.tag.label'),
    key: (t) => t('workspace.import.needed.key.label'),
    time: (t) => t('workspace.import.needed.time.label'),
    distance: (t) => t('workspace.import.needed.distance.label'),
    value: (t) => t('workspace.import.needed.value.label'),
};
export interface TimeReading {
    format: TimeFormat;
    zone: string;
    /** A Unix unit these times do not tell, nor the user: it is another column's, another file's or that of the last time. */
    borrowed?: boolean;
}
/** Epoch nanoseconds. A number is a time in any unit: in one that is borrowed, only if it gives a likely one. */
export const readTime = (aText: string, { format, zone, borrowed }: TimeReading): string | undefined => {
    const sNs = parseTime(aText, format, zone);
    return borrowed && !inRange(sNs) ? undefined : sNs;
};

export type Converted = { value: string | null } | { reason: Words };

/** The largest and the smallest a type holds. The next one on is how the engine writes NULL. */
const WHOLE: Readonly<Record<string, readonly [bigint, bigint]>> = {
    SHORT: [-32767n, 32767n],
    USHORT: [0n, 65534n],
    INTEGER: [-2147483647n, 2147483647n],
    UINTEGER: [0n, 4294967294n],
    LONG: [-9223372036854775807n, 9223372036854775807n],
    ULONG: [0n, 18446744073709551614n],
};
const FLOAT_MAX = 3.4028234663852886e38;
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const MAX_JSON = 32767;

const outOfRange = (type: string): Converted => ({ reason: (t) => t('workspace.import.problem.range.error', { type }) });
const tooLong = (aBytes: number): Converted => ({ reason: (t) => t('workspace.import.problem.long.error', { count: aBytes, countText: count(aBytes) }) });

/** Bytes in UTF-8, as the engine counts a VARCHAR's size. */
export const byteLength = (aText: string): number => {
    let sBytes = aText.length;
    for (let i = 0; i < aText.length; i++) {
        const c = aText.charCodeAt(i);
        // a surrogate pair is 4 bytes, two for each of its halves
        if (c > 0x7f) sBytes += c > 0x7ff && (c < 0xd800 || c > 0xdfff) ? 2 : 1;
    }
    return sBytes;
};

export const isWholeType = (aType: string) => aType in WHOLE;
export const isNumberType = (aType: string) => isWholeType(aType) || ['FLOAT', 'DOUBLE', 'DECIMAL'].includes(aType);
/** Types a file's text can be written to. */
export const isLoadable = (aType: string) => isNumberType(aType) || ['VARCHAR', 'TEXT', 'DATETIME', 'JSON', 'IPV4', 'IPV6'].includes(aType);

export const convert = (aText: string, { type, size, scale = 0, needed }: TargetColumn, aTime: TimeReading): Converted => {
    const sText = aText.trim();
    if (!sText) return needed ? { reason: (t) => t('workspace.import.problem.empty.error', { role: NEEDED[needed](t) }) } : { value: null };
    if (type === 'DATETIME') {
        const value = readTime(sText, aTime);
        return value === undefined ? { reason: (t) => t('workspace.import.problem.time.error') } : { value };
    }
    if (isWholeType(type)) {
        // a spreadsheet writes 5 as 5.0
        const sWhole = /^([+-]?\d+)(?:\.0*)?$/.exec(sText)?.[1];
        if (!sWhole)
            return { reason: NUMBER.test(sText) ? (t) => t('workspace.import.problem.whole.error') : (t) => t('workspace.import.problem.number.error') };
        const sNumber = BigInt(sWhole);
        return sNumber < WHOLE[type][0] || sNumber > WHOLE[type][1] ? outOfRange(type) : { value: String(sNumber) };
    }
    if (isNumberType(type)) {
        if (!NUMBER.test(sText)) return { reason: (t) => t('workspace.import.problem.number.error') };
        const sSize = Math.abs(Number(sText));
        if (sSize > (type === 'FLOAT' ? FLOAT_MAX : Number.MAX_VALUE) || (type === 'DECIMAL' && size && sSize >= 10 ** (size - scale))) return outOfRange(type);
        return { value: sText };
    }
    if (type === 'JSON') {
        try {
            JSON.parse(sText);
        } catch {
            return { reason: (t) => t('workspace.import.problem.json.error') };
        }
        return byteLength(sText) > MAX_JSON ? tooLong(MAX_JSON) : { value: sText };
    }
    if (type === 'VARCHAR' && size && byteLength(aText) > size) return tooLong(size);
    return { value: aText };
};

// ---------- what a file's column holds ----------

export interface SourceColumn {
    name: string;
    /** Told from the first rows. */
    type: 'DATETIME' | 'LONG' | 'DOUBLE' | 'JSON' | 'VARCHAR';
    timeFormat?: TimeFormat;
    /** The format its values would be times in, whatever its name is. */
    told?: TimeFormat;
    /** For a file with types of its own: whether its times are moments, or what a clock showed in some zone. */
    clock?: 'utc' | 'local';
    /** The first value that is not empty. */
    sample: string;
    /** The most bytes a value has, in all the files. */
    bytes: number;
}

const isJson = (aText: string) => {
    if (!/^\s*[[{]/.test(aText)) return false;
    try {
        return typeof JSON.parse(aText) === 'object';
    } catch {
        return false;
    }
};

export const describeColumns = (aNames: readonly string[], aRows: readonly (readonly string[])[], aBytes: readonly number[] = []): SourceColumn[] =>
    aNames.map((name, i) => {
        const sValues = aRows.map((aRow) => aRow[i] ?? '').filter((aCell) => aCell.trim());
        const timeFormat = detectTimeFormat(name, sValues);
        const told = timeFormat ?? detectTimeFormat('time', sValues);
        const isNumber = (aCell: string) => NUMBER.test(aCell.trim());
        // 007 is a code: as a number it would lose its zeros
        const sNumbers = mostly(sValues, isNumber) && !sValues.some((aCell) => /^\s*[+-]?0\d/.test(aCell));
        const isWhole = (aCell: string) => !aCell.includes('.') && 'value' in convert(aCell, { name, type: 'LONG' }, { format: 'iso', zone: 'UTC' });
        const type = timeFormat
            ? 'DATETIME'
            : sNumbers
              ? sValues.filter(isNumber).every(isWhole)
                  ? 'LONG'
                  : 'DOUBLE'
              : mostly(sValues, isJson)
                ? 'JSON'
                : 'VARCHAR';
        return { name, type, timeFormat, told, sample: sValues[0] ?? '', bytes: aBytes[i] ?? 0 };
    });

export const HAS_OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/i;
/** A time that names no zone. */
const isClock = (aText: string, aFormat: TimeFormat) => !HAS_OFFSET.test(aText.trim()) && parseTime(aText, aFormat, 'UTC') !== undefined;

/** The columns of a file with types of its own (Parquet), by what it says they are. No zone or format is asked for what it knows. */
export const describeFields = (aFields: readonly StageColumn[], aRows: readonly (readonly string[])[], aBytes?: readonly number[]): SourceColumn[] =>
    describeColumns(
        aFields.map(({ name }) => name),
        aRows,
        aBytes,
    ).map((aGuess, i) => {
        const sField = aFields[i];
        if (isInstant(sField)) return { ...aGuess, type: 'DATETIME', timeFormat: 'iso', clock: 'utc' };
        if (isLocalTime(sField) || /^date$/i.test(sField.type)) return { ...aGuess, type: 'DATETIME', timeFormat: 'iso', clock: 'local' };
        // Unix time, or a time kept as text: as in a file without types
        if (aGuess.type === 'DATETIME')
            return {
                ...aGuess,
                clock:
                    aGuess.timeFormat === 'iso' || aGuess.timeFormat === 'compact'
                        ? aRows.some((aRow) => isClock(aRow[i] ?? '', aGuess.timeFormat!))
                            ? 'local'
                            : 'utc'
                        : undefined,
            };
        if (/int/i.test(sField.type)) {
            const sValues = aRows.map((aRow) => aRow[i] ?? '');
            return { ...aGuess, type: 'LONG', timeFormat: detectTimeFormat('time', sValues) };
        }
        if (/^(double|float|decimal)/i.test(sField.type)) return { ...aGuess, type: 'DOUBLE' };
        // 1 and 007 are text here: the file says so
        return { ...aGuess, type: aGuess.type === 'JSON' ? 'JSON' : 'VARCHAR' };
    });
