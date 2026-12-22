import type { CatalogBin, CatalogColumn } from '@/api/repository/catalog';
import {
    autoStep,
    binSeries,
    estimateRows,
    formatDuration,
    formatNanos,
    formatPlace,
    formatStep,
    formatValue,
    periodRange,
    pointSeries,
    sharedStep,
    spacingOfPlaces,
    tableDdl,
} from './catalogModel';

const HOUR = 3_600_000;
const bin = (at: number, first = at, last = at + 9_000): CatalogBin => ({ at, count: 10, average: 1, min: 0, max: 2, first, last });

describe('period and interval', () => {
    it('counts a preset back from the newest row and leaves a typed one as it is', () => {
        expect(periodRange('1h', [0, 5 * HOUR])).toEqual([4 * HOUR, 5 * HOUR]);
        expect(periodRange('all', [0, 5])).toEqual([0, 5]);
        expect(periodRange([1, 2], undefined)).toEqual([1, 2]);
        expect(periodRange('1h', undefined)).toBeUndefined();
    });

    it('picks a round interval for a time and for a distance', () => {
        expect(autoStep('time', [0, HOUR])).toBe(15_000);
        expect(autoStep('distance', [0.5, 24_999.5])).toBe(100);
        expect(autoStep('distance', [0, 1.5])).toBe(0.005);
        expect(autoStep('distance', [3, 3])).toBe(1);
    });

    it('widens the interval until the slowest tag has a value in each', () => {
        const slow = { rows: 61, range: [0, HOUR] as const };
        expect(sharedStep('time', [0, HOUR], [{ rows: 3601, range: [0, HOUR] }, slow])).toBe(120_000);
        expect(sharedStep('time', [0, HOUR], [undefined])).toBe(15_000);
    });
});

describe('where values are missing', () => {
    it('breaks a line of rows only at a gap', () => {
        const points = [0, 1, 2, 10, 11].map((at) => [at, 5] as const);
        expect(pointSeries(points).map(({ value }) => value)).toEqual([5, 5, 5, null, 5, 5]);
        expect(pointSeries([])).toEqual([]);
    });

    it('breaks a line of intervals at an empty one', () => {
        const bins = [bin(0), bin(10_000), bin(40_000)];
        expect(binSeries(bins, 10_000, 'avg', 0).map(({ value }) => value)).toEqual([1, 1, null, 1]);
        expect(binSeries([bin(0)], 10_000, 'band', 4_000)).toEqual([{ at: 4_000, value: 1, low: 0, high: 2 }]);
    });

    it('does not break where rows are that far apart anyway', () => {
        const bins = [0, 60_000, 120_000].map((at) => ({ ...bin(at, at, at), count: 1 }));
        expect(binSeries(bins, 10_000, 'max', 0).map(({ value }) => value)).toEqual([2, 2, 2]);
    });

    it('lists the gaps with the usual interval', () => {
        expect(spacingOfPlaces([0, 1, 2, 3, 20])).toEqual({ typical: 1, longest: 17, gaps: [{ from: 3, to: 20 }], coarse: undefined });
        expect(spacingOfPlaces([4])).toEqual({ typical: undefined, longest: undefined, gaps: [], coarse: undefined });
    });
});

it("estimates a read from the tag's own numbers, or else the whole table's", () => {
    expect(estimateRows([0, 50], { rows: 100, range: [0, 100] }, { rows: 9_999, range: [0, 100] })).toBe(50);
    expect(estimateRows([0, 50], {}, { rows: 1_000, range: [0, 100] })).toBe(500);
    expect(estimateRows([200, 300], { rows: 100, range: [0, 100] }, { rows: 0 })).toBe(0);
});

describe('words', () => {
    it('writes a value in as many digits as its size needs', () => {
        expect([2.3, 0.0021, 12480, 0, null, 1e13].map(formatValue)).toEqual(['2.30', '0.0021', '12,480', '0', '–', '1.00e+13']);
    });

    it('writes intervals, lengths and distances', () => {
        expect([formatStep('time', 15_000), formatStep('time', HOUR), formatStep('distance', 0.5)]).toEqual(['15-second', '1-hour', '0.5-wide']);
        expect([formatDuration(162_000), formatDuration(2), formatDuration(25 * HOUR)]).toEqual(['2 min 42 s', '2 ms', '1 d 1 h']);
        expect(formatPlace('distance', 24_999.5)).toBe('24,999.5');
    });

    it('shows nanoseconds only as far as they say something', () => {
        const time = new Date(2026, 11, 22, 19, 0, 51).getTime();
        expect(formatNanos(time * 1e6)).toBe('2026-12-22 19:00:51.000');
        expect(formatNanos((time + 0.25) * 1e6)).toBe('2026-12-22 19:00:51.000250');
    });
});

it('writes the DDL with metadata, quoted reserved names and its own indexes only', () => {
    const column = (name: string, type: string, role = '', meta = false): CatalogColumn => ({ name, type, role, meta, flag: 0, numeric: false });
    expect(
        tableDdl(
            { kind: 'TAG', name: 'T1' },
            {
                columns: [
                    column('ORDER', 'VARCHAR(80)', 'tag name'),
                    column('TIME', 'DATETIME', 'base time'),
                    column('_RID', 'LONG'),
                    column('UNIT', 'VARCHAR(8)', '', true),
                ],
                indexes: [
                    { name: '_AUTO', kind: '', columns: ['TIME'] },
                    { name: 'IX', kind: '', columns: ['ORDER'] },
                ],
            },
        ),
    ).toBe(
        'CREATE TAG TABLE T1 (\n    "ORDER" VARCHAR(80) PRIMARY KEY,\n    TIME DATETIME BASETIME\n)\nMETADATA (\n    UNIT VARCHAR(8)\n);\n\nCREATE INDEX IX ON T1 ("ORDER");',
    );
});
