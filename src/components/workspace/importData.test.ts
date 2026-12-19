import {
    batchBody,
    createSQL,
    epochNanos,
    mappings,
    parseFile,
    suggestedMode,
    suggestedUnit,
    validateInput,
} from './importData';

test('CSV mapping preserves quoted fields, exact times and invalid row numbers', () => {
    const d = parseFile('VALUE,NAME,TIME\n1.2,"P,1",1797663400795039199\nBAD,P2,1797663400795039200\n2.3,P3\n', 's.csv');
    expect(suggestedMode(d)).toBe('TAG');
    const fields = mappings(d, 'TAG', []);
    expect(fields.map((m) => m.index)).toEqual([1, 2, 0]);
    const items = validateInput(d, fields, 'ns', 'utc');
    expect(items[0].values).toEqual(['P,1', 1797663400795039199n, 1.2]);
    expect(items[1]).toMatchObject({ number: 2, error: expect.stringContaining('numeric') });
    expect(items[2].error).toContain('3 fields');
    expect(batchBody(['DB', 'SYS', 'A'], ['NAME', 'TIME', 'VALUE'], items.slice(0, 1))).toContain(
        '["P,1",1797663400795039199,1.2]',
    );
    expect(createSQL('TEST', 'TAG', fields)).toContain('TIME DATETIME BASETIME');
});
test('JSON and JSON Lines preserve integer and string literals', () => {
    const row = '{"NAME":"P1","TIME":1797663400795039199,"VALUE":1.2}';
    expect(parseFile('[' + row + ']', 'data.json').rows[0][1]).toBe('1797663400795039199');
    expect(parseFile(row + '\n' + row, 'data.jsonl').rows).toHaveLength(2);
    expect(() => parseFile('A,a\n1,2', 'bad.csv')).toThrow('distinct');
});
test('epochs and calendar times normalize down to a nanosecond', () => {
    for (const [v, unit] of [
        ['1700000000', 's'],
        ['1700000000000', 'ms'],
        ['1700000000000000', 'us'],
        ['1700000000000000000', 'ns'],
    ] as const) {
        expect(suggestedUnit(v)).toBe(unit);
        expect(epochNanos(v, unit, 'utc')).toBe(1700000000000000000n);
    }
    expect(epochNanos('2026-01-01T09:00:00.000000003+09:00', 'iso', 'utc')).toBe(
        BigInt(Date.UTC(2026, 0, 1)) * 1000000n + 3n,
    );
    expect(() => epochNanos('2026-02-29', 'iso', 'utc')).toThrow();
    expect(() => epochNanos('1797663400795039199', 's', 'utc')).toThrow();
});
test('LOG import can omit columns without shifting parameter positions', () => {
    const data = parseFile('COL1|COL2|COL3\nX|2.5|1', 'data.csv', true, '|');
    const fields = mappings(data, 'LOG', []);
    fields[1].index = -1;
    expect(createSQL('TEST', 'LOG', fields)).not.toContain('COL2');
    expect(validateInput(data, fields, 'iso', 'utc')[0].values).toEqual(['X', 1n]);
});
