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
    expect(await detectOptions(testFile('a.csv', 'a;b\n1,5;2\n3,5;4\n'))).toEqual({ separator: ';', encoding: 'utf-8' });
    // 이름 in CP949
    const sKorean = testFile('a.csv', new Uint8Array([0xc0, 0xcc, 0xb8, 0xa7, 0x2c, 0x61, 0x0a, 0x31, 0x2c, 0x32, 0x0a]));
    expect(await detectOptions(sKorean)).toEqual({ separator: ',', encoding: 'euc-kr' });
    expect((await read(sKorean, { encoding: 'euc-kr' })).columns).toEqual(['이름', 'a']);
});
