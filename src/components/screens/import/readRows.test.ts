import i18n from '@/i18n';
import { testFile } from './testFile';
import { detectOptions, readRows, type ReadOptions } from './readRows';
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
        expect(await detectOptions(sFile)).toMatchObject({ encoding: 'utf-8', isPlain: true });
        // cut in the middle of the letter, before it, and not at all
        for (const sPiece of [aBytes.length - 6, aBytes.length - 7, aBytes.length - 8, 100_000, 1 << 20]) {
            const onEncoding = jest.fn();
            let sLast: string[] = [];
            let sCount = 0;
            for await (const { rows } of readRows(sFile, { ...OPTIONS, onEncoding }, undefined, undefined, sPiece)) {
                sCount += rows.length;
                sLast = rows[rows.length - 1] ?? sLast;
            }
            expect(onEncoding.mock.calls).toEqual([[aEncoding]]);
            expect(sLast).toEqual(['정상', '2']);
            expect(sCount).toBe(40_001);
        }
    }
    // the first bytes that are looked at end in the middle of that letter
    const sBefore = 'name,v\n'.padEnd((1 << 18) - 1, 'motor,1\n');
    const sCut = testFile('a.csv', Uint8Array.from([...new TextEncoder().encode(sBefore), 0xc1, 0xa4, 0xbb, 0xf3, 0x2c, 0x32, 0x0a]));
    expect((await detectOptions(sCut)).isPlain).toBe(true);
    // to the end of it, and in what is read whole, nothing is left to tell
    const onEncoding = jest.fn();
    for await (const { columns } of readRows(testFile('a.csv', sEnglish), { ...OPTIONS, onEncoding })) expect(columns).toEqual(['name', 'v']);
    expect(onEncoding).not.toHaveBeenCalled();
    expect((await detectOptions(testFile('a.csv', 'a,b\n1,2\n'))).isPlain).toBeUndefined();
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

it('tells the separator and the encoding from the first bytes', async () => {
    expect(await detectOptions(testFile('a.csv', 'a;b\n1,5;2\n3,5;4\n'))).toEqual({ separator: ';', encoding: 'utf-8', splits: true });
    expect((await detectOptions(testFile('a.csv', 'a;b\r\n\r\n1,5;2\n3,5;4\n'))).separator).toBe(';');
    expect((await detectOptions(testFile('a.csv', 'at;speed, m/s;note\n1;1,5;ok\n2;1,6;ok\n3;2;ok\n4;1,7\n5;1,8;ok\n6;1,9\n7;2,1;ok\n'))).separator).toBe(';');
    // a row that is cut short does not tell
    expect((await detectOptions(testFile('a.csv', 'a;b\n1,5;2\n3,5\n3,5;4\n5,5;4\n'))).separator).toBe(';');
    // 이름 in CP949
    const sKorean = testFile('a.csv', new Uint8Array([0xc0, 0xcc, 0xb8, 0xa7, 0x2c, 0x61, 0x0a, 0x31, 0x2c, 0x32, 0x0a]));
    expect(await detectOptions(sKorean)).toEqual({ separator: ',', encoding: 'euc-kr', splits: true });
    // a letter that was cut in two
    const sCut = new TextEncoder().encode('이름,상태\n정상,운전\n정지,');
    expect((await detectOptions(testFile('a.csv', Uint8Array.from([...sCut, 0xec, 0x9a, 0x0a])))).encoding).toBe('utf-8');
    // lines of words, with as many commas as each has
    expect((await detectOptions(testFile('a.txt', 'over heat, slowed, stopped\nstarted\nslowed, started\ncalled\n'))).splits).toBe(false);
    expect((await detectOptions(testFile('a.csv', '"note, of the day"\n"a, b"\nc\n'))).splits).toBe(false);
    expect((await detectOptions(testFile('a.txt', '{"time":1,"value":2}\n{"time":2,"value":3}\n'))).splits).toBe(false);
    expect((await read(sKorean, { encoding: 'euc-kr' })).columns).toEqual(['이름', 'a']);
});
