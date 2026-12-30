import { addCsvRow, csvValue, scanCsv, setCsvField } from './csvText';

const values = (aText: string) => scanCsv(aText).lines.map(({ fields }) => fields.map((aField) => csvValue(aText, aField)));
const set = (aText: string, aLine: number, aColumn: number, aValue: string) => setCsvField(aText, scanCsv(aText).lines[aLine], aColumn, aValue);

it('reads fields with quotes, separators and line breaks in them', () => {
    expect(values('a,"b,1","say ""hi"""\r\n"x\ny",,z\r\n')).toEqual([
        ['a', 'b,1', 'say "hi"'],
        ['x\ny', '', 'z'],
    ]);
    expect(values('\ufeffa,b\n\n1,2')).toEqual([
        ['a', 'b'],
        ['1', '2'],
    ]);
    expect(values('')).toEqual([]);
    expect(values('a,b,')).toEqual([['a', 'b', '']]);
});

it('says when a quote is never closed', () => {
    expect(scanCsv('a,"b\n1,2').isBroken).toBe(true);
    expect(scanCsv('a,"b"\n1,2').isBroken).toBe(false);
});

it('changes one field and no other letter', () => {
    const sText = 'a, b ,"c"\r\n1,"2",0.0200\r\n';
    expect(set(sText, 1, 1, '3')).toBe('a, b ,"c"\r\n1,"3",0.0200\r\n');
    expect(set(sText, 1, 0, 'x,y')).toBe('a, b ,"c"\r\n"x,y","2",0.0200\r\n');
    expect(set(sText, 1, 2, 'say "hi"')).toBe('a, b ,"c"\r\n1,"2","say ""hi"""\r\n');
    // a short line gets the fields it lacks
    expect(set('a,b,c\n1\n2,2,2', 1, 2, '9')).toBe('a,b,c\n1,,9\n2,2,2');
});

it('keeps the row of a single column that is emptied', () => {
    expect(values(set('a\n1\n2', 1, 0, ''))).toEqual([['a'], [''], ['2']]);
});

it('adds a row under the others, with the line ends there are', () => {
    expect(addCsvRow('a,b\r\n1,2', 2)).toBe('a,b\r\n1,2\r\n,');
    expect(addCsvRow('a,b\n1,2\n', 2)).toBe('a,b\n1,2\n,\n');
    expect(values(addCsvRow('a\n1', 1))).toEqual([['a'], ['1'], ['']]);
});
