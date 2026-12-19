import Papa from 'papaparse';
import { parseArrayJsonLosslessly } from '@/utils/arrayValue';
import { CONSTANT, bytes, numeric, mappedColumns, type Mapping } from './importSchema';
export { createSQL, mappings, suggestedMode, suggestedUnit, type Mapping, type Mode } from './importSchema';

export const FILE_LIMIT = 8 * 1024 * 1024;
export type Records = { fields: string[]; rows: string[][]; issues: Record<number, string> };
export type Unit = 's' | 'ms' | 'us' | 'ns' | 'iso';
export type InputValue = string | number | bigint | null;
export type Validated = { number: number; source: string[]; values: InputValue[]; error?: string };
const intRanges: Record<string, [bigint, bigint]> = {
    SHORT: [-32767n, 32767n],
    USHORT: [0n, 65534n],
    INTEGER: [-2147483647n, 2147483647n],
    UINTEGER: [0n, 4294967294n],
    LONG: [-9223372036854775807n, 9223372036854775807n],
    ULONG: [0n, 18446744073709551614n],
};
const multipliers = { s: 1000000000n, ms: 1000000n, us: 1000n, ns: 1n };
const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/i;

// Preserve number tokens in nested JSON and numeric arrays as well as in
// top-level timestamp fields. JSON.parse supplies the original token kinds.
function nestedText(actual: unknown, exact: unknown): string {
    if (typeof actual === 'number') return String(exact);
    if (Array.isArray(actual)) return '[' + actual.map((v, i) => nestedText(v, (exact as unknown[])[i])).join(',') + ']';
    if (actual && typeof actual === 'object')
        return (
            '{' +
            Object.entries(actual)
                .map(([k, v]) => JSON.stringify(k) + ':' + nestedText(v, (exact as Record<string, unknown>)[k]))
                .join(',') +
            '}'
        );
    return JSON.stringify(actual);
}
function parseDocument(text: string) {
    const doc = parseArrayJsonLosslessly(text);
    const rows = Array.isArray(doc) ? doc : [doc];
    let typed: Record<string, unknown>[] | undefined;
    for (const [i, row] of rows.entries()) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        for (const [key, value] of Object.entries(row)) {
            if (value === null || typeof value !== 'object') continue;
            if (!typed) {
                const decoded = JSON.parse(text);
                typed = Array.isArray(decoded) ? decoded : [decoded];
            }
            row[key] = nestedText(typed[i][key], value);
        }
    }
    return doc;
}
export function parseFile(text: string, name: string, header = true, delimiter = ''): Records {
    const issues: Record<number, string> = {};
    let fields: string[], rows: string[][];
    if (/\.(json|jsonl|ndjson)$/i.test(name)) {
        const doc = /\.json$/i.test(name)
            ? parseDocument(text)
            : text
                  .trim()
                  .split(/\r?\n/)
                  .filter((s) => s.trim())
                  .map(parseDocument);
        const objects = Array.isArray(doc) ? doc : [doc];
        if (!objects.length || objects.some((item) => !item || typeof item !== 'object' || Array.isArray(item)))
            throw new Error('Expected an object, an array of records or JSON Lines.');
        fields = [...new Set(objects.flatMap((item) => Object.keys(item)))];
        if (fields.length > 256 || fields.length * objects.length > 1000000)
            throw new Error('Use up to 256 fields and one million cells.');
        rows = objects.map((item) =>
            fields.map((k) => (!Object.prototype.hasOwnProperty.call(item, k) || item[k] == null ? '' : String(item[k]))),
        );
    } else {
        const result = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy', delimiter });
        rows = result.data;
        fields = header ? (rows.shift() || []).map((s) => s.trim()) : (rows[0] || []).map((_, i) => 'COL_' + (i + 1));
        for (const e of result.errors) {
            if (e.code === 'UndetectableDelimiter' && fields.length === 1) continue;
            if (e.row == null || e.row < Number(header)) throw new Error(e.message);
            issues[e.row - Number(header)] = e.message;
        }
    }
    if (!fields.length || !rows.length) throw new Error('No data rows. Check the header and delimiter.');
    if (fields.length > 256 || rows.length > 50000 || fields.length * rows.length > 1000000)
        throw new Error('Use up to 50,000 records, 256 fields and one million cells per file.');
    if (fields.some((f) => !f.trim()) || new Set(fields.map((f) => f.toUpperCase())).size !== fields.length)
        throw new Error('Every column must have a distinct, non-empty name.');
    rows.forEach((row, i) => {
        if (row.length !== fields.length) issues[i] = 'Expected ' + fields.length + ' fields, got ' + row.length;
    });
    return { fields, rows, issues };
}
export function epochNanos(value: string, unit: Unit, zone: 'local' | 'utc'): bigint {
    const raw = value.trim();
    let ns: bigint;
    if (unit === 'iso') {
        const parts = iso.exec(raw);
        if (!parts) throw new Error('expected YYYY-MM-DD HH:mm:ss or ISO time');
        const [, y, m, d, h = '00', min = '00', s = '00', frac = '', offset] = parts;
        const stamp = y + '-' + m + '-' + d + 'T' + h + ':' + min + ':' + s;
        const ms = Date.parse(stamp + (offset || (zone === 'utc' ? 'Z' : '')));
        if (!Number.isFinite(ms) || Number(h) > 23 || Number(d) > new Date(Date.UTC(Number(y), Number(m), 0)).getUTCDate())
            throw new Error('invalid calendar date or time');
        ns = BigInt(ms) * 1000000n + BigInt(frac.padEnd(9, '0'));
    } else {
        if (!/^\d{1,19}$/.test(raw)) throw new Error('expected an integer epoch in ' + unit);
        ns = BigInt(raw) * multipliers[unit];
    }
    if (ns < 0n || ns > 9223372036854775807n) throw new Error('timestamp is out of range');
    return ns;
}
export function convert(raw: string, m: Mapping, unit: Unit, zone: 'local' | 'utc'): InputValue {
    const v = raw.trim();
    if (m.type === 'VARCHAR' && m.size && bytes(raw) > m.size) throw new Error('value exceeds ' + m.size + ' bytes');
    if (!v) {
        if (m.required) throw new Error('required value is missing');
        return m.type === 'VARCHAR' && raw ? raw : null;
    }
    if (m.type === 'DATETIME') return epochNanos(v, unit, zone);
    if (m.type === 'BOOLEAN') {
        if (!/^(?:0|1|true|false)$/i.test(v)) throw new Error('expected true, false, 1 or 0');
        return /^(?:true|1)$/i.test(v) ? 'true' : 'false';
    }
    if (m.type === 'DATE' || m.type === 'TIME' || m.type === 'TIMESTAMP WITHOUT TIME ZONE') {
        const date = /^(\d{4})-(\d\d)-(\d\d)$/;
        const clock = /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?$/;
        const parts = m.type === 'TIME' ? ['', v] : v.split(/[ T]/);
        if (m.type !== 'TIME') {
            const match = date.exec(parts[0]);
            const d = new Date(parts[0] + 'T00:00:00Z');
            if (!match || !Number.isFinite(d.valueOf()) || d.toISOString().slice(0, 10) !== parts[0])
                throw new Error('expected a calendar date YYYY-MM-DD');
        }
        if (m.type === 'DATE' ? parts.length !== 1 : parts.length !== 2 || !clock.test(parts[1]))
            throw new Error('expected ' + m.type + ' with no time zone');
        return v.replace('T', ' ');
    }
    if (m.type in intRanges) {
        if (!/^[+-]?\d{1,20}$/.test(v)) throw new Error('invalid integer');
        const n = BigInt(v),
            [min, max] = intRanges[m.type];
        if (n < min || n > max) throw new Error('integer is outside ' + m.type + ' range');
        if (m.role === 'distance' && (n < 0n || n > intRanges.LONG[1]))
            throw new Error('distance is outside the supported axis range');
        // JSON numbers above MaxInt64 are decoded as float64 on the server.
        if (m.type === 'ULONG' && n > intRanges.LONG[1]) return String(n);
        return n;
    }
    if (['DOUBLE', 'FLOAT'].includes(m.type)) {
        if (!numeric.test(v) || !Number.isFinite(Number(v))) throw new Error('invalid numeric value');
        const n = Number(v);
        if (m.role === 'distance' && n < 0) throw new Error('distance must be non-negative');
        if (
            (m.type === 'FLOAT' && (!Number.isFinite(Math.fround(n)) || Math.fround(n) === 3.4028234663852886e38)) ||
            (m.type === 'DOUBLE' && n === Number.MAX_VALUE)
        )
            throw new Error('number is outside ' + m.type + ' range');
        return n;
    }
    if (m.type === 'JSON') {
        JSON.parse(raw);
        if (bytes(raw) > 32768) throw new Error('JSON exceeds 32,768 bytes');
    }
    if (m.type === 'DECIMAL') {
        const parts = /^[+-]?(\d*)(?:\.(\d*))?$/.exec(v);
        if (!parts || !(parts[1] || parts[2])) throw new Error('expected a decimal number');
        const scale = m.scale ?? 0;
        if (
            (parts[2] || '').replace(/0+$/, '').length > scale ||
            parts[1].replace(/^0+/, '').length > (m.precision ?? 65) - scale
        )
            throw new Error('value exceeds DECIMAL(' + m.precision + ',' + scale + ')');
        return v;
    }
    if (m.type.endsWith('[]')) {
        const elements = parseArrayJsonLosslessly(v);
        if (!Array.isArray(elements) || !elements.length || elements.length > (m.size || 65536) || v.includes('"'))
            throw new Error('expected a JSON array of 1–' + m.size + ' numbers or nulls');
        for (const element of elements) {
            if (element === null) continue;
            if (typeof element !== 'string') throw new Error('expected a one-dimensional numeric array');
            convert(element, { ...m, type: m.type.slice(0, -2) }, unit, zone);
        }
        return v;
    }
    if (m.type === 'BINARY') {
        let data: string;
        try {
            data = /^0x(?:[0-9a-f]{2})+$/i.test(v)
                ? v.slice(2).replace(/../g, (pair) => String.fromCharCode(parseInt(pair, 16)))
                : atob(v);
        } catch {
            throw new Error('expected Base64 or a 0x-prefixed hex value');
        }
        if (m.size && data.length > m.size) throw new Error('binary value exceeds ' + m.size + ' bytes');
        return btoa(data);
    }
    if (m.type === 'IPV4') {
        if (v.split('.').length !== 4 || v.split('.').some((x) => !/^\d{1,3}$/.test(x) || Number(x) > 255))
            throw new Error('invalid IPv4 address');
        return v;
    }
    if (m.type === 'IPV6') {
        if (!/^[0-9a-f:.]+$/i.test(v)) throw new Error('invalid IPv6 address');
        try {
            new URL('http://[' + v + ']/');
        } catch {
            throw new Error('invalid IPv6 address');
        }
        return v;
    }
    return raw;
}
export function validateInput(data: Records, fields: Mapping[], unit: Unit, zone: 'local' | 'utc'): Validated[] {
    const ordered = mappedColumns(fields);
    const keys = ordered.flatMap((field, index) => (field.role === 'key' ? [index] : []));
    const seen = new Map<string, number>();
    return data.rows.map((source, i) => {
        const item: Validated = { number: i + 1, source, values: [], error: data.issues[i] };
        if (!item.error)
            for (const m of ordered) {
                try {
                    item.values.push(
                        convert(m.index === CONSTANT ? m.fixed || '' : source[m.index], m, m.unit || unit, zone),
                    );
                } catch (e) {
                    item.error = m.name + ' · ' + (e instanceof Error ? e.message : String(e));
                    break;
                }
            }
        if (!item.error && keys.length) {
            const tuple = JSON.stringify(keys.map((k) => String(item.values[k])));
            const previous = seen.get(tuple);
            if (previous !== undefined) item.error = 'Duplicate primary key · first used in record ' + previous;
            else seen.set(tuple, item.number);
        }
        return item;
    });
}
// JSON.stringify cannot carry a 19-digit timestamp through a JavaScript Number.
// Emit integer tokens directly; quote every other value with the JSON encoder.
export function batchBody(table: string[], fields: string[], rows: Validated[]) {
    const records = rows.map(
        (row) => '[' + row.values.map((v) => (typeof v === 'bigint' ? String(v) : JSON.stringify(v))).join(',') + ']',
    );
    return (
        '{"table":' + JSON.stringify(table) + ',"fields":' + JSON.stringify(fields) + ',"rows":[' + records.join(',') + ']}'
    );
}
