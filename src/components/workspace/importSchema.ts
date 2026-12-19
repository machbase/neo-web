import { DB_NUMBER_TYPE } from '@/utils/constants';
import { sqlIdentifier, sqlIdentifierPath, sqlQuotedIdentifier } from '@/utils/queryText';
import type { Column } from './catalog';
import type { Records, Unit } from './importData';
import { columnDefinition } from './columnDefinition';

export const importKinds = ['TAG', 'LOG', 'VOLATILE', 'LOOKUP', 'TRANSACTION'] as const;
export type ImportKind = (typeof importKinds)[number];
export type Mode = ImportKind | 'existing';
export const isImportKind = (kind: string): kind is ImportKind => importKinds.some((k) => k === kind);
export const supportsKeys = (kind: Mode) => kind === 'LOOKUP' || kind === 'VOLATILE' || kind === 'TRANSACTION';
export type Role = 'tag' | 'time' | 'distance' | 'summary' | 'data' | 'key' | 'auto';
export type Mapping = {
    name: string;
    type: string;
    index: number;
    required: boolean;
    role: Role;
    size?: number;
    precision?: number;
    scale?: number;
    unit?: Unit;
    fixed?: string;
};
export const SKIP = -1;
export const CONSTANT = -2;
export const roleLabel: Record<Role, string> = {
    tag: 'Tag name',
    time: 'Base time',
    distance: 'Base distance',
    summary: 'Summarized',
    data: 'Data',
    key: 'Primary key',
    auto: 'Auto ID',
};
export const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const timeName =
    /^(?:time|date|timestamp|ts|datetime|measured_at|event_time|시각|시간|측정[_ ]?시각|측정[_ ]?시간|일시)(?:[_-]?(s|ms|us|ns))?$/i;
const distanceName = /^(distance|distance_m|distance_mm|odometer|position_m|거리)$/i;
const tagName =
    /^(?:name|tag|tag[_ ]?(?:name|id)|sensor(?:[_ ]?(?:id|name))?|device(?:[_ ]?(?:id|name))?|equipment[_ ]?id|태그(?:명)?|설비(?:명|번호|id)?|센서(?:명|id)?)$/i;
const valueName = /^(?:value|val|reading|measurement|측정값|값)$/i;
const idName = /(?:^|[_ ])(?:id|code|key|no|zip)$/i;
const keyTypes = [
    'VARCHAR',
    'DATETIME',
    ...DB_NUMBER_TYPE,
    'DECIMAL',
    'IPV4',
    'IPV6',
    'BOOLEAN',
    'DATE',
    'TIME',
    'TIMESTAMP WITHOUT TIME ZONE',
];
const volatileTypes = [...keyTypes, ...DB_NUMBER_TYPE.map((t) => t + '[]'), 'DECIMAL[]'];
const lookupTypes = [...volatileTypes, 'JSON'];
const tagTypes = [...lookupTypes, 'BINARY'];
const rowTypes = [...tagTypes, 'TEXT'];
export const canBeKey = (type: string) => keyTypes.includes(type);

export function typesFor(mode: Mode, role: Role) {
    if (role === 'auto') return ['LONG'];
    if (role === 'key') return keyTypes;
    if (role === 'tag') return ['VARCHAR'];
    if (role === 'time') return ['DATETIME'];
    if (role === 'distance') return ['DOUBLE', 'LONG', 'ULONG'];
    if (mode === 'VOLATILE') return volatileTypes;
    if (mode === 'LOOKUP') return lookupTypes;
    return mode === 'TAG' ? tagTypes : rowTypes;
}
export const canSummarize = (type: string) => DB_NUMBER_TYPE.includes(type) || type === 'DECIMAL' || type === 'JSON';
export const hasSize = (type: string, mode: Mode) =>
    type === 'VARCHAR' || (mode === 'TAG' && type === 'BINARY') || type.endsWith('[]');
const utf8 = new TextEncoder();
export const bytes = (s: string) => utf8.encode(s).length;
export const isMapped = (m: Mapping) => m.index !== SKIP;
export const firstSample = (data: Records, i: number) => (i < 0 ? '' : data.rows.find((row) => row[i]?.trim())?.[i] || '');
export function suggestedMode(data: Records): Mode {
    return data.fields.some((f) => tagName.test(f)) &&
        data.fields.some((f) => timeName.test(f) || distanceName.test(f)) &&
        data.fields.length >= 3
        ? 'TAG'
        : 'LOG';
}
export function suggestedUnit(v: string): Unit {
    if (!/^\d+$/.test(v?.trim())) return 'iso';
    const len = v.trim().length;
    return len <= 10 ? 's' : len <= 13 ? 'ms' : len <= 16 ? 'us' : 'ns';
}
export function fieldUnit(data: Records, index: number): Unit {
    const suffix = /[_-](ns|us|ms|s)$/i.exec(data.fields[index] || '')?.[1];
    return (suffix?.toLowerCase() as Unit) || suggestedUnit(firstSample(data, index));
}
function infer(data: Records, index: number, mode: Mode): Mapping {
    const field = data.fields[index];
    const values = data.rows
        .slice(0, 100)
        .map((row) => row[index]?.trim())
        .filter(Boolean);
    const numbers = values.filter((v) => numeric.test(v));
    let type = 'VARCHAR';
    if (timeName.test(field) || (values.length && values.every((v) => /^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d|$)/.test(v))))
        type = 'DATETIME';
    else if (values.length && values.every((v) => /^(?:true|false)$/i.test(v))) type = 'BOOLEAN';
    else if (mode !== 'VOLATILE' && values.length && values.every((v) => /^(?:\{|\[)/.test(v) && validJSON(v)))
        type = 'JSON';
    else if (
        numbers.length &&
        !idName.test(field) &&
        !numbers.some((v) => /^0\d/.test(v)) &&
        (numbers.length === values.length || (mode === 'TAG' && valueName.test(field)))
    ) {
        const integers = numbers.every((v) => /^[+-]?\d+$/.test(v));
        // Preserve 64-bit counters as integers even in a column called VALUE.
        type =
            integers && (mode !== 'TAG' || !valueName.test(field) || numbers.some((v) => !Number.isSafeInteger(Number(v))))
                ? 'LONG'
                : 'DOUBLE';
        if (
            type === 'LONG' &&
            numbers.every((v) => /^\+?\d{1,20}$/.test(v)) &&
            numbers.some((v) => BigInt(v) > 9223372036854775807n)
        )
            type = 'ULONG';
    }
    const name = field.trim().toUpperCase();
    const width = type === 'VARCHAR' ? Math.min(32767, Math.max(128, ...values.map(bytes))) : 1024;
    return { name, type, index, required: false, role: 'data', size: width, precision: 18, scale: 4 };
}
function validJSON(s: string) {
    try {
        JSON.parse(s);
        return true;
    } catch {
        return false;
    }
}
function existingRole(c: Column): Role {
    if (c.auto) return 'auto';
    switch (c.desc) {
        case 'tag name':
            return 'tag';
        case 'base time':
            return 'time';
        case 'base distance':
            return 'distance';
        case 'summarized':
            return 'summary';
        default:
            return c.pk ? 'key' : 'data';
    }
}

export function mappings(data: Records, mode: Mode, existing: Column[]): Mapping[] {
    const fields = defaultMapping(data, mode, existing);
    const times = fields.filter((m) => isMapped(m) && m.type === 'DATETIME');
    if (times.length > 1) {
        const main = fieldUnit(data, times[0].index);
        for (const field of times.slice(1)) {
            const guessed = fieldUnit(data, field.index);
            if (guessed !== main) field.unit = guessed;
        }
    }
    return fields;
}
function defaultMapping(data: Records, mode: Mode, existing: Column[]): Mapping[] {
    const { fields } = data;
    if (mode === 'existing') {
        return existing
            .filter((c) => !c.desc.startsWith('meta'))
            .map((c) => {
                const role = existingRole(c);
                return {
                    name: c.name,
                    type: c.type,
                    role,
                    required: !c.auto && (c.pk || c.required || role === 'tag' || role === 'time' || role === 'distance'),
                    index: c.auto ? SKIP : fields.findIndex((f) => f.toUpperCase() === c.name.toUpperCase()),
                    size: c.size,
                    precision: c.precision,
                    scale: c.scale,
                };
            });
    }
    const inferred = fields.map((_, i) => infer(data, i, mode));
    if (mode !== 'TAG') {
        if (mode === 'LOOKUP') {
            const eligible = inferred.filter((m) => canBeKey(m.type));
            const key = eligible.find((m) => m.name === 'ID') || eligible.find((m) => idName.test(m.name)) || eligible[0];
            if (key) {
                key.role = 'key';
                key.required = true;
            } else return toggleAutoId(inferred, true);
        }
        return inferred;
    }
    let axis = fields.findIndex((f) => timeName.test(f));
    if (axis < 0) axis = fields.findIndex((f) => distanceName.test(f));
    if (axis < 0) axis = inferred.findIndex((m) => m.type === 'DATETIME');
    let tag = fields.findIndex((f) => tagName.test(f));
    if (tag < 0) tag = fields.findIndex((f) => /^id$/i.test(f));
    if (tag < 0) tag = fields.length < 3 || axis === 0 || valueName.test(fields[0]) ? CONSTANT : 0;
    if (axis < 0 || axis === tag) axis = fields.findIndex((_, i) => i !== tag);
    const distance = distanceName.test(fields[axis] || '');
    const tagWidth = tag >= 0 ? Math.max(100, ...data.rows.slice(0, 100).map((r) => bytes(r[tag] || ''))) : 100;
    const name: Mapping = {
        name: tag >= 0 ? inferred[tag].name : 'NAME',
        role: 'tag',
        index: tag,
        type: 'VARCHAR',
        required: true,
        size: Math.min(32767, tagWidth),
    };
    const base: Mapping = {
        name: inferred[axis]?.name || 'TIME',
        role: distance ? 'distance' : 'time',
        index: axis,
        type: distance ? (inferred[axis]?.type === 'LONG' ? 'LONG' : 'DOUBLE') : 'DATETIME',
        required: true,
    };
    const dataFields = inferred.filter((m) => m.index !== tag && m.index !== axis);
    const summary =
        dataFields.find((m) => valueName.test(m.name) && canSummarize(m.type)) ||
        dataFields.find((m) => DB_NUMBER_TYPE.includes(m.type) && !idName.test(m.name));
    return [name, base, ...dataFields.map((m) => (m === summary ? { ...m, role: 'summary' as const, required: true } : m))];
}

// The engine assigns roles by position. Use this same order for DDL,
// the preview, bound data rows and the explicit INSERT column list.
export function mappedColumns(fields: Mapping[]) {
    const rank: Record<Role, number> = { tag: 0, time: 1, distance: 1, summary: 2, data: 3, key: 3, auto: 3 };
    return fields.filter(isMapped).sort((a, b) => rank[a.role] - rank[b.role]);
}

// A generated ID exists in the DDL only. Never send a value or a NULL for it.
export function toggleAutoId(fields: Mapping[], enabled: boolean): Mapping[] {
    const input = fields.filter((m) => m.role !== 'auto');
    if (!enabled) return input;
    let name = 'ROW_ID';
    for (let suffix = 2; input.some((m) => m.name === name); suffix++) name = 'ROW_ID_' + suffix;
    return [
        { name, role: 'auto', index: SKIP, type: 'LONG', required: false },
        ...input.map((m) => (m.role === 'key' ? { ...m, role: 'data' as const, required: false } : m)),
    ];
}
export function schemaColumns(fields: Mapping[]) {
    return [...fields.filter((m) => m.role === 'auto'), ...mappedColumns(fields)];
}

export function updateMapping(
    data: Records,
    mode: Mode,
    fields: Mapping[],
    position: number,
    patch: Partial<Mapping>,
): Mapping[] {
    const old = fields[position];
    const m = { ...old, ...patch };
    const next = fields.slice();
    if (patch.index !== undefined && m.index !== old.index) {
        m.unit = undefined;
        if (m.index === CONSTANT && old.index >= 0 && mode === 'TAG') {
            // The old tag source is now a regular reading, not a lost input.
            const reading = infer(data, old.index, 'TAG');
            if (reading.name === m.name) {
                m.name = 'TAG_NAME';
                for (let suffix = 2; next.some((x) => x.name === m.name) || m.name === reading.name; suffix++)
                    m.name = 'TAG_NAME_' + suffix;
            }
            next.push(reading);
        }
        if (m.index >= 0) {
            const other = next.findIndex((x, i) => i !== position && x.index === m.index);
            if (other >= 0) {
                const target = next[other];
                if (old.index === CONSTANT && mode === 'TAG' && (target.role === 'summary' || target.role === 'data')) {
                    next.splice(other, 1);
                    if (m.name === 'TAG_NAME' && target.name === data.fields[m.index].trim().toUpperCase())
                        m.name = target.name;
                } else {
                    const index = old.index === CONSTANT ? SKIP : old.index;
                    next[other] = { ...target, index, unit: undefined };
                    if (mode === 'TAG' && index === SKIP && target.role === 'summary')
                        next[other] = { ...next[other], role: 'data', required: false };
                }
            }
        }
    }
    if (mode !== 'existing') {
        if (patch.role === 'time') m.type = 'DATETIME';
        if (patch.role === 'distance') m.type = 'DOUBLE';
        if (patch.type) {
            m.unit = undefined;
            if (m.type === 'BINARY' && mode !== 'TAG') m.size = undefined;
            if (hasSize(m.type, mode)) m.size = m.type.endsWith('[]') ? arrayLength(firstSample(data, m.index)) : 1024;
        }
        if (m.role === 'summary' && (!canSummarize(m.type) || m.index === SKIP)) m.role = 'data';
        m.required = m.role !== 'data' && m.role !== 'auto';
        if (m.role === 'key' && mode !== 'TRANSACTION') {
            next.forEach((x, i) => {
                if (i !== position && x.role === 'key') next[i] = { ...x, role: 'data', required: false };
            });
        }
        if (m.role === 'summary') {
            next.forEach((x, i) => {
                if (i !== position && x.role === 'summary') next[i] = { ...x, role: 'data', required: false };
            });
        }
    }
    next[position] = m;
    if (patch.index !== undefined || patch.type || patch.role) {
        const main = next.find((field) => isMapped(field) && field.type === 'DATETIME');
        if (main?.unit) {
            const index = next.indexOf(main);
            next[index] = { ...main, unit: undefined };
        }
        if (m.type === 'DATETIME' && m !== main && isMapped(m)) m.unit = fieldUnit(data, m.index);
    }
    return next;
}
function arrayLength(sample: string) {
    try {
        const a = JSON.parse(sample);
        if (Array.isArray(a) && a.length) return a.length;
    } catch {
        /* The row preview will identify any invalid array literals. */
    }
    return 1;
}

export function mappingProblem(mode: Mode, fields: Mapping[]) {
    const mapped = mappedColumns(fields);
    if (!mapped.length) return 'Map at least one column.';
    if (fields.some((m) => m.required && m.index === SKIP)) return 'Map all required columns.';
    if (mapped.some((m) => m.index === CONSTANT && !m.fixed?.trim()))
        return 'Enter a fixed tag name or choose a source field.';
    if (mode === 'existing') return '';
    if (mode === 'TAG') {
        if (
            mapped.filter((m) => m.role === 'tag').length !== 1 ||
            mapped.filter((m) => m.role === 'time' || m.role === 'distance').length !== 1
        )
            return 'Select one tag name and one axis.';
        if (mapped.length < 3) return 'A TAG table needs at least one data column after the tag name and axis.';
        if (mapped.filter((m) => m.role === 'summary').length > 1) return 'Choose only one summarized column.';
    }
    const schema = schemaColumns(fields);
    const keys = schema.filter((m) => m.role === 'key' || m.role === 'auto');
    if (mode === 'LOOKUP' && keys.length !== 1) return 'LOOKUP needs a primary key. Select a key column or turn on Auto ID.';
    if (mode === 'VOLATILE' && keys.length > 1) return 'VOLATILE accepts a single primary key.';
    if (mode === 'TRANSACTION' && keys.length > 16) return 'A composite primary key can include up to 16 columns.';
    if (keys.length > 1 && keys.some((k) => k.role === 'auto'))
        return 'Auto ID cannot be combined with another primary key.';
    if (!supportsKeys(mode) && keys.length) return 'This table does not support a separate primary key.';
    if (new Set(schema.map((m) => m.name.toUpperCase())).size !== schema.length)
        return 'Duplicate target names. Rename the columns.';
    for (const m of schema) {
        if (
            !m.name.trim() ||
            m.name !== m.name.trim() ||
            bytes(m.name) > 100 ||
            /["\\]/.test(m.name) ||
            Array.from(m.name).some((c) => c.charCodeAt(0) < 32) ||
            /^_(?:RID|ARRIVAL_TIME)$/i.test(m.name)
        )
            return 'Choose a valid column name (up to 100 bytes). Avoid quotes, backslashes and system column names.';
        if (!typesFor(mode, m.role).includes(m.type) || (m.role === 'summary' && !canSummarize(m.type)))
            return m.name + ' · Choose a valid type for this role.';
        if (hasSize(m.type, mode)) {
            const max = m.type.endsWith('[]') ? 65536 : 32767;
            if (!Number.isInteger(m.size) || !m.size || m.size < 1 || m.size > max)
                return m.name + ' · Choose a size between 1 and ' + max + '.';
        }
        if (
            m.type.startsWith('DECIMAL') &&
            (!Number.isInteger(m.precision) ||
                !m.precision ||
                m.precision < 1 ||
                m.precision > 65 ||
                !Number.isInteger(m.scale) ||
                m.scale === undefined ||
                m.scale < 0 ||
                m.scale > Math.min(m.precision, 30))
        )
            return m.name + ' · Use precision 1–65 and scale 0–30, up to the precision.';
    }
    return '';
}

export function createSQL(name: string, mode: Mode, fields: Mapping[]) {
    if (mode === 'existing' || mappingProblem(mode, fields)) return '';
    const schema = schemaColumns(fields);
    const keys = schema.filter((m) => m.role === 'key');
    const suffix: Record<Role, string> = {
        tag: ' PRIMARY KEY',
        time: ' BASETIME',
        distance: ' BASEDISTANCE',
        summary: ' SUMMARIZED',
        data: '',
        key: keys.length === 1 ? ' PRIMARY KEY' : '',
        auto: ' PRIMARY KEY AUTO_INCREMENT',
    };
    const cols = schema.map((m) => {
        const column = ['NAME', 'TIME', 'VALUE'].includes(m.name) ? sqlIdentifier(m.name) : sqlQuotedIdentifier(m.name);
        return column + ' ' + columnDefinition(m) + suffix[m.role];
    });
    if (keys.length > 1) cols.push('PRIMARY KEY (' + keys.map((m) => sqlQuotedIdentifier(m.name)).join(', ') + ')');
    return 'CREATE ' + mode + ' TABLE ' + sqlIdentifierPath(name) + ' (\n  ' + cols.join(',\n  ') + '\n)';
}
