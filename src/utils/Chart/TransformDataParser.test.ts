import { scanTransformFormula, TRX_PARSER, TRX_REPLACE_LIST } from './TransformDataParser';
import { variableMatcher } from '../dashboardVariableText';

// #1566 (F-82): a panel holds up to 12 query blocks, and each can be named by its letter in a Transform formula.
const queries = Array.from({ length: 12 }, (_, idx) => ({ idx, sql: `SELECT TIME, VALUE FROM T WHERE NAME = 't${idx}'`, tql: '' }));
const transform = (aBlockIdx: number, aFormula: string) => ({ id: 'tr', alias: aFormula, color: '#000', value: aFormula, valid: true, isVisible: true, selectedBlockIdxList: [aBlockIdx] });

describe('quoted Transform placeholders', () => {
    const vars = variableMatcher([{ key: '{{factor}}', value: '7' }, { key: '{{end}}', value: '\n TXT `' }]);
    test.each(["'{{'", '"{{"', '`{{`', '`<<TXT\nx `B`\nTXT`', '`<<TXT\nx `{{\nTXT`', '`<<TXT\nTXT`'])('keeps %s separate from the next variable', literal => {
        const input = `D * (strHasPrefix(${literal}, "{") ? {{factor}} : 1)`;
        expect(scanTransformFormula(transform(3, input), 1, vars)).toEqual({ value: input.replace('D', 'value(1)').replace('{{factor}}', '7'), unresolved: false });
    });
    test.each(["'{{ {{factor}}'", '"{{ {{factor}}"', '`{{ {{factor}}`', '`<<TXT\n{{ {{factor}}\nTXT`'])('expands just the complete placeholder inside %s', literal => {
        const item = transform(0, `A * (strHasPrefix(${literal}, "x") ? {{factor}} : 1)`);
        const value = item.value.replace('A', 'value(1)').replaceAll('{{factor}}', '7');
        expect(scanTransformFormula(item, 1, vars)).toEqual({ value, unresolved: false });
        expect(TRX_PARSER('line', 'TIME_VALUE', [item], queries, undefined, false, vars)[1][0].query).toContain(value);
    });
    test.each([
        '{<<TAG\n{ text\nTAG}', '{<< 태그_2\r\nx TAG} B { {\r\n\t태그_2 }',
        '`<<\u0085TAG\nx `B`\nTAG`', '`<<\uFEFFTAG\nx`', '{<<\u0085TAG\n{ B\nTAG}',
    ])('keeps Neo raw string boundaries in %s', literal => {
        const item = transform(0, `A + ${literal} + {{factor}}`);
        const value = `value(1) + ${literal} + 7`;
        expect(scanTransformFormula(item, 1, vars)).toEqual({ value, unresolved: false });
        expect(TRX_PARSER('line', 'TIME_VALUE', [item], queries, undefined, false, vars)[1][0].query).toContain(value);
    });
    test.each([
        ['{<<TAG\n{{factor}}\nTAG}', '{<<TAG\n7\nTAG}'],
        ['{pre{{factor}}post}', '{pre7post}'], ['{{{factor}}}', '{7}'], ['{B}', '{B}'],
        ['{<<TAG\r\n{ B {{factor}}\r\n\tTAG }', '{<<TAG\r\n{ B 7\r\n\tTAG }'],
        ['{<<TAG\nx{{factor}}}', '{<<TAG\nx7}'],
        ['{pre{{split}}post}', '"pre}{post"'], ['{x{{open}}}', '"x{"'],
        ['{<<TAG\r\nx{{end}}\r\nTAG}', '"x\\n TAG }\\n"'],
        ['{x{{once}}}', '{x{{factor}}}'],
    ])('expands brace string %s once without changing its boundaries', (literal, expected) => {
        const keys = variableMatcher([
            { key: '{{factor}}', value: '7' }, { key: '{{split}}', value: '}{' }, { key: '{{open}}', value: '{' },
            { key: '{{end}}', value: '\r\n TAG }' }, { key: '{{once}}', value: '{{factor}}' }, { key: 'B', value: 'bad' },
        ]);
        const item = transform(0, 'A + ' + literal);
        const value = 'value(1) + ' + expected;
        expect(scanTransformFormula(item, 1, keys)).toEqual({ value, unresolved: false });
        for (const saved of [false, true]) {
            expect(TRX_PARSER('line', 'TIME_VALUE', [item], queries, undefined, saved, keys)[1][0].query).toContain(value);
        }
        expect(item.value).toBe('A + ' + literal);
    });
    test.each(['{x{{missing}}}', '{<<TAG\n{{missing}}\nTAG}'])('preserves and reports an unresolved variable in %s', literal => {
        expect(scanTransformFormula(transform(0, literal), 1, vars)).toEqual({ value: literal, unresolved: true });
    });
    test('rejects an unclosed brace after substitution', () => {
        expect(scanTransformFormula(transform(0, '{pre{{factor}}'), 1, vars)).toBeUndefined();
    });
    test('preserves raw text, CRLF, indentation and inner backticks around a substitution', () => {
        const source = 'D + `<< 태그_2 \r\nx `B` {{factor}}\r\n\t태그_2 `';
        expect(scanTransformFormula(transform(3, source), 1, vars)?.value).toBe(source.replace('D', 'value(1)').replace('{{factor}}', '7'));
    });
    test('quotes just the body if the inserted text creates an early closing line', () => {
        const item = transform(3, 'D + `<<TXT\nx{{end}} B\nTXT`');
        expect(scanTransformFormula(item, 1, vars)?.value).toBe('value(1) + "x\\n TXT ` B\\n"');
    });
    test.each(['D + `<<TXT\nx `B`\nOTHER`', 'D + `<<TXT\nx TXT`', 'D + `<<TXT\nx `'])('rejects the unterminated tag in %s', source => {
        expect(scanTransformFormula(transform(3, source), 1, vars)).toBeUndefined();
    });
});

test('400 registered names separated by minus signs are read in one pass', () => {
    const keys = variableMatcher([{ key: 'A-B', value: '4' }]);
    const lookup = jest.fn(keys.matchAt);
    const item = transform(3, 'D*' + Array(400).fill('A-B').join('-'));
    const start = performance.now();
    const result = scanTransformFormula(item, 1, { ...keys, matchAt: lookup });
    const elapsed = performance.now() - start;
    expect(result?.value).toBe('value(1)*' + Array(400).fill('4').join('-'));
    const positions = lookup.mock.calls.map(([, index]) => index);
    expect(positions.length).toBeGreaterThanOrEqual(400);
    expect(new Set(positions).size).toBe(positions.length);
    expect(elapsed).toBeLessThan(100);
});

test('a registered compound name leaves spaced subtraction, function indexes and selected block letters intact', () => {
    const keys = variableMatcher([
        { key: 'A', value: 'bad' }, { key: 'B', value: 'bad' }, { key: 'A-B', value: '11' },
        { key: 'value', value: 'bad' }, { key: '1', value: 'bad' },
    ]);
    const item = { ...transform(0, 'A-B + A - B + value(1)'), selectedBlockIdxList: [0, 1] };
    expect(scanTransformFormula(item, 1, keys)?.value).toBe('11 + value(1) - value(2) + value(1)');
    expect(scanTransformFormula(transform(0, 'B'), 1, keys)).toBeUndefined();
});

describe.each(['editor', 'public'])('%s Transform letters', surface => {
    const previous = window.location.href;
    beforeEach(() => window.history.replaceState(null, '', surface === 'public' ? '/web/ui/board/A.dsh' : '/web/ui/'));
    afterEach(() => window.history.replaceState(null, '', previous));
    const vars = variableMatcher([
        { key: 'A', value: 'BAD' }, { key: 'value', value: '17' }, { key: 'Y', value: '2' },
        { key: 'RATE', value: '4' }, { key: '{{mode}}', value: 'Y' }, { key: '{{text}}', value: "O'Brien\\A{{mode}}" },
        { key: '{{raw}}', value: 'A`B"\\' },
    ]);
    test.each([
        ['D * A-B-C', 'value(1) * 7'], ['D * A-1', 'value(1) * 3'], ['D * L-FACTOR.x', 'value(1) * 2'],
        ['D * 2025-Q1', 'value(1) * 7'], ['D * A--B', 'value(1) * 7'],
        ['D * A-B', 'value(1) * 11'],
    ])('resolves the whole CSV key before checking a block letter in %s', (source, expected) => {
        const keys = variableMatcher([
            { key: 'A-B', value: '11' }, { key: 'A-B-C', value: '7' }, { key: 'A-1', value: '3' }, { key: 'L-FACTOR.x', value: '2' },
            { key: '2025-Q1', value: '7' }, { key: 'Q1', value: '1' }, { key: 'A--B', value: '7' },
        ]);
        const item = transform(3, source);
        const [, trx] = TRX_PARSER('line', 'TIME_VALUE', [item], queries, undefined, false, keys);
        expect(trx).toHaveLength(1);
        expect(trx[0]?.query).toContain('MAPVALUE(1, ' + expected + ')');
        expect(item.value).toBe(source);
    });
    test.each(['A-B', 'A - B'])('without a matching compound key %s subtracts two selected series', source => {
        const item = { ...transform(0, source), selectedBlockIdxList: [0, 1] };
        const [, trx] = TRX_PARSER('line', 'TIME_VALUE', [item], queries, undefined, false, vars);
        expect(trx[0]?.query).toContain('MAPVALUE(1, ' + source.replace('A', 'value(1)').replace('B', 'value(2)') + ')');
        expect(trx[0]?.query).toContain(surface === 'public' ? '/db/tql' : '/web/api/tql');
        expect(TRX_PARSER('line', 'TIME_VALUE', [transform(3, 'B')], queries, undefined, false, vars)[1]).toHaveLength(0);
    });
    test.each([
        ['A * RATE-FACTOR', 'value(1) * 4'],
        ['A * RATE.K', 'value(1) * 4'],
        ['A * RATE-B', 'value(1) * 4'],
        ['A * RATE-FACTOR-FACTOR', 'value(1) * 4-1'],
        ['A * RATE-FACTORIAL + XRATE.K + RATE.K2', 'value(1) * 3-FACTORIAL + XRATE.K + RATE.K2'],
        ['A * RATE.KRATE.K', 'value(1) * RATE.KRATE.K'],
        ['A + RATE.K(1) + RATE-FACTOR(2)', 'value(1) + RATE.K(1) + 3-FACTOR(2)'],
        ["A + 'RATE.K' + [RATE-FACTOR] + {RATE.K} /* RATE.K */", "value(1) + 'RATE.K' + [RATE-FACTOR] + {RATE.K} /* RATE.K */"],
        ['A * RATE-NEST', 'value(1) * RATE.K'],
    ])('matches the longest CSV key in %s once', (source, expected) => {
        const keys = variableMatcher([
            { key: 'RATE', value: '3' }, { key: 'FACTOR', value: '1' }, { key: 'RATE-FACTOR', value: '4' },
            { key: 'RATE.K', value: '4' }, { key: 'RATE-B', value: '4' }, { key: 'RATE-NEST', value: 'RATE.K' },
        ]);
        const item = transform(0, source);
        const [, trx] = TRX_PARSER('line', 'TIME_VALUE', [item], queries, undefined, false, keys);
        expect(trx).toHaveLength(1);
        expect(trx[0]?.query).toContain('MAPVALUE(1, ' + expected + ')');
        expect(item.value).toBe(source);
    });
    test.each([
        ["A * ('{{mode}}' == 'Y' ? 2 : 1)", "value(1) * ('Y' == 'Y' ? 2 : 1)"],
        ["A + 'A' + 'A''B' + '{{text}}'", "value(1) + 'A' + 'A''B' + 'O\\'Brien\\\\A{{mode}}'"],
        ['A + "A\\"B" + `A` + `{{mode}}`', 'value(1) + "A\\"B" + `A` + `Y`'],
        ['A + `pre{{raw}}post`', 'value(1) + "preA`B\\"\\\\post"'],
        ['A + "{{raw}}"', 'value(1) + "A`B\\"\\\\"'],
        ['A + value(1) + $A + [A] + RATE + Y', 'value(1) + value(1) + $A + [A] + 4 + 2'],
        ["A /* B '{{mode}}' */ + 1 // C\n", "value(1) /* B '{{mode}}' */ + 1 // C\n"],
        ["A + {B} + 'O\\'Brien' + 'RATE'", "value(1) + {B} + 'O\\'Brien' + 'RATE'"],
    ])('validates and compiles the same original formula %s', (source, expected) => {
        const item = transform(0, source);
        const [, trx] = TRX_PARSER('line', 'TIME_VALUE', [item], queries, undefined, false, vars);
        expect(TRX_PARSER('line', 'TIME_VALUE', [item], queries, undefined, false)[1]).toHaveLength(1);
        expect(trx[0]?.query).toContain('MAPVALUE(1, ' + expected + ')');
        expect(item.value).toBe(source);
    });

    test.each(["'A", '"A', '`A', "A + B + 'B'", "A + 'x\\'"])('rejects %s before either query or alias is emitted', source => {
        const item = transform(0, source);
        expect(TRX_PARSER('line', 'TIME_VALUE', [item], queries, undefined, false)[1]).toHaveLength(0);
        expect(TRX_PARSER('line', 'TIME_VALUE', [item], queries, undefined, false, vars)).toEqual([[], []]);
    });

    test('every one of the 12 blocks has a letter', () => {
        expect(TRX_REPLACE_LIST).toHaveLength(12);
        expect(TRX_REPLACE_LIST[11]).toBe('L');
    });

    test.each([
        [10, 'K * 2'],
        [11, 'L * 2'],
    ])('block %i written as %s becomes value(1)', (aBlockIdx, aFormula) => {
        const [, trx]: any = TRX_PARSER('line', 'TIME_VALUE', [transform(aBlockIdx, aFormula)] as any, queries, undefined, false);
        expect(trx[0].query).toContain('MAPVALUE(1, value(1) * 2)');
        expect(trx[0].query).toContain(`'t${aBlockIdx}'`);
    });
});
