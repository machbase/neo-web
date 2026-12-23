import type { AlignedRow } from '@/api/repository/studio';
import { compareVersions } from '../library/compareVersions';
import {
    alikeText,
    chartGroups,
    cleanDecimalText,
    decodeStudio,
    differenceAt,
    differencePoints,
    differenceTextAt,
    digitsFor,
    effectiveDiff,
    emptySetup,
    encodeStudio,
    formatExactValue,
    formatSigned,
    formatToldValue,
    hasConflictingUnits,
    largestOf,
    normalizeDiff,
    sharedDiffUnit,
    sharedPeriod,
    sourceLabel,
    sourcePoints,
    stepChoices,
    stepName,
    stepWords,
    studioStep,
    unitGroups,
    wholeIntervals,
    type StudioSetup,
} from './studioModel';

const HOUR = 3_600_000;
const MINUTE = 60_000;
const tag = (aTag: string) => ({ database: 'MACHBASEDB', user: 'SYS', table: 'T', tag: aTag });
const table = (aTable: string, aValue?: string) => ({ database: 'MACHBASEDB', user: 'SYS', table: aTable, ...(aValue ? { value: aValue } : {}) });
const setup = (aOver: Partial<StudioSetup> = {}): StudioSetup => ({ ...emptySetup(), sources: [tag('a'), { stage: 'SYS.PLC', path: 'x/b.csv' }], ...aOver });

describe('the document', () => {
    it('is the same text for the same analysis, keeps v1 compatibility, and round-trips table, layout and diff', () => {
        const sSetup = setup({
            sources: [tag('a'), table('ALARMS', 'TEMP'), { stage: 'SYS.PLC', path: 'x/b.csv' }],
            period: [1, 2],
            interval: MINUTE,
            missing: 'keep',
            layout: 'split',
            diff: { base: 2, metric: 'max' },
        });
        expect(decodeStudio(encodeStudio(sSetup))).toEqual(sSetup);
        const { tag: sTag, ...sRest } = tag('a');
        expect(encodeStudio(setup({ sources: [{ tag: sTag, ...sRest }] }))).toBe(encodeStudio(setup({ sources: [tag('a')] })));
        // Legacy v1 document with missing: "drop" stays "drop"
        expect(decodeStudio('{"version":1,"sources":[{"database":"MACHBASEDB","user":"SYS","table":"T","tag":"a"}],"period":"1h","interval":0,"missing":"drop"}').missing).toBe(
            'drop',
        );
        // Baseline diff round-trips cleanly; all 2+ source setups default to base 0 avg, and unknown modes fall back to default
        const sBase = setup({
            sources: [tag('a'), tag('b'), tag('c')],
            diff: { base: 1, metric: 'max' },
        });
        expect(decodeStudio(encodeStudio(sBase))).toEqual(sBase);
        expect(normalizeDiff({ mode: 'off' }, 2)).toBeUndefined();
        expect(effectiveDiff(undefined, 2)).toEqual({ base: 0, metric: 'avg' });
        expect(effectiveDiff(undefined, 3)).toEqual({ base: 0, metric: 'avg' });
        expect(normalizeDiff({ base: 0, metric: 'avg' }, 2)).toBeUndefined();
        expect(normalizeDiff({ base: 0, metric: 'avg' }, 3)).toBeUndefined();
        expect(normalizeDiff({ base: 0, metric: 'max' }, 2)).toEqual({ base: 0, metric: 'max' });
        // Legacy v1 pair diff `{ left, right, metric }` migrates `right` -> `base`
        expect(normalizeDiff({ left: 2, right: 1, metric: 'max' }, 3)).toEqual({ base: 1, metric: 'max' });
        expect(normalizeDiff({ left: 1, right: 0, metric: 'avg' }, 2)).toBeUndefined();
        expect(
            decodeStudio(
                JSON.stringify({
                    version: 1,
                    sources: [tag('a'), tag('b'), tag('c')],
                    period: '1h',
                    interval: 0,
                    missing: 'all',
                    diff: { left: 2, right: 1, metric: 'max' },
                }),
            ).diff,
        ).toEqual({ base: 1, metric: 'max' });
    });

    it('falls back where a setting cannot be read, and refuses what is not an analysis', () => {
        expect(decodeStudio('{"sources":[],"period":[5,1],"interval":-1,"missing":"x","layout":"bogus","diff":{"left":0,"right":0}}')).toEqual(emptySetup());
        expect(() => decodeStudio('{}')).toThrow();
        expect(() => decodeStudio('{"sources":[{"tag":"a"}]}')).toThrow();
        expect(() => decodeStudio('text')).toThrow();
    });

    it('tells versions apart by their sources and settings', () => {
        const sOld = encodeStudio(setup());
        const sNew = encodeStudio(setup({ sources: [tag('a'), tag('c')], period: '6h' }));
        const sNames = compareVersions('analysis', sOld, sNew)?.parts?.map(({ how, part }) => [how, part.name]);
        expect(sNames).toEqual(
            expect.arrayContaining([
                ['added', 'c'],
                ['removed', 'b.csv'],
            ]),
        );
        expect(compareVersions('analysis', sOld, sOld)).toBeUndefined();
    });

    it('disambiguates labels by place when different bases share a name, and by column when same base has multiple columns', () => {
        const sTwo = [
            { ...tag('m1'), value: 'TEMP' },
            { ...tag('m1'), value: 'VIB' },
            tag('m2'),
        ];
        expect(sTwo.map((aSource) => sourceLabel(aSource, sTwo))).toEqual(['m1 · TEMP', 'm1 · VIB', 'm2']);

        const sTables = [
            { database: 'MACHBASEDB', user: 'SYS', table: 'ALARMS', value: 'TEMP' },
            { database: 'MACHBASEDB', user: 'OTHER', table: 'ALARMS', value: 'TEMP' },
        ];
        expect(sTables.map((aSource) => sourceLabel(aSource, sTables))).toEqual(['ALARMS (MACHBASEDB.SYS)', 'ALARMS (MACHBASEDB.OTHER)']);

        const sFiles = [
            { stage: 'SYS.PLC', path: 'a/log.csv' },
            { stage: 'SYS.PLC', path: 'b/log.csv' },
        ];
        expect(sFiles.map((aSource) => sourceLabel(aSource, sFiles))).toEqual(['a/log.csv', 'b/log.csv']);
    });
});

describe('the period', () => {
    it('uses the union for all, intersection for drop, and base for keep', () => {
        expect(
            sharedPeriod(
                [
                    [0, 10 * HOUR],
                    [2 * HOUR, 8 * HOUR],
                ],
                '1h',
                'drop',
            ),
        ).toMatchObject({ range: [7 * HOUR, 8 * HOUR], endsBy: 1, isCut: false });
        expect(
            sharedPeriod(
                [
                    [0, 10 * HOUR],
                    [2 * HOUR, 8 * HOUR],
                ],
                '24h',
                'drop',
            ),
        ).toMatchObject({ range: [2 * HOUR, 8 * HOUR], isCut: true });
        expect(
            sharedPeriod(
                [
                    [0, 10 * HOUR],
                    [2 * HOUR, 8 * HOUR],
                ],
                '24h',
                'keep',
            ).range,
        ).toEqual([0, 8 * HOUR]);
        // all spans [min starts, max ends] even when sources do not overlap
        expect(
            sharedPeriod(
                [
                    [0, HOUR],
                    [2 * HOUR, 3 * HOUR],
                ],
                '24h',
                'all',
            ),
        ).toMatchObject({ whole: [0, 3 * HOUR], range: [0, 3 * HOUR], endsBy: 1 });
        expect(
            sharedPeriod(
                [
                    [0, 10 * HOUR],
                    [2 * HOUR, 8 * HOUR],
                ],
                '1h',
                'all',
            ),
        ).toMatchObject({ whole: [0, 10 * HOUR], range: [9 * HOUR, 10 * HOUR], endsBy: 0, isCut: false });
    });

    it('is none without a time in common in drop, keeps base span in keep, and handles outside periods', () => {
        expect(
            sharedPeriod(
                [
                    [0, HOUR],
                    [2 * HOUR, 3 * HOUR],
                ],
                '1h',
                'drop',
            ).range,
        ).toBeUndefined();
        // Disjoint sources in keep still keep the base source's span for both typed and preset periods
        expect(
            sharedPeriod(
                [
                    [0, HOUR],
                    [2 * HOUR, 3 * HOUR],
                ],
                [0, HOUR],
                'keep',
            ),
        ).toMatchObject({ whole: [0, HOUR], range: [0, HOUR], endsBy: 0 });
        expect(
            sharedPeriod(
                [
                    [0, HOUR],
                    [2 * HOUR, 3 * HOUR],
                ],
                '1h',
                'keep',
            ),
        ).toMatchObject({ whole: [0, HOUR], range: [0, HOUR], endsBy: 0 });
        expect(sharedPeriod([], '1h', 'drop').whole).toBeUndefined();
        const sOutside = sharedPeriod([[0, HOUR]], [2 * HOUR, 3 * HOUR], 'drop');
        expect(sOutside).toMatchObject({ whole: [0, HOUR], range: undefined });
    });

    it('is the part dragged over, cut to what there is', () => {
        expect(sharedPeriod([[0, HOUR]], '1h', 'drop', [HOUR / 2, 2 * HOUR]).range).toEqual([HOUR / 2, HOUR]);
    });
});

it('picks an interval no shorter than the time between values', () => {
    expect(studioStep([0, HOUR], 1000)).toBe(MINUTE);
    expect(studioStep([0, 24 * HOUR], 1000)).toBe(5 * MINUTE);
    expect(studioStep([0, 24 * HOUR], 30 * MINUTE)).toBeGreaterThanOrEqual(30 * MINUTE * 0.9);
    expect(stepChoices([0, HOUR])).toContain(1000);
    expect(stepChoices([0, 7 * 24 * HOUR])).not.toContain(MINUTE);
    expect([stepName(MINUTE), stepName(30 * MINUTE), stepName(100)]).toEqual(['1 minute', '30 minutes', '100 milliseconds']);
});

describe('the whole intervals', () => {
    const clock = (aText: string) => Date.parse(`2026-12-22T${aText}Z`);
    const filled = (aFrom: string, aTo: string, spacing = 1000) => ({ range: [clock(aFrom), clock(aTo)] as [number, number], spacing });
    const whole = (aFilled: ReturnType<typeof filled>[], aPeriod: StudioSetup['period'] = '1h', aStep = MINUTE, missing: StudioSetup['missing'] = 'drop') =>
        wholeIntervals(aFilled, { period: aPeriod, missing }, undefined, aStep, 0)?.map((aAt) => new Date(aAt).toISOString().slice(11, 19));

    it('are as many as the period has, without the few seconds at either end', () => {
        expect(whole([filled('19:41:55', '21:11:55')])).toEqual(['20:11:00', '21:11:00']);
        expect(whole([filled('19:41:55', '21:11:59')])).toEqual(['20:12:00', '21:12:00']);
        expect(whole([filled('20:30:30', '21:11:55')])).toEqual(['20:31:00', '21:11:00']);
    });

    it('count one with its only value in it', () => {
        expect(whole([filled('20:30:00', '21:11:00', MINUTE)])).toEqual(['20:30:00', '21:12:00']);
        expect(whole([filled('20:30:58', '21:11:58', MINUTE)])).toEqual(['20:30:00', '21:12:00']);
        expect(whole([filled('20:30:10', '20:30:10', 0)])).toEqual(['20:30:00', '20:31:00']);
    });

    it('ends at union bounds for all, common end for drop, and base for keep', () => {
        const sTwo = [filled('19:00:00', '21:11:55'), filled('19:30:00', '20:59:30')];
        expect(whole(sTwo)).toEqual(['19:59:00', '20:59:00']);
        expect(whole(sTwo, '1h', MINUTE, 'all')).toEqual(['20:11:00', '21:11:00']);
        const sTyped: [number, number] = [clock('20:10:20'), clock('21:05:30')];
        expect(whole(sTwo, sTyped)).toEqual(['20:11:00', '20:59:00']);
        expect(whole(sTwo, sTyped, MINUTE, 'keep')).toEqual(['20:11:00', '21:05:00']);
        expect(whole(sTwo, sTyped, MINUTE, 'all')).toEqual(['20:11:00', '21:05:00']);
        expect(whole(sTwo, [clock('20:00:00'), clock('20:29:59')])).toEqual(['20:00:00', '20:30:00']);
    });

    it('are none when the values are all inside of one, including two short sources in all, and preserves a short source beside a long one', () => {
        expect(whole([filled('20:30:10', '20:30:40')])).toBeUndefined();
        // Two short sources in `all` must return undefined (so fallback uses actual span), never an empty gap between them
        expect(whole([filled('20:00:10', '20:00:40'), filled('20:10:10', '20:10:40')], '1h', MINUTE, 'all')).toBeUndefined();
        // Long source + short source in `all` must include the short source's containing bucket
        expect(whole([filled('20:00:00', '20:05:00'), filled('20:10:10', '20:10:40')], '1h', MINUTE, 'all')).toEqual(['20:00:00', '20:11:00']);
        // Disjoint keep still uses base source's whole intervals
        expect(whole([filled('19:00:00', '20:00:00'), filled('21:00:00', '22:00:00')], '1h', MINUTE, 'keep')).toEqual(['19:00:00', '20:00:00']);
    });
});

describe('what is drawn', () => {
    const one = (aValue: number, aRaw?: string) => ({
        average: aValue,
        min: aValue - 1,
        max: aValue + 1,
        rawAverage: aRaw ?? String(aValue),
        rawMin: String(aValue - 1),
        rawMax: String(aValue + 1),
    });
    const rows: AlignedRow[] = [
        { at: 0, values: [one(3), one(1)] },
        { at: MINUTE, values: [one(4), undefined] },
        { at: 2 * MINUTE, values: [one(1), one(5)] },
    ];

    it('breaks the line where a source has nothing, and starts at the edge', () => {
        expect(sourcePoints(rows, 1, MINUTE, 500).map(({ at, value }) => [at, value])).toEqual([
            [500, 1],
            [MINUTE, null],
            [2 * MINUTE, 5],
        ]);
        expect(sourcePoints(rows, 0, MINUTE, 0)[0]).toEqual({ at: 0, value: 3, low: 2, high: 4 });
        expect(sourcePoints([rows[0], rows[1], { ...rows[2], at: 9 * MINUTE }], 0, MINUTE, 0).map(({ value }) => value)).toEqual([3, 4, null, 1]);
    });

    it('computes exact decimal differences without IEEE-754 tails for avg and max, and honors diff direction', () => {
        const sPrecisionRow: AlignedRow = {
            at: 0,
            values: [
                { average: 1, min: 1, max: 10, rawAverage: '1', rawMin: '1', rawMax: '10' },
                { average: 1.0000004, min: 1, max: 2.5, rawAverage: '1.0000004', rawMin: '1', rawMax: '2.5' },
            ],
        };
        expect(differenceTextAt(sPrecisionRow, { left: 0, right: 1, metric: 'avg' })).toBe('-0.0000004');
        expect(differenceTextAt(sPrecisionRow, { left: 1, right: 0, metric: 'avg' })).toBe('0.0000004');
        expect(differenceTextAt(sPrecisionRow, { left: 0, right: 1, metric: 'max' })).toBe('7.5');
        expect(differenceAt(sPrecisionRow, { left: 0, right: 1, metric: 'avg' })).toBe(-0.0000004);
        expect(formatSigned(-0.0000004, 2, '-0.0000004')).toBe('−0.0000004');
    });

    it('keeps the largest difference of the shorter intervals', () => {
        const sPoints = differencePoints(
            rows,
            [
                [0, 1],
                [30_000, 7],
                [2 * MINUTE, -4],
            ],
            MINUTE,
            0,
        );
        expect(sPoints[0]).toEqual({ at: 0, value: 2, low: 1, high: 7 });
        expect(sPoints[1].value).toBeNull();
        expect(
            largestOf([
                [0, 3],
                [1, -5],
                [2, 4],
            ]),
        ).toEqual([1, -5]);
        expect(largestOf([])).toBeUndefined();
    });

    it('groups explicit units honestly without assigning another source unit to a unitless file, and supports layout toggle', () => {
        // Explicit conflicting units split, unitless file keeps empty unit label
        expect(unitGroups(['mm/s', undefined, 'bar', 'mm/s'])).toEqual([
            { unit: 'mm/s', at: [0, 3] },
            { unit: '', at: [1] },
            { unit: 'bar', at: [2] },
        ]);
        // Single explicit unit + unitless file overlays without forcing 'bar' onto the file
        expect(unitGroups([undefined, 'bar'])).toEqual([{ unit: '', at: [0, 1] }]);
        expect(unitGroups(['mm/s', 'mm/s'])).toEqual([{ unit: 'mm/s', at: [0, 1] }]);

        expect(chartGroups(['mm/s', 'bar'], 'single')).toEqual([{ unit: '', at: [0, 1] }]);
        expect(chartGroups(['mm/s', 'mm/s'], 'split')).toEqual([
            { unit: 'mm/s', at: [0] },
            { unit: 'mm/s', at: [1] },
        ]);
        expect(hasConflictingUnits('mm/s', 'bar')).toBe(true);
        expect(hasConflictingUnits('mm/s', undefined)).toBe(false);
        expect(sharedDiffUnit('mm/s', undefined)).toBe('');
        expect(sharedDiffUnit('mm/s', 'mm/s')).toBe('mm/s');
    });

    it('cleans genuine SQL AVG binary-float noise without erasing 15-digit measurements, DECIMAL strings, or 1/3', () => {
        const sNoisySmall = Number('4.0000000000000007e-7');
        expect(cleanDecimalText('22.459999999999997', 22.459999999999997)).toBe('22.46');
        expect(cleanDecimalText('0.0000004', 4e-7)).toBe('0.0000004');
        expect(cleanDecimalText('4.0000000000000007e-7', sNoisySmall)).toBe('0.0000004');
        expect(cleanDecimalText('1.0000004', 1.0000004)).toBe('1.0000004');
        expect(cleanDecimalText('9007199254740993', Number('9007199254740993'))).toBe('9007199254740993');
        // Exact 15-digit & 16-digit measurements and high-precision DECIMAL strings must stay intact
        expect(cleanDecimalText('12345678901234.5', 12345678901234.5)).toBe('12345678901234.5');
        expect(cleanDecimalText('12345678901234.4', 12345678901234.4)).toBe('12345678901234.4');
        expect(cleanDecimalText('1.00000000000001', 1.00000000000001)).toBe('1.00000000000001');
        expect(cleanDecimalText('1.0000000000000001', Number('1.0000000000000001'))).toBe('1.0000000000000001');
        expect(cleanDecimalText('0.3333333333333333', 1 / 3)).toBe('0.3333333333333333');
        expect(formatExactValue('4.0000000000000007e-7', sNoisySmall, () => '0')).toBe('0.0000004');
        expect(formatExactValue('9007199254740993', Number('9007199254740993'), () => 'bad')).toBe('9,007,199,254,740,993');
        const sNoiseRow: AlignedRow = {
            at: 0,
            values: [
                { average: 22.459999999999997, min: 22.4, max: 22.5, rawAverage: '22.459999999999997', rawMin: '22.4', rawMax: '22.5' },
                { average: 22.19, min: 22.1, max: 22.3, rawAverage: '22.19', rawMin: '22.1', rawMax: '22.3' },
            ],
        };
        expect(differenceTextAt(sNoiseRow, { left: 0, right: 1, metric: 'avg' })).toBe('0.27');
        const sExactDiffRow: AlignedRow = {
            at: 0,
            values: [
                { average: 12345678901234.5, min: 0, max: 1.00000000000001, rawAverage: '12345678901234.5', rawMin: '0', rawMax: '1.00000000000001' },
                { average: 12345678901234.4, min: 0, max: 1, rawAverage: '12345678901234.4', rawMin: '0', rawMax: '1' },
            ],
        };
        expect(differenceTextAt(sExactDiffRow, { left: 0, right: 1, metric: 'avg' })).toBe('0.1');
        expect(differenceTextAt(sExactDiffRow, { left: 0, right: 1, metric: 'max' })).toBe('0.00000000000001');
    });

    it('writes as many digits as tell the values apart, never turns tiny non-zero diffs into 0, and ranks huge integers accurately', () => {
        expect(formatSigned(0.0452, digitsFor([0.0452, -0.142]))).toBe('+0.045');
        expect(formatSigned(4e-10, 9, '0.0000000004')).toBe('+0.0000000004');
        // no more digits than the values it is between are told with, however many the server sent
        expect(formatSigned(181.3448, 0, '181.3448')).toBe('+181.34');
        expect(formatSigned(0.0155, digitsFor([0.0155, -0.2]), '0.0155')).toBe('+0.016');
        expect(formatSigned(-7.5, 0, '-7.5')).toBe('−7.5');
        expect(formatSigned(75, 0, '75')).toBe('+75');
        expect(formatSigned(Number('9007199254740993.125'), 0, '9007199254740993.125')).toBe('+9,007,199,254,740,993.125');
        // the tail of a division is no more exact for being long
        expect(formatSigned(-0.2066433333333331, digitsFor([-0.2066433333333331, -0.1]), '-0.2066433333333331')).toBe('−0.207');
        expect(formatSigned(-0.2066433333333331, 0, '-0.2066433333333331')).toBe('−0.207');
        expect(formatSigned(0.0000123333333333, 2)).toBe('+0.0000123');
        expect(formatSigned(-1e-20, 9, '-0.00000000000000000001')).toBe('−0.00000000000000000001');
        expect(
            largestOf([
                [0, 9007199254740992, '9007199254740992'],
                [1, Number('9007199254740993'), '9007199254740993'],
            ]),
        ).toEqual([1, Number('9007199254740993'), '9007199254740993']);
        expect(stepWords(MINUTE, 'max')).toContain('max');
        expect(digitsFor([100, 900])).toBe(0);
        expect(digitsFor([])).toBe(0);
    });
});

describe('numbers to be read at a glance', () => {
    it('leaves the tail of a division out, and no digit that was written', () => {
        expect(formatToldValue('2.3395833333333333e-7', 2.3395833333333333e-7)).toBe('0.000000234');
        expect(formatToldValue('0.0000004', 0.0000004)).toBe('0.0000004');
        expect(formatToldValue('9007199254740993', Number('9007199254740993'))).toBe('9,007,199,254,740,993');
        expect(formatToldValue('2.217393333333333', 2.217393333333333)).toBe('2.22');
        expect(formatToldValue(undefined, undefined)).toBe('–');
    });
    it('gives a column as many digits all along, and each value in full beside it', () => {
        const sRaws = ['2.217393333333333', '2.69', '-0.4'];
        const sColumn = alikeText([...sRaws.map((raw) => ({ value: Number(raw), raw })), undefined]);
        expect(sColumn.map((aOne) => aOne?.text)).toEqual(['2.22', '2.69', '−0.40', undefined]);
        expect(sColumn[0]?.exact).toBe('2.217393333333333');
        expect(alikeText([{ value: 3 }, { value: 1200 }]).map((aOne) => aOne?.text)).toEqual(['3', '1,200']);
        // not told as 0
        expect(alikeText([{ value: 0.0000004, raw: '0.0000004' }, { value: 5.5 }])[0]?.text).toBe('0.0000004');
    });
});
