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
