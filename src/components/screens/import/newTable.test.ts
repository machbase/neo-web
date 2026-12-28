import './testFile';
import i18n from '@/i18n';
import { describeColumns } from './convert';
import * as model from './newTable';
import { createTableSql, suggestColumns, withRole, type NewTable, type NewTableKind } from './newTable';
import { say } from './text';

const SOURCES = describeColumns(['memo', 'ts', 'sensor', 'val', 'order'], [['', '2026-12-22 10:00:00', 'm1', '2.5', '7']], [4, 19, 2, 3, 1]);
const table = (kind: NewTableKind, aChange: Partial<NewTable> = {}): NewTable => ({
    name: 'line',
    kind,
    columns: suggestColumns(kind, SOURCES),
    autoId: false,
    tagName: null,
    ...aChange,
});
const columnsError = (aTable: NewTable) => say(model.columnsError(aTable), i18n.t);
const sql = (aTable: NewTable) => createTableSql(aTable, 'LINE').replace(/\s+/g, ' ');

// each of these was run on 8.7.3
it('writes the statement of each kind, in the order the engine wants', () => {
    expect(sql(table('TAG'))).toBe(
        'CREATE TAG TABLE LINE ( NAME VARCHAR(80) PRIMARY KEY, TIME DATETIME BASETIME, VALUE DOUBLE SUMMARIZED, MEMO VARCHAR(20), "ORDER" LONG )',
    );
    const sData = 'MEMO VARCHAR(20), TS DATETIME, SENSOR VARCHAR(20), VAL DOUBLE, "ORDER" LONG )';
    expect(sql(table('LOG'))).toBe(`CREATE LOG TABLE LINE ( ${sData}`);
    // a transaction table is the one of no kind
    expect(sql(table('TRANSACTION'))).toBe(`CREATE TABLE LINE ( ${sData}`);
    expect(sql(table('VOLATILE', { autoId: true }))).toBe(`CREATE VOLATILE TABLE LINE ( ID LONG AUTO_INCREMENT PRIMARY KEY, ${sData}`);
    expect(sql(withRole(table('LOOKUP'), 2, 'key'))).toContain('SENSOR VARCHAR(20) PRIMARY KEY');
});

it('suggests a source key only when a lookup table has no generated key', () => {
    expect(suggestColumns('LOOKUP', SOURCES, { autoId: false }).some(({ role }) => role === 'key')).toBe(true);
    expect(suggestColumns('LOOKUP', SOURCES, { autoId: true }).some(({ role }) => role === 'key')).toBe(false);
});

it.each(['LOOKUP', 'VOLATILE', 'TRANSACTION'] as const)('keeps a prior source key as data when adding a generated key to %s', (kind) => {
    const sTable = withRole(table(kind, { autoId: true }), 2, 'key');
    expect(sql(sTable).match(/PRIMARY KEY/g)).toHaveLength(1);
    expect(model.tableColumns(sTable)[0]).toMatchObject({ auto: true, rule: 'AUTO_INCREMENT PRIMARY KEY' });
    expect(model.tableColumns(sTable).find(({ source }) => source === 2)).toMatchObject({ name: 'SENSOR', rule: '', needed: undefined });
    expect(sTable.columns[2].role).toBe('key');
});

it('finds a free generated name after all the usual names are taken, including gaps and mixed case', () => {
    const sLookup = table('LOOKUP', { autoId: true });
    const sNames = ['id', ' Row_Id ', 'AUTO_ID', 'auto_id_2', 'AUTO_ID_4'];
    const columns = sLookup.columns.map((aColumn, i) => ({ ...aColumn, name: sNames[i] }));
    expect(model.tableColumns({ ...sLookup, columns })[0].name).toBe('AUTO_ID_3');
    expect(columnsError({ ...sLookup, columns })).toBe('');
    const sTag = table('TAG', { tagMode: 'filename' });
    const sTagNames = ['name', 'TIME', ' Tag_Name ', 'VALUE', 'tag'];
    const sTags = sTag.columns.map((aColumn, i) => ({ ...aColumn, name: sTagNames[i] }));
    expect(model.tableColumns({ ...sTag, columns: sTags })[0].name).toBe('TAG_2');
    expect(columnsError({ ...sTag, columns: sTags })).toBe('');
});

it('says what a table lacks', () => {
    expect(columnsError(table('TAG'))).toBe('');
    expect(columnsError(withRole(table('TAG'), 1, 'data'))).toContain('time axis');
    expect(columnsError(table('TAG', { tagName: ' ' }))).toBe('Enter the tag name to save with every row.');
    expect(columnsError(table('LOOKUP', { columns: table('LOG').columns }))).toContain('primary key');
    const sColumns = table('LOG').columns;
    expect(columnsError(table('LOG', { columns: sColumns.map((aColumn) => ({ ...aColumn, name: 'a' })) }))).toBe('Two columns are named A.');
    expect(columnsError(table('LOG', { columns: sColumns.map((aColumn) => ({ ...aColumn, size: 0 })) }))).toContain('from 1 to 32,767 bytes');
    expect(columnsError(table('LOG', { columns: sColumns.map((aColumn) => ({ ...aColumn, role: 'skip' })) }))).toBe('Choose at least one column to save.');
});

it('gives a role to one column at a time', () => {
    const { columns } = withRole(table('TAG'), 4, 'value');
    expect(columns.map(({ role }) => role)).toEqual(['data', 'time', 'tag', 'data', 'value']);
});

it('uses the basename without its data and compression extensions for a file tag', () => {
    for (const [sFile, sStem] of [
        ['motor_01.csv', 'motor_01'],
        ['sensor.01.csv.gz', 'sensor.01'],
        ['dir/pump_2.jsonl.gzip', 'pump_2'],
        ['log.parquet', 'log'],
        ['dir.csv\\meter.03.NDJSON.GZ', 'meter.03'],
        ['pump.TSV', 'pump'],
        ['pump.txt', 'pump'],
        ['pump.unknown', 'pump.unknown'],
        ['.csv', '.csv'],
        ['.csv.gz', '.csv.gz'],
    ]) expect(model.fileTagStem(sFile)).toBe(sStem);
});

it('allows a generated file tag alongside an axis and data, with room for a long stem', () => {
    const columns = suggestColumns('TAG', [SOURCES[1], SOURCES[3]]);
    const sTable = table('TAG', { tagMode: 'filename', columns });
    expect(columnsError(sTable)).toBe('');
    expect(model.tableColumns(sTable, 70)[0]).toEqual({ name: 'NAME', type: 'VARCHAR', size: 200, needed: 'tag', rule: 'PRIMARY KEY', fromFileName: true });
    expect(createTableSql(sTable, 'LINE', 70)).toContain('NAME VARCHAR(200) PRIMARY KEY');
    expect(model.roleOptions(sTable, i18n.t).map(({ value }) => value)).not.toContain('tag');
    expect(columnsError({ ...sTable, columns: columns.slice(0, 1) })).toBeTruthy();
    expect(columnsError(withRole(sTable, 0, 'data'))).toContain('time axis');
    expect(columnsError({ ...sTable, tagName: 'stale', tagMode: 'column' })).toBeTruthy();
    expect(columnsError({ ...sTable, tagMode: 'fixed' })).toContain('Enter the tag name');
    expect(model.tableColumns({ ...sTable, tagMode: undefined, tagName: ' one ' })[0]).toEqual({
        name: 'NAME', type: 'VARCHAR', size: 80, needed: 'tag', rule: 'PRIMARY KEY', fixed: 'one',
    });
    expect(model.effectiveTagMode(table('TAG'))).toBe('column');
    expect(model.effectiveTagMode(table('TAG', { tagName: 'x' }))).toBe('fixed');
    expect(model.effectiveTagMode(table('LOG', { tagMode: 'filename' }))).toBe('column');
});

it('checks the name of the table', () => {
    const check = (aName: string) =>
        say(
            model.tableNameError(aName, (aTaken) => aTaken === 'USED'),
            i18n.t,
        );
    expect(check('라인_1')).toBe('');
    expect(check('used')).toBe('There is already a table named USED.');
    for (const sName of ['', '1a', 'a b', '_neo_x', 'a'.repeat(66)]) expect(check(sName)).toBeTruthy();
});
