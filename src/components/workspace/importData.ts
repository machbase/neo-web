import Papa from 'papaparse';
import { parseArrayJsonLosslessly } from '@/utils/arrayValue';
import { sqlIdentifier, sqlIdentifierPath } from '@/utils/queryText';
import type { Column } from './catalog';

export const FILE_LIMIT = 8 * 1024 * 1024;
export type Records = { fields: string[]; rows: string[][]; issues: Record<number, string> };
export type Mapping = { name: string; type: string; index: number; required: boolean; size?: number };
export type Unit = 's' | 'ms' | 'us' | 'ns' | 'iso';
export type InputValue = string | number | bigint | null;
export type Validated = { number: number; source: string[]; values: InputValue[]; error?: string };
export type Mode = 'TAG' | 'LOG' | 'existing';
const intRanges: Record<string, [bigint, bigint]> = {
    SHORT: [-32768n, 32767n],
    USHORT: [0n, 65535n],
    INTEGER: [-2147483648n, 2147483647n],
    UINTEGER: [0n, 4294967295n],
    LONG: [-9223372036854775808n, 9223372036854775807n],
};
const multipliers = { s: 1000000000n, ms: 1000000n, us: 1000n, ns: 1n };
const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/i;

export function parseFile(text: string, name: string, header = true, delimiter = ''): Records {
    const issues: Record<number, string> = {};
    let fields: string[], rows: string[][];
    if (/\.(json|jsonl|ndjson)$/i.test(name)) {
        const doc = /\.json$/i.test(name)
            ? parseArrayJsonLosslessly(text)
            : text
                  .trim()
                  .split(/\r?\n/)
                  .filter((s) => s.trim())
                  .map(parseArrayJsonLosslessly);
        const objects = Array.isArray(doc) ? doc : [doc];
        if (!objects.length || objects.some((item) => !item || typeof item !== 'object' || Array.isArray(item)))
            throw new Error('Expected an object, an array of records or JSON Lines.');
        fields = [...new Set(objects.flatMap((item) => Object.keys(item)))];
        if (fields.length > 256 || fields.length * objects.length > 1000000)
            throw new Error('Use up to 256 fields and one million cells.');
        rows = objects.map((item) =>
            fields.map((k) =>
                !Object.prototype.hasOwnProperty.call(item, k) || item[k] == null
                    ? ''
                    : typeof item[k] === 'object'
                      ? JSON.stringify(item[k])
                      : String(item[k]),
            ),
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
const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const timeName = /^(time|date|timestamp|ts|datetime|시각|시간)([_-]?(s|ms|us|ns))?$/i;
const tagName = /^(name|tag|tag_?name|sensor|sensor_id|태그)$/i;
const valName = /^(value|val|reading|measurement|측정값)$/i;
export function suggestedMode(data: Records): Mode {
    return data.fields.some((f) => tagName.test(f)) && data.fields.some((f) => timeName.test(f)) && data.fields.length >= 3
        ? 'TAG'
        : 'LOG';
}
export function suggestedUnit(v: string): Unit {
    if (!/^\d+$/.test(v?.trim())) return 'iso';
    const len = v.trim().length;
    return len <= 10 ? 's' : len <= 13 ? 'ms' : len <= 16 ? 'us' : 'ns';
}
export function mappings(data: Records, mode: Mode, existing: Column[]): Mapping[] {
    const { fields, rows } = data;
    const find = (rx: RegExp, fallback: number) =>
        fields.some((f) => rx.test(f)) ? fields.findIndex((f) => rx.test(f)) : fallback;
    if (mode === 'TAG') {
        const tag = find(tagName, 0);
        const time = find(timeName, 1);
        const value = find(
            valName,
            fields.findIndex((_, i) => i !== tag && i !== time),
        );
        return [
            { name: 'NAME', type: 'VARCHAR', index: tag, required: true, size: 100 },
            { name: 'TIME', type: 'DATETIME', index: time, required: true },
            { name: 'VALUE', type: 'DOUBLE', index: value, required: true },
        ];
    }
    if (mode === 'existing')
        return existing
            .filter((c) => !c.auto && !c.desc.startsWith('meta'))
            .map((c) => ({
                name: c.name,
                type: c.type,
                required: c.pk || c.required || c.desc === 'base time',
                index: fields.findIndex((f) => f.toUpperCase() === c.name.toUpperCase()),
                size: c.size,
            }));
    return fields.map((field, index) => {
        const samples = rows
            .slice(0, 50)
            .map((r) => r[index]?.trim())
            .filter(Boolean);
        const type = timeName.test(field)
            ? 'DATETIME'
            : samples.length && samples.every((v) => numeric.test(v))
              ? samples.every((v) => /^[+-]?\d+$/.test(v))
                  ? 'LONG'
                  : 'DOUBLE'
              : 'VARCHAR';
        return {
            name: field
                .toUpperCase()
                .replace(/[^A-Z0-9_]/g, '_')
                .replace(/^(?=\d)/, 'C_'),
            type,
            index,
            required: false,
            size: 1024,
        };
    });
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
    if (!v) {
        if (m.required) throw new Error('required value is missing');
        return m.type === 'VARCHAR' && raw ? raw : null;
    }
    if (m.type === 'DATETIME') return epochNanos(v, unit, zone);
    if (m.type in intRanges) {
        if (!/^[+-]?\d{1,20}$/.test(v)) throw new Error('invalid integer');
        const n = BigInt(v),
            [min, max] = intRanges[m.type];
        if (n < min || n > max) throw new Error('integer is outside ' + m.type + ' range');
        return n;
    }
    if (['DOUBLE', 'FLOAT'].includes(m.type)) {
        if (!numeric.test(v) || !Number.isFinite(Number(v))) throw new Error('invalid numeric value');
        return Number(v);
    }
    if (m.type === 'VARCHAR' && m.size && new TextEncoder().encode(raw).length > m.size)
        throw new Error('value exceeds ' + m.size + ' bytes');
    if (m.type === 'JSON') JSON.parse(raw);
    return raw;
}
export function validateInput(data: Records, fields: Mapping[], unit: Unit, zone: 'local' | 'utc'): Validated[] {
    return data.rows.map((source, i) => {
        const item: Validated = { number: i + 1, source, values: [], error: data.issues[i] };
        if (!item.error)
            for (const m of fields) {
                if (m.index < 0) continue;
                try {
                    item.values.push(convert(source[m.index], m, unit, zone));
                } catch (e) {
                    item.error = m.name + ' · ' + (e instanceof Error ? e.message : String(e));
                    break;
                }
            }
        return item;
    });
}
export function createSQL(name: string, mode: Mode, fields: Mapping[]) {
    if (mode === 'existing') return '';
    const visible = fields.filter((m) => m.index >= 0);
    const cols = visible.map(
        (m) =>
            sqlIdentifier(m.name) +
            ' ' +
            m.type +
            (m.type === 'VARCHAR' ? '(' + m.size + ')' : '') +
            (mode === 'TAG' ? { NAME: ' PRIMARY KEY', TIME: ' BASETIME', VALUE: ' SUMMARIZED' }[m.name] || '' : ''),
    );
    return 'CREATE ' + mode + ' TABLE ' + sqlIdentifierPath(name) + ' (\n  ' + cols.join(',\n  ') + '\n)';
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
