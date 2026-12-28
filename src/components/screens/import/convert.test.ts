import './testFile';
import i18n from '@/i18n';
import { convert, describeColumns, describeFields, isConfiguredNull, isNullText, parseNullValues, type TargetColumn } from './convert';
import { detectTimeFormat, formatTime, normalizeTimeZone, parseCustomTime, parseTime, timeFormats, validateTimePattern, zoneOffset } from './importTime';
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

it.each(['LOCAL', 'Nowhere/Unknown'])('uses the browser zone for %s when parsing and displaying a time', (sZone) => {
    const sLocal = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const sText = '2026-01-02 12:34:56';
    const sNs = parseTime(sText, 'iso', sLocal)!;
    expect(parseTime(sText, 'iso', sZone)).toBe(sNs);
    expect(parseCustomTime('01/02/2026 12:34:56', 'MM/DD/YYYY HH:mm:ss', sZone)).toBe(sNs);
    expect(formatTime(sNs, sZone)).toBe(sText);
    expect(zoneOffset(sZone, 0)).toBe(zoneOffset(sLocal, 0));
    expect(normalizeTimeZone(sZone)).toBe(sLocal);
    expect(normalizeTimeZone('America/New_York')).toBe('America/New_York');
});

it('rejects the missing hour in spring unless the input specifies its own offset', () => {
    const sZone = 'America/New_York';
    expect(parseTime('2026-03-08 02:30:00', 'iso', sZone)).toBeUndefined();
    expect(parseTime('20260308023000', 'compact', sZone)).toBeUndefined();
    expect(parseCustomTime('03/08/2026 02:30:00', 'MM/DD/YYYY HH:mm:ss', sZone)).toBeUndefined();
    expect(parseTime('2026-03-08 02:30:00-05:00', 'iso', sZone)).toBe(parseTime('2026-03-08T07:30:00Z', 'iso', 'UTC'));
    for (const sHour of ['01:59:59', '03:00:00']) {
        const sClock = '2026-03-08 ' + sHour;
        expect(formatTime(parseTime(sClock, 'iso', sZone)!, sZone)).toBe(sClock);
    }
});

it('accepts the repeated hour in autumn and preserves its local clock time', () => {
    const sZone = 'America/New_York';
    const sClock = '2026-11-01 01:30:00';
    const sNs = parseTime(sClock, 'iso', sZone);
    expect(sNs).toBeDefined();
    expect(parseCustomTime('11/01/2026 01:30:00', 'MM/DD/YYYY HH:mm:ss', sZone)).toBe(sNs);
    expect(formatTime(sNs!, sZone)).toBe(sClock);
});

it('requires fixed widths for adjoining numeric fields', () => {
    for (const sPattern of ['YYYYMMDD', 'YYYY/M/D', 'MM/DD/YYYY HH:mm:ss', 'YYYYMMDDHHmmss']) expect(validateTimePattern(sPattern)).toBe(true);
    for (const sPattern of ['YYYYMD', 'YYYY/MD', 'YYYY-MM-DD Hm', 'YYYY-MM-DD HHm', 'YYYY-MM-DD mss', 'YYYY/M1D']) {
        expect(validateTimePattern(sPattern)).toBe(false);
    }
    expect(parseCustomTime('2026111', 'YYYYMD', 'UTC')).toBeUndefined();
});

it('reads custom times with literal punctuation, flexible whitespace, offsets and nanoseconds', () => {
    expect(timeFormats(i18n.t).map(({ value }) => value)).toEqual(['iso', 'compact', 'custom', 's', 'ms', 'us', 'ns']);
    expect(parseTime('12/22/2026   10:00:00.123456789', 'custom', TIME.zone, 'MM/DD/YYYY HH:mm:ss.S')).toBe('1797901200123456789');
    expect(parseCustomTime('26년 12월 22일 1시 0분 0초', 'YY년 M월 D일 H시 m분 s초', 'UTC')).toBe('1797901200000000000');
    expect(parseCustomTime('[1970.01.01]+00:00:00.5Z', '[YYYY.MM.DD]+HH:mm:ss.SSSSSSSSSZ', TIME.zone)).toBe('500000000');
    expect(parseCustomTime('1970-01-01 01:00+01:00', 'YYYY-MM-DD HH:mmZ', TIME.zone)).toBe('0');
    expect(parseCustomTime('1970-01-01 01:00+0100', 'YYYY-MM-DD HH:mmZ', TIME.zone)).toBeUndefined();
    for (const sOffset of ['-0100', '-01:00']) expect(parseCustomTime('1970-01-01' + sOffset, 'YYYY-MM-DDZZ', TIME.zone)).toBe('3600000000000');
    expect(parseCustomTime('19700101Z', 'YYYYMMDDZZ', TIME.zone)).toBe('0');
    expect(parseCustomTime('1969-12-31 23:59:59.999999999', 'YYYY-MM-DD HH:mm:ss.SSS', 'UTC')).toBe('-1');
    expect(parseCustomTime('2262-04-11 23:47:16.854775807', 'YYYY-MM-DD HH:mm:ss.SSS', 'UTC')).toBe('9223372036854775807');
    expect(parseCustomTime('2262-04-11 23:47:16.854775808', 'YYYY-MM-DD HH:mm:ss.SSS', 'UTC')).toBeUndefined();
    for (const sMonth of ['01', '07']) {
        const sDate = '2026-' + sMonth + '-01';
        expect(parseCustomTime(sDate, 'YYYY-MM-DD', 'America/New_York')).toBe(parseTime(sDate, 'iso', 'America/New_York'));
    }
});

it('refuses incomplete or conflicting patterns and invalid custom dates', () => {
    expect(validateTimePattern(' DD/MM/YYYY HH:mm:ss.SSSSSSSSS ZZ ')).toBe(true);
    for (const sPattern of [' ', 'YYYY-MM', 'DD-MM', 'YYYY-DD', 'YYYY-YY-M-D', 'YYYY-MM-M-D', 'YYYYMMDD HH:H', 'YYYYMMDD.SSSSSSSSSS', 'YYYYMMDD Z ZZ']) {
        expect(validateTimePattern(sPattern)).toBe(false);
    }
    expect(parseTime('1970', 'custom', 'UTC')).toBeUndefined();
    expect(parseCustomTime('2026x01x01', 'YYYY.MM.DD', 'UTC')).toBeUndefined();
    expect(parseCustomTime('2/9/2026', 'MM/DD/YYYY', 'UTC')).toBeUndefined();
    expect(parseCustomTime('2/9/2026', 'M/D/YYYY', 'UTC')).toBeDefined();
    for (const sText of ['02/30/2026 00:00:00', '04/31/2026 00:00:00', '01/01/2026 24:00:00', '01/01/2026 12:60:00', '01/01/2026 12:00:60']) {
        expect(parseCustomTime(sText, 'MM/DD/YYYY HH:mm:ss', 'UTC')).toBeUndefined();
    }
    expect(parseCustomTime('2026-01-01+24:60', 'YYYY-MM-DDZ', 'UTC')).toBeUndefined();
});

it('distinguishes explicit NULL markers from whitespace in typed text', () => {
    expect(isConfiguredNull('   ')).toBe(false);
    expect(isConfiguredNull('   ', [])).toBe(false);
    expect(isConfiguredNull('   ', ['NULL'])).toBe(false);
    expect(isConfiguredNull('  NULL  ', ['NULL'])).toBe(true);
    expect(isConfiguredNull('null', ['NULL'])).toBe(false);
    expect(isNullText('   ', [])).toBe(true);
});

it.each(['VARCHAR', 'TEXT', 'string'])('keeps a whitespace sample for typed %s only when no nonblank value is available', (type) => {
    const sFields = [{ name: 'note', type }];
    const sRows = [[''], [' N/A '], ['   '], ['\t']];
    const sOptions = { nullValues: ['N/A'] };
    expect(describeFields(sFields, sRows, [], sOptions)[0].sample).toBe('   ');
    expect(describeFields(sFields, [...sRows, ['text']], [], sOptions)[0].sample).toBe('text');
    expect(describeColumns(['note'], sRows, [], sOptions)[0].sample).toBe('');
});

it('checks DECIMAL integer digits without rounding the written value', () => {
    const sWide = { type: 'DECIMAL', size: 20, scale: 4 };
    for (const value of ['9999999999999999.9999', '-009999999999999999.9999', '+1.23', '.5', '5.', '0001.23', '-0.00', '0.01', '10000000'])
        expect(to(value, sWide)).toEqual({ value });
    for (const value of ['10000000000000000', '-1e16', '.01e18', '1e500']) expect(to(value, sWide)).toEqual({ reason: 'Out of range for DECIMAL' });
    expect(to('100000000', { type: 'DECIMAL', size: 10, scale: 1 })).toEqual({ value: '100000000' });
    expect(to('100000000', { type: 'DECIMAL', size: 10, scale: 2 })).toEqual({ reason: 'Out of range for DECIMAL' });
    expect(to('.009e+2', { type: 'DECIMAL', size: 2, scale: 2 })).toEqual({ value: '0.9' });
    expect(to('001.0', { type: 'DECIMAL', size: 2, scale: 2 })).toHaveProperty('reason');
});

it.each([
    ['+9.9999999999999999999e15', '9999999999999999.9999'],
    ['99999999999999999999E-4', '9999999999999999.9999'],
    ['-1e-2', '-0.01'],
    ['1e7', '10000000'],
    ['1e-2', '0.01'],
    ['0e500', '0'],
    ['-0.00e-500', '0'],
    ['1e-500', '0'],
    ['1e-9999999999999999999999', '0'],
])('expands %s for the DECIMAL bind without floating-point conversion', (aText, value) => {
    expect(to(aText, { type: 'DECIMAL', size: 20, scale: 4 })).toEqual({ value });
});

it.each([
    {
        size: 10, scale: 2,
        kept: ['99999999.99', '99999999.99000', '99999999.9949999', '99999998.999', '0'],
        overflow: ['99999999.995', '99999999.999', '9.9999999999e7', '1e500', '1e9999999999999999999999'],
    },
    {
        size: 20, scale: 4,
        kept: ['9999999999999999.9999', '9999999999999999.99994', '9999999999999999.99949999'],
        overflow: ['9999999999999999.99995', '9999999999999999.99999', '999999999999999999995E-5'],
    },
    { size: 10, scale: 0, kept: ['9999999999.4', '9999999998.999'], overflow: ['9999999999.5'] },
    { size: 2, scale: 2, kept: ['0.99', '0.994999', '000.99', '.0999', '0.895'], overflow: ['0.995', '.995', '9.95e-1'] },
])('checks carries after rounding either sign for DECIMAL($size, $scale)', ({ size, scale, kept, overflow }) => {
    const sColumn = { type: 'DECIMAL', size, scale };
    for (const sSign of ['', '-']) {
        for (const sValue of kept) expect(to(sSign + sValue, sColumn)).toEqual({ value: sSign + sValue });
        for (const sValue of overflow) expect(to(sSign + sValue, sColumn)).toEqual({ reason: 'Out of range for DECIMAL' });
    }
});

it('bounds exponent expansion and rejects invalid DECIMAL dimensions', () => {
    expect(to('-1e-2', { type: 'DECIMAL' })).toEqual({ value: '-0.01' });
    expect(to('1e9999999999999999999999', { type: 'DECIMAL' })).toEqual({ reason: 'Out of range for DECIMAL' });
    expect(to('0', { type: 'DECIMAL', size: 0, scale: 0 })).toEqual({ reason: 'Out of range for DECIMAL' });
    expect(to('0.0001', { type: 'DECIMAL', size: 2, scale: 3 })).toEqual({ reason: 'Out of range for DECIMAL' });
});

it('ignores only exact trimmed NULL tokens for samples, inference and conversion', () => {
    const nullValues = parseNullValues(' NULL, N/A, -, NaN,, N/A ,');
    expect(nullValues).toEqual(['NULL', 'N/A', '-', 'NaN']);
    expect(isNullText('  ', nullValues)).toBe(true);
    expect(isNullText('n/a', nullValues)).toBe(false);
    expect(convert(' N/A ', { name: 'x', type: 'DOUBLE' }, TIME, nullValues)).toEqual({ value: null });
    expect(convert(' NULL ', { name: 'x', type: 'VARCHAR', needed: 'tag' }, TIME, nullValues)).toHaveProperty('reason');
    expect(convert(' null ', { name: 'x', type: 'VARCHAR' }, TIME, nullValues)).toEqual({ value: ' null ' });
    expect(detectTimeFormat('ts', ['  ', ' - ', '1797901200'], nullValues)).toBe('s');
    const sRows = [['N/A'], ['1.5'], [' N/A '], ['2.5']];
    expect(describeColumns(['v'], sRows)[0].type).toBe('VARCHAR');
    expect(describeColumns(['v'], sRows, [5], { nullValues })[0]).toMatchObject({ type: 'DOUBLE', sample: '1.5', bytes: 5 });
});

it('uses custom time inference for suitable columns and falls back to automatic formats', () => {
    const sOptions = { timeFormat: 'custom', customTimePattern: 'DD/MM/YYYY HH:mm', timeZone: TIME.zone, nullValues: ['-'] } as const;
    const sRows = [['-', '2026-01-01'], ['22/12/2026 10:00', '2026-12-23']];
    const sGuess = describeColumns(['clock', 'date'], sRows, [], sOptions);
    expect(sGuess[0]).toMatchObject({ type: 'DATETIME', timeFormat: 'custom', sample: '22/12/2026 10:00' });
    expect(sGuess[1].timeFormat).toBe('iso');
    expect(describeFields([{ name: 'clock', type: 'VARCHAR' }], sRows, [], sOptions)[0].timeFormat).toBe('custom');
    expect(describeColumns(['clock'], sRows, [], { ...sOptions, customTimePattern: 'DD' })[0].type).toBe('VARCHAR');
    expect(convert(sRows[1][0], { name: 't', type: 'DATETIME' }, { format: 'custom', zone: TIME.zone, customPattern: sOptions.customTimePattern })).toEqual({
        value: '1797901200000000000',
    });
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
