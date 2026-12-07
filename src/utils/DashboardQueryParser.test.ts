import { DefaultTagTableOption } from './eChartHelper';
import { DashboardQueryParser, variableValueConverter, mathValueConverter } from './DashboardQueryParser';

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
    const [queries] = DashboardQueryParser('line', 'TIME_VALUE', [block], [], [], [{ useBlockList: [0] }], time);
    expect(queries[0].sql).toContain('BETWEEN 1733270400123500000 AND 1733270400234500000');
    expect(variableValueConverter('{{from_ns}}', time)).toBe('1733270400123500000');
    expect(variableValueConverter('{{to_ns}}', time)).toBe('1733270400234500000');
});

test.each([
    ['_ARRIVAL_TIME', { from: '', to: '' }, 'DURATION FROM FROM_TIMESTAMP(1234500000) TO FROM_TIMESTAMP(2345500000)'],
    ['TIME', { from: '-1s', to: '1s' }, 'DURATION FROM FROM_TIMESTAMP(234500000) TO FROM_TIMESTAMP(3345500000)'],
])('log durations use integer ns for %s', (column, duration, expected) => {
    const block = { ...DefaultTagTableOption, type: 'log', table: 'SYS.LOG', userName: 'SYS', time: column, duration };
    const time = { start: 1234.5, end: 2345.5, interval: { IntervalType: 'sec', IntervalValue: 1 } };
    const [queries] = DashboardQueryParser('line', 'TIME_VALUE', [block], [], [], [{ useBlockList: [0] }], time);
    expect(queries[0].sql).toContain(expected);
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
