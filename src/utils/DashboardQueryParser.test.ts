import { TqlChartParser } from './DashboardTqlChartParser';
import { fullTypingConditions, GetFilterWhere, tagFilterLiteral } from './dashboardConditions';
import { typedFilterSql } from './dashboardFilterOperators';
import { variableMatcher } from './dashboardVariableText';
import { DefaultTagTableOption } from './eChartHelper';
import { enterFullTyping } from './fullTypingDateBin';
import { parseDashboardSeries, variableValueConverter, mathValueConverter } from './DashboardQueryParser';

test.each([
    [5, "A'1", "'A''1'"], [5, 'TAG1', "'TAG1'"], [5, "'T2'", "'''T2'''"], [20, '42', '42'],
] as const)('form and generated SQL use the catalog type %s for a differently cased tag column (%s)', (type, tag, literal) => {
    const form = { ...DefaultTagTableOption, table: 'SYS.T', name: 'name', tag, value: 'VALUE', tableInfo: [['NAME', type]] };
    const generated = { ...form, customFullTyping: enterFullTyping(form) };
    const { slots } = parseDashboardSeries('line', 'TIME_VALUE', [form, generated], [], [], [],
        { start: 1, end: 2, interval: { IntervalType: 'min', IntervalValue: 1 } });
    expect(slots[0].query.sql).toContain('name in (' + literal + ')');
    expect(slots[1].query.sql).toContain('name IN (' + literal + ')');
});

test.each([
    ['rack/a', "'rack/a'"], ['site/A-1', "'site/A-1'"], ["UPPER('a')", "UPPER('a')"], ['1,2', '1,2'], ['42', '42'],
])('collapsed form and generated SQL agree on %s without column metadata', (tag, literal) => {
    const form = { ...DefaultTagTableOption, table: 'SYS.T', tag, value: 'VALUE' };
    const generated = { ...form, customFullTyping: enterFullTyping(form) };
    const { slots } = parseDashboardSeries('line', 'TIME_VALUE', [form, generated], [], [], [],
        { start: 1, end: 2, interval: { IntervalType: 'min', IntervalValue: 1 } });
    expect(generated.customFullTyping.text).toContain('NAME IN (' + literal + ')');
    expect(slots[0].query.sql).toContain('NAME in (' + literal + ')');
    expect(slots[1].query.sql).toContain('NAME IN (' + literal + ')');
});

describe('tag form evidence without column metadata', () => {
    const auto = { column: 'DEVICE', operator: 'in', value: "A'1", useFilter: true, typingValue: "DEVICE in ('A''1')" };
    const block = { ...DefaultTagTableOption, table: 'SYS.T', userName: 'SYS', type: 'tag', name: 'DEVICE', useCustom: true,
        values: [{ value: 'READING', alias: 'series', aggregator: 'value' }], time: 'TIME', tableInfo: undefined };
    test.each([true, false])('quotes only the generated row of a mixed list (first %s)', first => {
        const legacy = { ...auto, value: "'T2'", typingValue: '' };
        const filter = [...(first ? [auto, legacy] : [legacy, auto]), { ...auto, column: 'READING', value: '42', typingValue: '' }];
        const source = { ...block, filter };
        const expected = [first ? "DEVICE in ('A''1','T2')" : "DEVICE in ('T2','A''1')", 'READING in (42)'];
        const { slots } = parseDashboardSeries('geomap', 'TIME_VALUE', [source], [], [], [],
            { start: 1, end: 2, interval: { IntervalType: 'min', IntervalValue: 1 } });
        expect(slots[0].query.sql).toContain(expected.join(' AND '));
        expect(fullTypingConditions(source)).toEqual(expected);
        expect(GetFilterWhere(filter, true, source)).toBe(expected.join(' AND '));
    });
    test.each([
        { type: undefined }, { type: 'tag', tableInfo: [] }, { type: 'tag', tableInfo: [['OTHER', 5]] },
    ])('uses the original row before variable substitution with %p', overrides => {
        const row = { ...auto, value: '{{tag}}', typingValue: "DEVICE in ('{{tag}}')" };
        const source = { ...block, ...overrides, filter: [row] };
        expect(GetFilterWhere([row], true, source, variableMatcher([{ key: '{{tag}}', value: "A'1" }]))).toBe("DEVICE in ('A''1')");
        const spaced = { ...auto, value: 'T 1', typingValue: "DEVICE in ('T 1')" };
        expect(tagFilterLiteral({ ...source, filter: [spaced] }, 'DEVICE', 'T 1', spaced)).toBe('T 1');
    });
    test.each([
        ["'T2'", "'T2'"], ["'A','B'", "'A','B'"], [" 'A,B' , 'O''Reilly' ", " 'A,B' , 'O''Reilly' "],
        ['{{tag}}', "'T2'"], ["'A' || 'B'", "'''A'' || ''B'''"],
    ])('quotes a legacy form value %s once after substitution', (value, literal) => {
        const row = { ...auto, value, typingValue: typedFilterSql('DEVICE', 'in', value, true) };
        const source = { ...block, filter: [row] };
        const variables = variableMatcher([{ key: '{{tag}}', value: "'T2'" }]);
        const { slots } = parseDashboardSeries('geomap', 'TIME_VALUE', [source], [], [], [],
            { start: 1, end: 2, interval: { IntervalType: 'min', IntervalValue: 1 } }, undefined, false, variables);
        expect(slots[0].query.sql).toContain('DEVICE in (' + literal + ')');
        if (value !== '{{tag}}') expect(fullTypingConditions(source)).toEqual(['DEVICE in (' + literal + ')']);
        expect(row.value).toBe(value);
    });
    test('keeps quote characters in a known string column and in explicit SQL', () => {
        const row = { ...auto, value: "'T2'", typingValue: "DEVICE in ('''T2''')" };
        expect(GetFilterWhere([row], true, { ...block, tableInfo: [['DEVICE', 5]] })).toBe(row.typingValue);
        expect(GetFilterWhere([{ ...row, useTyping: true }], true, block)).toBe(row.typingValue);
    });
    test.each([['TAG1', "'TAG1'"], ["A'1", "'A''1'"], ['{{tag}}', "'T 1'"], ['1.2e3', '1.2e3']])(
        'handles %s without a generated preview', (value, expected) => {
            const row = { ...auto, value, typingValue: '' };
            const variables = variableMatcher([{ key: '{{tag}}', value: 'T 1' }]);
            expect(GetFilterWhere([row], true, block, variables)).toBe('DEVICE in (' + expected + ')');
        }
    );
    test.each([
        { type: 'log' }, { type: 'vir_tag' }, { name: 'NAME' }, { tableInfo: [['DEVICE', 20]] },
        { tableInfo: [['device', 20]] }, { tableInfo: {} },
    ])('does not infer string type for %p', overrides => {
        const row = { ...auto, value: '42', typingValue: "DEVICE in ('42')" };
        expect(GetFilterWhere([row], true, { ...block, ...overrides })).toBe('DEVICE in (42)');
    });
    test.each(["'T2'", '1,2', "UPPER('a')", '42'])('preserves legacy SQL and collapsed values %s', value => {
        const row = { ...auto, value };
        expect(GetFilterWhere([row], true, block)).toBe('DEVICE in (' + value + ')');
        expect(GetFilterWhere([row], false, block)).toBe('DEVICE in (' + value + ')');
    });
    test('collapsed tags ignore hidden form SQL even when it matches the current tag', () => {
        const row = { ...auto, value: '1,2', typingValue: "DEVICE in ('1,2')" };
        const source = { ...block, useCustom: false, filter: [row] };
        expect(GetFilterWhere([row], false, source)).toBe('DEVICE in (1,2)');
        expect(tagFilterLiteral(source, 'DEVICE', row.value)).toBeUndefined();
    });
    test.each([undefined, [], {}, [['OTHER', 5]]])('empty selection stays an empty literal without a known column (%p)', tableInfo => {
        const row = { ...auto, value: '{{tag}}', typingValue: '' };
        expect(GetFilterWhere([row], true, { ...block, tableInfo }, variableMatcher([{ key: '{{tag}}', value: '' }]))).toBe("DEVICE in ('')");
    });
});

test('a distance axis ignores even an explicit legacy whole-second preference', () => {
    const time = { axis: 'distance' as const, start: 1, end: 300, exactMilliseconds: false, interval: { IntervalType: 'value', IntervalValue: 10 } };
    expect(variableValueConverter('{{from_ms}}', time)).toBe(1);
    expect(variableValueConverter('{{to_ms}}', time)).toBe(300);
    expect(variableValueConverter('{{to_ms}}', { ...time, axis: 'time' })).toBe(0);
});

test.each([
    ['괄호 포함 - 공백 X', 'value(0)* 10', 'value(0) * 10'],
    ['괄호 포함 - 공백 1', `value (0) * 10`, 'value(0)  * 10'],
    ['괄호 포함 - 공백 n', `value   (0) * 10`, 'value(0)  * 10'],
    ['괄호 포함 - 내부 공백 n', `value(  0  ) * 10`, 'value(0)  * 10'],
    ['VALUE-NUMBER - 공백 X', 'value0* 10', 'value(0) * 10'],
    ['VALUE-NUMBER - 공백 1', 'value 0* 10', 'value(0) * 10'],
    ['VALUE-NUMBER - 공백 n', 'value           0* 10', 'value(0) * 10'],
    ['VALUE-OPERATOR - 공백 X', 'value* 10', 'value(0) * 10'],
    ['VALUE-OPERATOR - 공백 1', 'value * 10', 'value(0) * 10'],
    ['VALUE-OPERATOR - 공백 n', 'value      * 10', 'value(0) * 10'],
    ['VALUE-NUMBER-OPERATOR - 공백 X', 'value0* 10', 'value(0) * 10'],
    ['VALUE-NUMBER-OPERATOR - 공백 1', 'value 0* 10', 'value(0) * 10'],
    ['VALUE-NUMBER-OPERATOR - 공백 n', 'value      0* 10', 'value(0) * 10'],
    ['MULTI-VALUE', 'value * value', 'value(0) * value(0) '],
])('FORMULA - %s', (_, aFormula, expected) => {
    expect(mathValueConverter('0', aFormula)).toEqual(expected);
});

test('fractional milliseconds produce integer nanosecond SQL bounds and template variables', () => {
    const block = { ...DefaultTagTableOption, userName: 'SYS', table: 'SYS.SENSOR', tag: 'x',
        type: 'tag', name: 'NAME', value: 'VALUE', time: 'TIME', aggregator: 'avg', timeType: 6 };
    const time = { start: 1733270400123.5, end: 1733270400234.5, exactMilliseconds: true, interval: { IntervalType: 'sec', IntervalValue: 1 } };
    const { slots } = parseDashboardSeries('line', 'TIME_VALUE', [block], [], [], [{ useBlockList: [0] }], time);
    expect(slots[0].query.sql).toContain('BETWEEN 1733270400123500000 AND 1733270400234500000');
    expect(variableValueConverter('{{from_ns}}', time)).toBe('1733270400123500000');
    expect(variableValueConverter('{{to_ns}}', time)).toBe('1733270400234500000');
});

test.each([
    ['_ARRIVAL_TIME', { from: '', to: '' }, 'DURATION FROM FROM_TIMESTAMP(1234500000) TO FROM_TIMESTAMP(2345500000)'],
    ['TIME', { from: '-1s', to: '1s' }, 'DURATION FROM FROM_TIMESTAMP(234500000) TO FROM_TIMESTAMP(3345500000)'],
])('log durations use integer ns for %s', (column, duration, expected) => {
    const block = { ...DefaultTagTableOption, type: 'log', table: 'SYS.LOG', userName: 'SYS', time: column, duration };
    const time = { start: 1234.5, end: 2345.5, interval: { IntervalType: 'sec', IntervalValue: 1 } };
    const { slots } = parseDashboardSeries('line', 'TIME_VALUE', [block], [], [], [{ useBlockList: [0] }], time);
    expect(slots[0].query.sql).toContain(expected);
});

test.each([
    [1796342400001 + 1 / 64, '1796342400001015.625', '1796342400001015625'],
    [1796342400001 + 5 / 32, '1796342400001156.25', '1796342400001156250'],
    [1796342400001, '1796342400001000', '1796342400001000000'],
    [-0.000125, '-0.125', '-125'], [0, '0', '0'],
] as const)('microseconds and nanoseconds name the same timestamp at %s ms', (ms, us, ns) => {
    const time = { start: ms, end: ms, exactMilliseconds: true, interval: { IntervalType: 'sec', IntervalValue: 1 } };
    for (const edge of ['from', 'to']) {
        expect(variableValueConverter(`{{${edge}_us}}`, time)).toBe(us);
        expect(variableValueConverter(`{{${edge}_ns}}`, time)).toBe(ns);
    }
});

test('non-group TQL variables preserve sub-second numeric board ranges', () => {
    const start = Date.parse('2026-09-21T12:00:01.163Z');
    const end = Date.parse('2026-09-21T12:00:01.839Z');
    const time = { start, end, interval: { IntervalType: 'sec', IntervalValue: 1 } };
    expect(variableValueConverter('{{from_ms}}', time)).toBe(start);
    expect(variableValueConverter('{{to_ms}}', time)).toBe(end);
    expect(variableValueConverter('{{from_ns}}', time)).toBe(`${start}000000`);
    expect(variableValueConverter('{{to_ns}}', time)).toBe(`${end}000000`);
});

test('ms-suffixed and mixed numeric/ms-suffixed ranges convert without NaN', () => {
    const start = 1789992001160;
    const end = 1789992001839;
    for (const range of [
        { start: `${start}ms`, end: `${end}ms` },
        { start, end: `${end}ms` },
    ]) {
        const time = { ...range, interval: { IntervalType: 'sec', IntervalValue: 1 } };
        expect(variableValueConverter('{{from_ms}}', time)).toBe(start);
        expect(variableValueConverter('{{to_ms}}', time)).toBe(end);
        expect(variableValueConverter('{{from_ns}}', time)).toBe(`${start}000000`);
        expect(variableValueConverter('{{to_ns}}', time)).toBe(`${end}000000`);
    }
});

test('TQL file parameters use the existing seconds boundary unless the range requests milliseconds', () => {
    const chart = { path: 'my.tql', params: [{ name: '$from_ms', value: 'f' }, { name: '$to_ms', value: 't' }] };
    const url = (time: Parameters<typeof TqlChartParser>[1]) => TqlChartParser(chart, time, { IntervalType: 'sec', IntervalValue: 1 }, []);
    const range = { start: 3123, end: 6456 };
    expect(url(range)).toBe('my.tql?f=3000&t=6000');
    expect(url({ ...range, exactMilliseconds: true })).toBe('my.tql?f=3123&t=6456');
    expect(url({ start: '3123ms', end: '6456ms' })).toBe('my.tql?f=3123&t=6456');
});
