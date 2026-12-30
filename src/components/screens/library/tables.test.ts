import { jsonTable } from './jsonTable';
import { sameNames, tableText } from './tableText';
import { isHeadedCsv, tableOfCsv, tqlOutput } from './tqlOutput';

const table = { columns: ['NAME', '1'], types: [], rows: [['a,"b"', 1.5], [null, 'x\ty']] };

it('writes the rows as text of each format', () => {
    expect(tableText(table, 'csv')).toBe('NAME,1\n"a,""b""",1.5\n,x\ty\n');
    expect(tableText(table, 'tsv')).toBe('NAME\t1\n"a,""b"""\t1.5\n\t"x\ty"\n');
    expect(tableText(table, 'jsonl')).toBe('{"NAME":"a,\\"b\\"","1":1.5}\n{"NAME":null,"1":"x\\ty"}\n');
    expect(JSON.parse(tableText(table, 'json'))).toHaveLength(2);
    expect(tableText({ ...table, isNameless: true }, 'csv')).toBe('"a,""b""",1.5\n,x\ty\n');
    expect(sameNames(['a', 'A', 'b'])).toEqual(['A']);
});

it('reads a list of objects as rows, and a long whole number to its last digit', () => {
    expect(jsonTable('[{"a":1,"b":true},{"a":2,"c":"x"}]')).toEqual({
        columns: ['a', 'b', 'c'],
        types: ['double', 'boolean', 'string'],
        rows: [
            [1, true, null],
            [2, null, 'x'],
        ],
    });
    expect(jsonTable('{"a":1}')).toBe('other');
    expect(jsonTable('[1,2]')).toBe('other');
    expect(jsonTable('[{')).toBe('invalid');
});

const answer = (aType: string, data: unknown, status = 200) => ({ status, headers: { 'content-type': aType }, data });
it('tells a table, a CSV, a text and a refusal apart', () => {
    expect(tqlOutput('', answer('application/json', { success: true, reason: 'success', data: { columns: ['A'], types: ['int32'], rows: [[1]] } }))).toEqual({
        kind: 'table',
        table: { columns: ['A'], types: ['int32'], rows: [[1]] },
    });
    const sCsv = tqlOutput('SQL(`select 1`)\nCSV( heading(true) )', answer('text/csv', 'A,B\n1,x\n'));
    expect(sCsv).toEqual({ kind: 'csv', rows: [['A', 'B'], ['1', 'x']], isHeaded: true });
    expect(tqlOutput('', answer('text/plain', 'hi'))).toEqual({ kind: 'text', data: 'hi' });
    expect(tqlOutput('', answer('application/json', { success: false, reason: 'no such table' }))).toEqual({ kind: 'failed', reason: 'no such table' });
    expect(tqlOutput('', answer('application/json', { success: false, reason: 'bad script' }, 400))).toEqual({ kind: 'failed', reason: 'bad script' });
    expect(tqlOutput('', undefined)).toEqual({ kind: 'failed', reason: { kind: 'request-failed' } });
});

it('names the columns of a CSV by its first row, or by their places', () => {
    expect(isHeadedCsv('// CSV(header(true))\nCSV()')).toBe(false);
    const sRows = [['A', 'B'], ['1', 'x']];
    expect(tableOfCsv(sRows, true)).toEqual({ columns: ['A', 'B'], types: ['double', 'string'], rows: [['1', 'x']] });
    expect(tableOfCsv(sRows, false)).toMatchObject({ columns: ['column0', 'column1'], rows: sRows, isNameless: true });
});
