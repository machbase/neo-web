import { testFile } from './testFile';
import { detectOptions, isSupportedSeparator, readRows, type ReadOptions } from './readRows';
import { FileFormatError } from './source';

const OPTIONS: ReadOptions = { separator: ',', header: true, encoding: 'utf-8' };
const read = async (aFile: File, aOptions: Partial<ReadOptions> = {}, aColumns?: string[], aPiece?: number) => {
    const sAll = { columns: [] as readonly string[], rows: [] as string[][], lines: [] as number[] };
    for await (const { columns, rows, lines } of readRows(aFile, { ...OPTIONS, ...aOptions }, aColumns, undefined, aPiece)) {
        sAll.columns = columns;
        sAll.rows.push(...rows);
        sAll.lines.push(...lines);
    }
    return sAll;
};

const TEXT = '\uFEFF이름,a,b\r\n"줄\r\n바꿈, 쉼표","그는 ""네"" 라고",1\r\n\r\n둘,,2\r\n셋,짧음\r\n';
const ROWS = [
    ['줄\r\n바꿈, 쉼표', '그는 "네" 라고', '1'],
    ['둘', '', '2'],
    ['셋', '짧음'],
];

it('accepts custom separators unless empty or containing a forbidden delimiter', () => {
    for (const sSeparator of ['\t', ',', ';', '|', '||', '::', ' ', '  ']) expect(isSupportedSeparator(sSeparator)).toBe(true);
    expect(isSupportedSeparator('')).toBe(false);
    for (const sChar of ['\r', '\n', '"', '\ufeff']) {
        expect(isSupportedSeparator(sChar)).toBe(false);
        expect(isSupportedSeparator('|' + sChar + '|')).toBe(false);
    }
});

describe.each([1, 2, 3, 4, 5, 6, 7, 11, 16, 1000])('CSV read in pieces of %i bytes', (sPiece) => {
    it('treats a CR before CRLF as a separate line break, including before the header', async () => {
        const sText = 'A,B\r\r\nalice,1\r\nbob,2\r\n';
        for (const sPrefix of ['', '\r\r\n']) {
            const sOffset = sPrefix ? 2 : 0;
            expect(await read(testFile('a.csv', sPrefix + sText), {}, undefined, sPiece)).toEqual({
                columns: ['A', 'B'],
                rows: [
                    ['alice', '1'],
                    ['bob', '2'],
                ],
                lines: [sOffset + 3, sOffset + 4],
            });
        }
    });

    it('accepts a final lone CR after a quoted cell and LF records after a CRLF header', async () => {
        expect(await read(testFile('a.csv', 'A,B\r\nx,"abc"\r'), {}, undefined, sPiece)).toEqual({
            columns: ['A', 'B'],
            rows: [['x', 'abc']],
            lines: [2],
        });
        expect(await read(testFile('a.csv', 'A,B\r\n1,2\n3,4\n'), {}, undefined, sPiece)).toEqual({
            columns: ['A', 'B'],
            rows: [
                ['1', '2'],
                ['3', '4'],
            ],
            lines: [2, 3],
        });
    });

    it.each([',', '||', '::'])('preserves quoted breaks and escaped quotes with delimiter %s', async (separator) => {
        const sText = ['A,B\r\n', 'x,"a\r\nb"\r\n', '"c\nd",y\r', 'z,"a""b\r"'].join('').replaceAll(',', separator);
        expect(await read(testFile('a.csv', sText), { separator }, undefined, sPiece)).toEqual({
            columns: ['A', 'B'],
            rows: [
                ['x', 'a\r\nb'],
                ['c\nd', 'y'],
                ['z', 'a"b\r'],
            ],
            lines: [2, 4, 6],
        });
    });

    it.each([0, 1])('ends the only record at a final CR after %i preamble lines', async (skipRows) => {
        const sFile = testFile('a.csv', skipRows ? 'meta\rx,abc\r' : 'x,abc\r');
        expect(await read(sFile, { header: false, skipRows }, undefined, sPiece)).toEqual({
            columns: ['Column 1', 'Column 2'],
            rows: [['x', 'abc']],
            lines: [skipRows + 1],
        });
    });

    it('uses CRLF for records after a leading blank LF line', async () => {
        const sFile = testFile('a.csv', '\nTS,LINE\r\n2026-01-01,alpha\r\n2026-01-02,beta\r\n');
        expect(await read(sFile, {}, undefined, sPiece)).toEqual({
            columns: ['TS', 'LINE'],
            rows: [
                ['2026-01-01', 'alpha'],
                ['2026-01-02', 'beta'],
            ],
            lines: [3, 4],
        });
    });

    it('counts split blank lines and preserves line breaks inside quoted fields', async () => {
        const sFile = testFile('a.csv', 'meta\r\n\r\n\n"one\rtwo","three\r"\r\n');
        expect(await read(sFile, { header: false, skipRows: 1 }, undefined, sPiece)).toMatchObject({ rows: [['one\rtwo', 'three\r']], lines: [4] });
    });
});

it('reads the same rows whatever size the pieces are cut to', async () => {
    for (const sPiece of [1, 2, 3, 7, 16, 1000]) {
        expect(await read(testFile('a.csv', TEXT), {}, undefined, sPiece)).toEqual({ columns: ['이름', 'a', 'b'], rows: ROWS, lines: [2, 5, 6] });
    }
});

it('skips physical preamble lines before parsing CSV and keeps original line numbers across cuts', async () => {
    for (const sBreak of ['\r\n', '\n', '\r']) {
        const sText = ['\uFEFF"stray, quote', '', 'PLC,a,b', '', 'tag::note', 'x::"two', 'lines::here"', '', 'y::ok'].join(sBreak);
        for (const sPiece of [1, 2, 3, 7, 16, 1000]) {
            expect(await read(testFile('a.csv', sText), { skipRows: 3, separator: '::' }, undefined, sPiece)).toEqual({
                columns: ['tag', 'note'],
                rows: [
                    ['x', 'two' + sBreak + 'lines::here'],
                    ['y', 'ok'],
                ],
                lines: [6, 9],
            });
        }
    }
});

it('counts a split CRLF only once, including before quoted data without a header', async () => {
    const sFile = testFile('a.csv', 'one\rtwo\nthree\r\n"one\ntwo",b\r\nc,d');
    for (const sPiece of [1, 2, 3, 7, 16, 1000]) {
        expect(await read(sFile, { header: false, skipRows: 3, separator: '' }, undefined, sPiece)).toEqual({
            columns: ['Column 1', 'Column 2'],
            rows: [
                ['one\ntwo', 'b'],
                ['c', 'd'],
            ],
            lines: [4, 6],
        });
    }
    expect(await read(sFile, { skipRows: 20 })).toEqual({ columns: [], rows: [], lines: [] });
});

it('ignores metadata when detecting a preset and reads a tab file with an empty first line', async () => {
    const sFile = testFile('a.tsv', '\uFEFF"unclosed,a,b\r\n\r\na\tb\r\n1\t2\r\n');
    expect(await detectOptions(sFile, undefined, 2)).toEqual({ separator: '\t', encoding: 'utf-8' });
    expect(await read(sFile, { separator: '\t', skipRows: 2 }, undefined, 1)).toEqual({ columns: ['a', 'b'], rows: [['1', '2']], lines: [4] });
    expect((await read(testFile('a.csv', 'a,b\n1,2'), { skipRows: -1, separator: '' })).rows).toEqual([['1', '2']]);
});

it('names the columns itself when the first row is data', async () => {
    expect(await read(testFile('a.tsv', '1\t2\n3\t4'), { separator: '\t', header: false })).toEqual({
        columns: ['Column 1', 'Column 2'],
        rows: [
            ['1', '2'],
            ['3', '4'],
        ],
        lines: [1, 2],
    });
});

it("puts another file's columns in the first one's order", async () => {
    expect((await read(testFile('b.csv', 'b,a\n1,2\n3\n'), {}, ['a', 'b'])).rows).toEqual([['2', '1'], ['3']]);
});

it('reads JSON arrays and JSON Lines, with every digit of a number', async () => {
    const sRows = [
        ['9007199254740993', '{"x":"]}"}'],
        ['', 'b'],
    ];
    for (const [sName, sText] of [
        ['a.json', '[{"n":9007199254740993,"o":{"x":"]}"}},\n{"o":"b"}]'],
        ['a.jsonl', '{"n":9007199254740993,"o":{"x":"]}"}}\n{"o":"b"}\n'],
    ])
        for (const sPiece of [1, 5, 1000]) expect(await read(testFile(sName, sText), {}, ['n', 'o'], sPiece)).toMatchObject({ rows: sRows, lines: [1, 2] });
});

it('says where a JSON file breaks off', async () => {
    await expect(read(testFile('a.json', '[{"a":1},{"a":'))).rejects.toThrow(FileFormatError);
});

it('flattens objects on request without rounding numbers or turning array numbers into strings', async () => {
    const sObject = '{"ts":1797901200123456789,"sensor":{"ts":1797901200123456790,"meta":{"id":9007199254740993},"empty":{},"tags":[1,2],"v":-1.20e+3}}';
    for (const sName of ['a.json', 'a.jsonl']) {
        const sFile = testFile(sName, sName === 'a.json' ? '[' + sObject + ']' : sObject);
        for (const sPiece of [1, 7, 1000]) {
            expect(await read(sFile, { flattenJson: true, skipRows: 2 }, undefined, sPiece)).toEqual({
                columns: ['ts', 'sensor.ts', 'sensor.meta.id', 'sensor.empty', 'sensor.tags', 'sensor.v'],
                rows: [['1797901200123456789', '1797901200123456790', '9007199254740993', '{}', '[1,2]', '-1.20e+3']],
                lines: [1],
            });
        }
        expect((await read(sFile)).columns).toEqual(['ts', 'sensor']);
    }
});

it('escapes literal dots and backslashes so paths stay distinct in either key order', async () => {
    const sFile = testFile(
        'a.ndjson',
        '{"a.b":1,"a":{"b":2,"q\\"\\\\x":null},"arr":[9007199254740993,"42"]}\n{"a":{"b":3,"q\\"\\\\x":true},"a.b":4}',
    );
    const columns = ['a\\.b', 'a.b', 'a.q"\\\\x', 'arr'];
    const rows = [
        ['1', '2', '', '[9007199254740993,"42"]'],
        ['4', '3', 'true', ''],
    ];
    expect(await read(sFile, { flattenJson: true }, undefined, 1)).toEqual({ columns, rows, lines: [1, 2] });
    expect((await read(sFile, { flattenJson: true }, ['a.b', 'a\\.b'])).rows).toEqual([['2', '1'], ['3', '4']]);
});

it('tells the separator and the encoding from the first bytes', async () => {
    expect(await detectOptions(testFile('a.csv', 'a;b\n1,5;2\n3,5;4\n'))).toEqual({ separator: ';', encoding: 'utf-8' });
    // 이름 in CP949
    const sKorean = testFile('a.csv', new Uint8Array([0xc0, 0xcc, 0xb8, 0xa7, 0x2c, 0x61, 0x0a, 0x31, 0x2c, 0x32, 0x0a]));
    expect(await detectOptions(sKorean)).toEqual({ separator: ',', encoding: 'euc-kr' });
    expect((await read(sKorean, { encoding: 'euc-kr' })).columns).toEqual(['이름', 'a']);
});

it('distinguishes ASCII-only files from definite non-ASCII UTF-8 files during detection', async () => {
    const { detectFileOptions } = await import('./readRows');
    expect(await detectFileOptions(testFile('ascii.csv', 'a,b\n1,OK\n'))).toEqual({
        separator: ',',
        encoding: 'utf-8',
        definiteEncoding: false,
    });
    expect(await detectFileOptions(testFile('utf8.csv', 'a,b\n1,경기\n'))).toEqual({
        separator: ',',
        encoding: 'utf-8',
        definiteEncoding: true,
    });
    const sEucKr = testFile('kr.jsonl', new Uint8Array([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xb0, 0xa1, 0x22, 0x7d, 0x0a]));
    expect(await detectFileOptions(sEucKr)).toEqual({
        separator: ',',
        encoding: 'euc-kr',
        definiteEncoding: true,
    });
});
