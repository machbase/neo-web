import './testFile';
import i18n from '@/i18n';
import { convert, describeColumns, type TargetColumn } from './convert';
import { detectTimeFormat, formatTime, parseTime } from './importTime';
import { say } from './text';

const TIME = { format: 'iso', zone: 'Asia/Seoul' } as const;
const to = (aText: string, aColumn: Partial<TargetColumn>) => {
    const sConverted = convert(aText, { name: 'C', type: 'VARCHAR', ...aColumn }, TIME);
    return 'reason' in sConverted ? { reason: say(sConverted.reason, i18n.t) } : sConverted;
};

it('keeps every nanosecond of a time, in the zone it is read in', () => {
    expect(parseTime('2026-12-22 10:00:00.123456789', 'iso', 'Asia/Seoul')).toBe('1797901200123456789');
    expect(parseTime('2026-12-22T01:00:00Z', 'iso', 'Asia/Seoul')).toBe('1797901200000000000');
    expect(parseTime('20261222100000', 'compact', 'Asia/Seoul')).toBe('1797901200000000000');
    expect(parseTime('1797901200.5', 's', 'UTC')).toBe('1797901200500000000');
    expect(parseTime('1797901200123', 'ms', 'UTC')).toBe('1797901200123000000');
    expect(parseTime('1797901200123456', 'us', 'UTC')).toBe('1797901200123456000');
    expect(parseTime('1797901200123456789', 'ns', 'UTC')).toBe('1797901200123456789');
    expect(formatTime('1797901200123456789', 'Asia/Seoul')).toBe('2026-12-22 10:00:00.123456789');
});

it('refuses a date that does not exist', () => {
    for (const sText of ['2026-02-30 00:00:00', '2026-12-22 25:00:00', '2026122199', 'N/A'])
        expect(parseTime(sText, 'iso', 'UTC') ?? parseTime(sText, 'compact', 'UTC')).toBeUndefined();
});

it('tells a time from a number by its size and name, past a few bad values', () => {
    const sTimes = Array.from({ length: 20 }, (_, i) => String(1797901200 + i));
    expect(detectTimeFormat('ts', [...sTimes, 'N/A'])).toBe('s');
    expect(
        detectTimeFormat(
            'ts',
            sTimes.map((aTime) => `${aTime}000`),
        ),
    ).toBe('ms');
    // the first of a clock that was not set yet
    expect(detectTimeFormat('ts', ['0', ...sTimes])).toBe('s');
    expect(detectTimeFormat('amount', sTimes)).toBeUndefined();
});

// the engine takes these without a word and saves something else
it('leaves out what the engine would cut or wrap', () => {
    expect(to('가나다', { size: 9 })).toEqual({ value: '가나다' });
    expect(to('가나다', { size: 8 })).toEqual({ reason: 'Longer than 8 bytes' });
    expect(to('70000', { type: 'SHORT' })).toEqual({ reason: 'Out of range for SHORT' });
    // the value a SHORT writes for NULL
    expect(to('-32768', { type: 'SHORT' })).toEqual({ reason: 'Out of range for SHORT' });
    expect(to('1e50', { type: 'FLOAT' })).toEqual({ reason: 'Out of range for FLOAT' });
    expect(to('NaN', { type: 'DOUBLE' })).toEqual({ reason: 'Not a number' });
    expect(to('12345', { type: 'DECIMAL', size: 6, scale: 2 })).toEqual({ reason: 'Out of range for DECIMAL' });
});

it('reads an empty value as NULL, unless the row cannot do without it', () => {
    expect(to(' ', { type: 'DOUBLE' })).toEqual({ value: null });
    expect(to('', { needed: 'tag' })).toEqual({ reason: 'Empty, but it is the tag name' });
    expect(to('5.0', { type: 'INTEGER' })).toEqual({ value: '5' });
    expect(to('5.5', { type: 'INTEGER' })).toEqual({ reason: 'Not a whole number' });
});

it('tells what each column holds', () => {
    const sRows = [
        ['a', '2026-12-22 10:00:00', '1', '1.5', '007', '{"x":1}'],
        ['b', '2026-12-22 10:00:01', '2', '2', '010', '[]'],
    ];
    expect(describeColumns(['s', 't', 'n', 'v', 'code', 'j'], sRows).map(({ type }) => type)).toEqual([
        'VARCHAR',
        'DATETIME',
        'LONG',
        'DOUBLE',
        'VARCHAR',
        'JSON',
    ]);
});
