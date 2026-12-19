import { parseFile, batchBody, validateInput, convert } from './importData';
import {
    CONSTANT,
    SKIP,
    mappings,
    createSQL,
    mappingProblem,
    updateMapping,
    mappedColumns,
    importKinds,
    isImportKind,
    toggleAutoId,
    typesFor,
    type Mapping,
} from './importSchema';
import { columnDefinition } from './columnDefinition';
import type { Column } from './catalog';

const file = parseFile(
    'temperature,tag_id,ts_ns,pressure,quality,status,note\n25.75,007,1797663400795039199,150.35,7,OK,ignore\n30.12,101,1797663400795039200,99.88,1,CHECK,ignore',
    'pump.csv',
);
const initial = () => mappings(file, 'TAG', []);
function change(fields: Mapping[], column: string, patch: Partial<Mapping>) {
    const i = fields.findIndex((m) => m.name === column);
    expect(i).toBeGreaterThanOrEqual(0);
    return updateMapping(file, 'TAG', fields, i, patch);
}

test('maps every field, orders structural roles independently of their names and uses identical INSERT and DDL order', () => {
    let fields = initial();
    expect(fields).toHaveLength(7);
    expect(new Set(fields.map((m) => m.index)).size).toBe(7);
    fields = change(fields, 'TAG_ID', { name: 'DEVICE_ID', size: 64 });
    fields = change(fields, 'TS_NS', { name: 'EVENT_TIME' });
    fields = change(fields, 'PRESSURE', { role: 'summary' });
    fields = change(fields, 'QUALITY', { type: 'SHORT' });
    fields = change(fields, 'STATUS', { size: 24 });
    fields = change(fields, 'NOTE', { index: SKIP });
    expect(mappingProblem('TAG', fields)).toBe('');
    const ordered = mappedColumns(fields);
    expect(ordered.map((m) => m.name)).toEqual(['DEVICE_ID', 'EVENT_TIME', 'PRESSURE', 'TEMPERATURE', 'QUALITY', 'STATUS']);
    const ddl = createSQL('PUMP', 'TAG', fields);
    expect(ddl).toContain('"DEVICE_ID" VARCHAR(64) PRIMARY KEY');
    expect(ddl).toContain('"EVENT_TIME" DATETIME BASETIME');
    expect(ddl).toContain('"PRESSURE" DOUBLE SUMMARIZED');
    expect(ddl.indexOf('PRESSURE')).toBeLessThan(ddl.indexOf('TEMPERATURE'));
    expect(ddl.match(/SUMMARIZED/g)).toHaveLength(1);
    expect(ddl).not.toContain('NOTE');
    const rows = validateInput(file, fields, 'ns', 'utc');
    expect(rows[0].values).toEqual(['007', 1797663400795039199n, 150.35, 25.75, 7n, 'OK']);
    expect(
        batchBody(
            ['DB', 'SYS', 'PUMP'],
            ordered.map((m) => m.name),
            rows,
        ),
    ).toContain('["007",1797663400795039199,150.35,25.75,7,"OK"]');
});

test('a fixed tag keeps the time and all data fields for CSV without an identity column', () => {
    const data = parseFile('시간,온도,압력(kPa),상태\n2026-12-19 12:00:00.123456789,20.5,220.5,정상', 'sample.csv');
    let fields = mappings(data, 'TAG', []);
    expect(fields[0].index).toBe(CONSTANT);
    expect(mappingProblem('TAG', fields)).toContain('fixed tag');
    fields = updateMapping(data, 'TAG', fields, 0, { fixed: '펌프 07' });
    expect(mappedColumns(fields)).toHaveLength(5);
    expect(createSQL('METER', 'TAG', fields)).toContain('"압력(KPA)" DOUBLE');
    expect(validateInput(data, fields, 'iso', 'utc')[0].values).toEqual([
        '펌프 07',
        1797681600123456789n,
        20.5,
        220.5,
        '정상',
    ]);
    const switched = updateMapping(data, 'TAG', fields, 0, { index: 3 });
    expect(mappedColumns(switched).map((m) => m.index)).toEqual([3, 0, 1, 2]);
});
test('swapping sources keeps a one-to-one mapping, and disabling a summary makes it optional', () => {
    let fields = change(initial(), 'TEMPERATURE', { index: 3 });
    expect(fields.find((m) => m.name === 'PRESSURE')?.index).toBe(0);
    expect(validateInput(file, fields, 'ns', 'utc')[0].values.slice(2, 4)).toEqual([150.35, 25.75]);
    fields = change(fields, 'TEMPERATURE', { type: 'VARCHAR' });
    expect(createSQL('PUMP', 'TAG', fields)).not.toContain('SUMMARIZED');
    expect(fields.find((m) => m.name === 'TEMPERATURE')?.required).toBe(false);
    fields = change(fields, 'PRESSURE', { role: 'summary' });
    fields = change(fields, 'PRESSURE', { index: SKIP });
    expect(mappingProblem('TAG', fields)).toBe('');
    expect(createSQL('PUMP', 'TAG', fields)).not.toContain('PRESSURE');
});
test('invalid schema blocks creation before issuing SQL', () => {
    expect(mappingProblem('TAG', initial().slice(0, 2))).toContain('data column');
    expect(mappingProblem('TAG', change(initial(), 'PRESSURE', { name: 'TEMPERATURE' }))).toMatch(/Duplicate/);
    expect(mappingProblem('TAG', change(initial(), 'STATUS', { size: 32768 }))).toContain('32767');
    expect(mappingProblem('TAG', change(initial(), 'STATUS', { size: 0 }))).toContain('32767');
    expect(mappingProblem('TAG', change(initial(), 'QUALITY', { type: 'DECIMAL', precision: 8, scale: 9 }))).toContain(
        'precision',
    );
    expect(createSQL('A', 'TAG', change(initial(), 'TAG_ID', { index: SKIP }))).toBe('');
    expect(createSQL('A', 'TAG', change(initial(), 'QUALITY', { name: 'BAD"NAME' }))).toBe('');
    expect(createSQL('A', 'TAG', change(initial(), 'QUALITY', { name: 'ON' }))).toContain('"ON" LONG');
});

test('distance and no-summary tables retain their axis and reject negative positions', () => {
    const data = parseFile('name,distance_m,status\nP1,1.5,OK\nP2,-0.1,STOP', 'x.csv');
    const fields = mappings(data, 'TAG', []);
    const ddl = createSQL('LINE', 'TAG', fields);
    expect(ddl).toContain('DOUBLE BASEDISTANCE');
    expect(ddl).not.toContain('SUMMARIZED');
    const rows = validateInput(data, fields, 's', 'utc');
    expect(rows[0].values).toEqual(['P1', 1.5, 'OK']);
    expect(rows[1].error).toContain('non-negative');
});
test('append uses only real data columns, binding exact matches by name and leaving metadata alone', () => {
    const cols: Column[] = [
        { name: 'TAG_ID', desc: 'tag name', type: 'VARCHAR', size: 64 },
        { name: 'TS_NS', desc: 'base time', type: 'DATETIME' },
        { name: 'TEMP', desc: 'summarized', type: 'DOUBLE', required: true },
        { name: 'STATUS', desc: '', type: 'VARCHAR', size: 8 },
        { name: 'AREA', desc: 'meta', type: 'VARCHAR', size: 48 },
    ].map((field) => ({ code: 0, auto: false, pk: false, required: false, size: 8, precision: 0, scale: 0, ...field }));
    let fields = mappings(file, 'existing', cols);
    expect(fields.map((m) => m.index)).toEqual([1, 2, -1, 5]);
    expect(mappingProblem('existing', fields)).toMatch(/required/);
    fields = updateMapping(file, 'existing', fields, 2, { index: 0 });
    expect(mappingProblem('existing', fields)).toBe('');
    expect(createSQL('T', 'existing', fields)).toBe('');
    expect(validateInput(file, fields, 'ns', 'utc')[0].values).toEqual(['007', 1797663400795039199n, 25.75, 'OK']);
});
test('independent epoch units and nested JSON numbers survive a lossless upload', () => {
    const data = parseFile(
        '{"name":"XY","time_ms":1797663400795,"value":1.5,"ts_ns":1797663400795123456,"levels":[1.1,2,null],"info":{"id":9007199254740993,"key":"007","alarm":true}}',
        'source.jsonl',
    );
    const fields = mappings(data, 'TAG', []);
    fields[4].type = 'DOUBLE[]';
    fields[4].size = 3;
    expect(fields[3].unit).toBe('ns');
    expect(validateInput(data, fields, 'ms', 'utc')[0].values).toEqual([
        'XY',
        1797663400795000000n,
        1.5,
        1797663400795123456n,
        '[1.1,2,null]',
        '{"id":9007199254740993,"key":"007","alarm":true}',
    ]);
});

test('numeric bounds, exact decimals and UTF-8 byte lengths are validated before import', () => {
    const value = (v: string, type: string, options: Partial<Mapping> = {}) =>
        convert(v, { type, name: 'COL', index: 0, role: 'data', required: false, ...options }, 'ns', 'utc');
    for (const [type, raw] of [
        ['SHORT', '-32768'],
        ['USHORT', '65535'],
        ['INTEGER', '-2147483648'],
        ['UINTEGER', '4294967295'],
        ['LONG', '-9223372036854775808'],
        ['ULONG', '18446744073709551615'],
        ['FLOAT', '1e45'],
    ]) {
        expect(() => value(raw, type)).toThrow(/range/);
    }
    expect(value('18446744073709551614', 'ULONG')).toBe('18446744073709551614');
    expect(value('12345678.123', 'DECIMAL', { precision: 11, scale: 3 })).toBe('12345678.123');
    expect(() => value('1.124', 'DECIMAL', { precision: 9, scale: 2 })).toThrow(/DECIMAL/);
    expect(() => value('점검', 'VARCHAR', { size: 5 })).toThrow(/5 bytes/);
    expect(value('0x616263', 'BINARY', { size: 3 })).toBe('YWJj');
    expect(() => value('0x616263', 'BINARY', { size: 2 })).toThrow(/2 bytes/);
    expect(() => value('[1,2,3]', 'LONG[]', { size: 2 })).toThrow(/array/);
    expect(value('false', 'BOOLEAN')).toBe('false');
    expect(() => value('2026-02-29', 'DATE')).toThrow(/calendar date/);
    expect(columnDefinition({ type: 'DECIMAL[]', precision: 12, scale: 3, size: 4 })).toBe('DECIMAL(12,3)[4]');
});

const stations = parseFile('id,site,reading\n001,West,22.4\n001,East,32.5\n002,West,19.7', 'stations.csv');

test('only the five user table types can be loaded', () => {
    expect([...importKinds].sort()).toEqual(['LOG', 'LOOKUP', 'TAG', 'TRANSACTION', 'VOLATILE']);
    for (const kind of importKinds) expect(isImportKind(kind)).toBe(true);
    for (const kind of ['VIEW', 'FIXED', 'KV', 'OTHER']) expect(isImportKind(kind)).toBe(false);
    expect(typesFor('VOLATILE', 'data')).not.toContain('JSON');
    expect(typesFor('LOOKUP', 'data')).toContain('JSON');
    expect(typesFor('LOOKUP', 'data')).not.toContain('BINARY');
    expect(typesFor('TRANSACTION', 'key')).not.toContain('JSON');
});

test('LOOKUP needs one user key or a generated ID and preserves the first valid row for each key', () => {
    let f = mappings(stations, 'LOOKUP', []);
    expect(createSQL('STATIONS', 'LOOKUP', f)).toContain('"ID" VARCHAR(128) PRIMARY KEY');
    expect(validateInput(stations, f, 'iso', 'utc').map((row) => row.error)).toEqual([
        undefined,
        expect.stringContaining('record 1'),
        undefined,
    ]);
    f = updateMapping(stations, 'LOOKUP', f, 1, { role: 'key' });
    expect(f.map((m) => m.role)).toEqual(['data', 'key', 'data']);
    f = updateMapping(stations, 'LOOKUP', f, 1, { role: 'data' });
    expect(mappingProblem('LOOKUP', f)).toContain('primary key');
    expect(createSQL('STATIONS', 'LOOKUP', f)).toBe('');
});
test.each(['TRANSACTION', 'VOLATILE', 'LOOKUP'] as const)('%s can generate IDs without sending a placeholder', (kind) => {
    const fields = toggleAutoId(mappings(stations, kind, []), true);
    const statement = createSQL('LINE', kind, fields);
    expect(statement).toContain('CREATE ' + kind + ' TABLE LINE');
    expect(statement).toContain('"ROW_ID" LONG PRIMARY KEY AUTO_INCREMENT');
    expect(statement.match(/PRIMARY KEY/g)).toHaveLength(1);
    expect(mappedColumns(fields).map((m) => m.index)).toEqual([0, 1, 2]);
    const rows = validateInput(stations, fields, 'iso', 'utc');
    expect(rows[0].values).toEqual(['001', 'West', 22.4]);
    expect(rows[1].error).toBeUndefined();
    expect(toggleAutoId(fields, false)).toHaveLength(3);
});
test('TRANSACTION accepts a composite primary key, VOLATILE accepts one key or none', () => {
    const data = parseFile('id,site,qty\n1,A,5\n1,B,2\n1,A,3', 'compare.csv');
    for (const mode of ['TRANSACTION', 'VOLATILE'] as const) {
        let fields = mappings(data, mode, []);
        expect(createSQL('S', mode, fields)).not.toContain('PRIMARY KEY');
        fields = updateMapping(data, mode, fields, 0, { role: 'key' });
        fields = updateMapping(data, mode, fields, 1, { role: 'key' });
        const ddl = createSQL('S', mode, fields);
        if (mode === 'TRANSACTION') {
            expect(ddl).toContain('PRIMARY KEY ("ID", "SITE")');
            expect(validateInput(data, fields, 'ns', 'utc').map((i) => !!i.error)).toEqual([false, false, true]);
        } else {
            expect(ddl).toContain('"SITE" VARCHAR(128) PRIMARY KEY');
            expect(fields[0].required).toBe(false);
        }
    }
});
test('existing auto ID never participates in field mapping or row validation', () => {
    const columns: Column[] = [
        {
            name: 'ID',
            type: 'LONG',
            code: 12,
            pk: true,
            auto: true,
            required: true,
            size: 8,
            precision: 0,
            scale: 0,
            desc: 'PK',
        },
        {
            name: 'SITE',
            type: 'VARCHAR',
            code: 5,
            pk: false,
            auto: false,
            required: false,
            size: 20,
            precision: 0,
            scale: 0,
            desc: '',
        },
    ];
    const f = mappings(stations, 'existing', columns);
    expect(f[0]).toMatchObject({ role: 'auto', index: SKIP, required: false });
    expect(mappingProblem('existing', f)).toBe('');
    expect(validateInput(stations, f, 'ms', 'utc')[0].values).toEqual(['West']);
    expect(createSQL('S', 'existing', f)).toBe('');
});
