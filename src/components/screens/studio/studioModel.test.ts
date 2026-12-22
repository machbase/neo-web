import type { AlignedRow } from '@/api/repository/studio';
import { compareVersions } from '../library/compareVersions';
import {
    decodeStudio,
    differencePoints,
    digitsFor,
    emptySetup,
    encodeStudio,
    formatSigned,
    largestOf,
    sharedPeriod,
    sourcePoints,
    stepChoices,
    stepName,
    studioStep,
    unitGroups,
    wholeIntervals,
    type StudioSetup,
} from './studioModel';

const HOUR = 3_600_000;
const MINUTE = 60_000;
const tag = (aTag: string) => ({ database: 'MACHBASEDB', user: 'SYS', table: 'T', tag: aTag });
const setup = (aOver: Partial<StudioSetup> = {}): StudioSetup => ({ ...emptySetup(), sources: [tag('a'), { stage: 'SYS.PLC', path: 'x/b.csv' }], ...aOver });

describe('the document', () => {
    it('is the same text for the same analysis, and comes back as it was', () => {
        const sSetup = setup({ period: [1, 2], interval: MINUTE, missing: 'keep' });
        expect(decodeStudio(encodeStudio(sSetup))).toEqual(sSetup);
        const { tag: sTag, ...sRest } = tag('a');
        expect(encodeStudio(setup({ sources: [{ tag: sTag, ...sRest }] }))).toBe(encodeStudio(setup({ sources: [tag('a')] })));
    });

    it('falls back where a setting cannot be read, and refuses what is not an analysis', () => {
        expect(decodeStudio('{"sources":[],"period":[5,1],"interval":-1,"missing":"x"}')).toEqual(emptySetup());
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
});

describe('the period', () => {
    it('counts back from the last time every source has', () => {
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
    });

    it('is none without a time in common, or outside of what there is', () => {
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
        // the last value of a minute ends it
        expect(whole([filled('19:41:55', '21:11:59')])).toEqual(['20:12:00', '21:12:00']);
        expect(whole([filled('20:30:30', '21:11:55')])).toEqual(['20:31:00', '21:11:00']);
    });

    it('count one with its only value in it', () => {
        expect(whole([filled('20:30:00', '21:11:00', MINUTE)])).toEqual(['20:30:00', '21:12:00']);
        expect(whole([filled('20:30:58', '21:11:58', MINUTE)])).toEqual(['20:30:00', '21:12:00']);
        expect(whole([filled('20:30:10', '20:30:10', 0)])).toEqual(['20:30:00', '20:31:00']);
    });

    it('end where the first source that ends does, or at what was typed', () => {
        const sTwo = [filled('19:00:00', '21:11:55'), filled('19:30:00', '20:59:30')];
        expect(whole(sTwo)).toEqual(['19:59:00', '20:59:00']);
        const sTyped: [number, number] = [clock('20:10:20'), clock('21:05:30')];
        expect(whole(sTwo, sTyped)).toEqual(['20:11:00', '20:59:00']);
        expect(whole(sTwo, sTyped, MINUTE, 'keep')).toEqual(['20:11:00', '21:05:00']);
        expect(whole(sTwo, [clock('20:00:00'), clock('20:29:59')])).toEqual(['20:00:00', '20:30:00']);
    });

    it('are none when the values are all inside of one', () => {
        expect(whole([filled('20:30:10', '20:30:40')])).toBeUndefined();
    });
});

describe('what is drawn', () => {
    const one = (aValue: number) => ({ average: aValue, min: aValue - 1, max: aValue + 1 });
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
        // intervals that are not there at all
        expect(sourcePoints([rows[0], rows[1], { ...rows[2], at: 9 * MINUTE }], 0, MINUTE, 0).map(({ value }) => value)).toEqual([3, 4, null, 1]);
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

    it('puts sources of one unit together, and a file that says none with the first', () => {
        expect(unitGroups(['mm/s', undefined, 'bar', 'mm/s'])).toEqual([
            { unit: 'mm/s', at: [0, 1, 3] },
            { unit: 'bar', at: [2] },
        ]);
        expect(unitGroups([undefined, 'bar'])).toEqual([{ unit: 'bar', at: [0, 1] }]);
    });

    it('writes as many digits as tell the values apart', () => {
        expect(formatSigned(0.0452, digitsFor([0.0452, -0.142]))).toBe('+0.045');
        expect(digitsFor([100, 900])).toBe(0);
        expect(digitsFor([])).toBe(0);
    });
});
