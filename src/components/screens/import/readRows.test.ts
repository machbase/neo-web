import i18n from '@/i18n';
import { testFile } from './testFile';
import { detectOptions, holdsJson, isSupportedSeparator, readRows, type ReadOptions } from './readRows';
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

it('cuts a file of both CRLF and LF at every line', async () => {
    const sCells = [...Array(6)].map((_, i) => [`m${i}`, `${i}`]);
    for (const isFirst of [true, false])
        for (const sPiece of [1, 2, 3, 7, 1000]) {
            const sText = `name,value\n${sCells.map((aRow, i) => aRow.join(',') + (i < 2 === isFirst ? '\r\n' : '\n')).join('')}`;
            expect(await read(testFile('a.csv', sText), {}, undefined, sPiece)).toEqual({
                columns: ['name', 'value'],
                rows: sCells,
                lines: [2, 3, 4, 5, 6, 7],
            });
        }
    // the CR alone ends a line where there is no LF but in a value, which may not be read to its end yet
    for (const sPiece of [1, 6, 9, 11, 1000]) expect((await read(testFile('a.csv', 'a,b\r1,"2\n3"\r'), {}, undefined, sPiece)).rows).toEqual([['1', '2\n3']]);
    // one in quotes is the value's own
    expect(await read(testFile('a.csv', 'a,b\r\n1,"OK\r"\r\n2,"\r"\r\n3,x\r\n'))).toMatchObject({
        rows: [
            ['1', 'OK\r'],
            ['2', '\r'],
            ['3', 'x'],
        ],
        lines: [2, 4, 6],
    });
});

it('says at which line a quote is opened and not closed, however far the rows after it go', async () => {
    const said = async (aText: string, aPiece?: number) => {
        const sError = await read(testFile('a.csv', aText), {}, undefined, aPiece).catch((aError) => aError);
        return sError instanceof FileFormatError ? sError.words(i18n.t) : sError;
    };
    const sRows = 'x,1\n'.repeat(20);
    for (const sPiece of [1, 7, 1000]) {
        expect(await said(`a,b\r\nx,"1\r\n2"\r\nx,"5\r\n${sRows}`, sPiece)).toBe('The quote opened on line 4 is not closed.');
        // closed by the quote of a later row, which begins there
        expect(await said(`a,b\n"x,1\n${sRows}"y",2\n${sRows}`, sPiece)).toBe('The quote opened on line 2 is not closed.');
        expect(await said(`a,b\n"1\n2","5\n${sRows}`, sPiece)).toBe('The quote opened on line 3 is not closed.');
    }
    expect(await said('a,b\n1,2\n"')).toBe('The quote opened on line 3 is not closed.');
    // a careless quote within its line, and lines within a whole one
    expect((await read(testFile('a.csv', 'a,b\n"5" pipe","say ""hi""\nthere"\n6" pipe,1\n'))).rows).toEqual([
        ['5" pipe', 'say "hi"\nthere'],
        ['6" pipe', '1'],
    ]);
    expect((await read(testFile('a.csv', 'a,b\n1,"He said "stop" and\nthen left"\n"5" pipe","5"" pipe\nlong"\n'))).rows).toEqual([
        ['1', 'He said "stop" and\nthen left'],
        ['5" pipe', '5" pipe\nlong'],
    ]);
    // read with another file's separator, it is the columns that are wrong
    expect((await read(testFile('a.csv', 'a;b\r\n"1";"first\r\nsecond"\r\n'))).columns).toEqual(['a;b']);
    expect((await read(testFile('a.csv', '"a";"b"\r\n"x";1.5\r\n"y";2.5\r\n'))).columns).toEqual(['a";"b']);
    // in one that is, the lines after it would be lost in a value
    expect(await said('\na,b\n1,"x"; y\n2,z\n3,"w"\n')).toBe('The quote opened on line 3 is not closed.');
    // closed, with something after it at the end of the file
    for (const sEnd of [' ', '\t', '\r'])
        expect((await read(testFile('a.csv', `a,b\n1,"x"\n2,"y"${sEnd}`))).rows).toEqual([
            ['1', 'x'],
            ['2', 'y'],
        ]);
});

it('says so of a quote that a large file never closes', async () => {
    const sError = await read(
        testFile('a.csv', `a,b\n"1\n2","5\n${'x,1234567890123456789012345678901234567890123456789012345678901\n'.repeat(560_000)}`),
    ).catch((aError) => aError);
    expect(sError.words(i18n.t)).toBe('The quote opened on line 3 is not closed.');
});

it('tells the encoding by the first letter that is not English, however late it comes', async () => {
    const sEnglish = 'name,v\n' + 'motor,1\n'.repeat(40_000);
    const sLate = {
        // 정상 in CP949
        'euc-kr': Uint8Array.from([...new TextEncoder().encode(sEnglish), 0xc1, 0xa4, 0xbb, 0xf3, 0x2c, 0x32, 0x0a]),
        'utf-8': new TextEncoder().encode(`${sEnglish}정상,2\n`),
    };
    for (const [aEncoding, aBytes] of Object.entries(sLate)) {
        const sFile = testFile('a.csv', aBytes);
        expect(await detectOptions(sFile)).toMatchObject({ encoding: 'utf-8', definiteEncoding: false });
        // cut in the middle of the letter, before it, and not at all
        for (const sPiece of [aBytes.length - 6, aBytes.length - 7, aBytes.length - 8, 100_000, 1 << 20]) {
            const sError = await read(sFile, { strictUtf8: true }, undefined, sPiece).catch((aError) => aError);
            if (aEncoding === 'utf-8') expect(sError.rows.pop()).toEqual(['정상', '2']);
            else expect(sError).toMatchObject({ encoding: 'euc-kr' });
        }
        expect((await read(sFile, { encoding: aEncoding as 'utf-8' })).rows).toHaveLength(40_001);
    }
    // a few broken bytes among letters that are UTF-8 do not make it another encoding
    const sBroken = Uint8Array.from([...new TextEncoder().encode('name,v\n정상,1\n중지,2\n'), 0xff, 0x2c, 0x33, 0x0a]);
    expect(await read(testFile('a.csv', sBroken), { strictUtf8: true }).catch((aError) => aError)).toMatchObject({ encoding: 'utf-8' });
    // the first bytes that are looked at end in the middle of that letter
    const sBefore = 'name,v\n'.padEnd((1 << 18) - 1, 'motor,1\n');
    const sCut = testFile('a.csv', Uint8Array.from([...new TextEncoder().encode(sBefore), 0xc1, 0xa4, 0xbb, 0xf3, 0x2c, 0x32, 0x0a]));
    expect((await detectOptions(sCut)).definiteEncoding).toBe(false);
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
    expect(await detectOptions(sFile, undefined, 2)).toMatchObject({ separator: '\t', encoding: 'utf-8' });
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
    expect(await detectOptions(testFile('a.csv', 'a;b\n1,5;2\n3,5;4\n'))).toMatchObject({ separator: ';', encoding: 'utf-8', splits: true });
    expect((await detectOptions(testFile('a.csv', 'a;b\r\n\r\n1,5;2\n3,5;4\n'))).separator).toBe(';');
    expect((await detectOptions(testFile('a.csv', 'at;speed, m/s;note\n1;1,5;ok\n2;1,6;ok\n3;2;ok\n4;1,7\n5;1,8;ok\n6;1,9\n7;2,1;ok\n'))).separator).toBe(';');
    // a row that is cut short does not tell
    expect((await detectOptions(testFile('a.csv', 'a;b\n1,5;2\n3,5\n3,5;4\n5,5;4\n'))).separator).toBe(';');
    // 이름 in CP949
    const sKorean = testFile('a.csv', new Uint8Array([0xc0, 0xcc, 0xb8, 0xa7, 0x2c, 0x61, 0x0a, 0x31, 0x2c, 0x32, 0x0a]));
    expect(await detectOptions(sKorean)).toMatchObject({ separator: ',', encoding: 'euc-kr', splits: true });
    // a letter that was cut in two
    const sCut = new TextEncoder().encode('이름,상태\n정상,운전\n정지,');
    expect((await detectOptions(testFile('a.csv', Uint8Array.from([...sCut, 0xec, 0x9a, 0x0a])))).encoding).toBe('utf-8');
    // lines of words, with as many commas as each has
    expect((await detectOptions(testFile('a.txt', 'over heat, slowed, stopped\nstarted\nslowed, started\ncalled\n'))).splits).toBe(false);
    expect((await detectOptions(testFile('a.csv', '"note, of the day"\n"a, b"\nc\n'))).splits).toBe(false);
    expect((await detectOptions(testFile('a.txt', '{"time":1,"value":2}\n{"time":2,"value":3}\n'))).splits).toBe(false);
    expect((await read(sKorean, { encoding: 'euc-kr' })).columns).toEqual(['이름', 'a']);
});

it('distinguishes ASCII-only files from definite non-ASCII UTF-8 files during detection', async () => {
    expect(await detectOptions(testFile('ascii.csv', 'a,b\n1,OK\n'))).toMatchObject({
        separator: ',',
        encoding: 'utf-8',
        definiteEncoding: false,
    });
    expect(await detectOptions(testFile('utf8.csv', 'a,b\n1,경기\n'))).toMatchObject({
        separator: ',',
        encoding: 'utf-8',
        definiteEncoding: true,
    });
    const sEucKr = testFile('kr.jsonl', new Uint8Array([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xb0, 0xa1, 0x22, 0x7d, 0x0a]));
    expect(await detectOptions(sEucKr)).toMatchObject({
        separator: ',',
        encoding: 'euc-kr',
        definiteEncoding: true,
    });
});

it.each([
    ['{"a":1}\n{"a":2}\n', true],
    ['\uFEFF\n [\n{"a":"}"},\n{"a":2}]', true],
    ['{"a":1}', true],
    [`{"a":"${'x'.repeat(70_000)}"}\n`, true],
    ['a,b\n1,2\n', false],
    ['{a},1\n{b},2\n', false],
    ['{"a":1},2\n', false],
    ['{"a":1\n', false],
    ['[10:00] start, ok\n', false],
    ['[1,2]\n[3,4]\n', false],
    ['1\n2\n', false],
    ['', false],
])('tells whether a text file holds JSON: %#', async (aText, aHolds) => {
    expect(await holdsJson(testFile('a.txt', aText))).toBe(aHolds);
});
