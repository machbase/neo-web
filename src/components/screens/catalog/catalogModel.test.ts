import type { CatalogBin, CatalogColumn, CatalogTable } from '@/api/repository/catalog';
import {
    autoStep,
    binSeries,
    estimateRows,
    formatDuration,
    formatNanos,
    formatPlace,
    formatRangeLength,
    formatStep,
    formatValue,
    periodRange,
    pointSeries,
    sharedStep,
    spacingOfBins,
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

    it('counts the silence up to an end of the period the tag goes on past', () => {
        expect(spacingOfPlaces([20, 21, 22], { from: 0, to: 60 })).toMatchObject({
            typical: 1,
            longest: 38,
            gaps: [
                { from: 0, to: 20 },
                { from: 22, to: 60 },
            ],
        });
        // it began in the period, and ended with it
        expect(spacingOfPlaces([20, 21, 22]).gaps).toEqual([]);
        // no longer than it may be anyway
        expect(spacingOfPlaces([20, 21, 22], { from: 16, to: 27 })).toMatchObject({ longest: 1, gaps: [] });
        const bins = [bin(20_000), bin(30_000)];
        expect(spacingOfBins(bins, 10_000, { from: 0, to: 90_000 }).gaps).toEqual([
            { from: 0, to: 20_000 },
            { from: 39_000, to: 90_000 },
        ]);
        expect(spacingOfBins([bin(20_000)], 10_000, { to: 90_000 })).toMatchObject({ longest: 61_000, gaps: [{ from: 29_000, to: 90_000 }] });
    });

    it('waits for rows that may still be on their way', () => {
        expect(spacingOfPlaces([1, 2, 3], { to: 40, late: 60 }).gaps).toEqual([]);
        expect(spacingOfPlaces([1, 2, 3], { to: 80, late: 60 }).gaps).toEqual([{ from: 3, to: 80 }]);
    });

    it('tells no gap of a tag with one value or none', () => {
        for (const places of [[], [4]]) expect(spacingOfPlaces(places, { from: 0, to: 900 })).toMatchObject({ typical: undefined, longest: undefined, gaps: [] });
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

    it('tells the length of a range by the two times it is told with', () => {
        const at = (aClock: string) => new Date(`2026-12-22T${aClock}`).getTime();
        const length = (aFrom: string, aTo: string) => formatRangeLength([at(aFrom), at(aTo)]);
        // 13:36 to 15:36
        expect(length('13:36:42.900', '15:36:10.100')).toBe('2 h');
        // 13:36:42 to 13:45:54
        expect(length('13:36:42.900', '13:45:54.100')).toBe('9 min 12 s');
        expect(length('13:36:42.900', '13:36:44.400')).toBe('1.5 s');
    });
});

describe('the DDL', () => {
    const column = (name: string, type: string, role = '', meta = false): CatalogColumn => ({ name, type, role, meta, flag: 0, numeric: false });
    const index = (name: string, kind: string, ...columns: string[]) => ({ name, kind, columns });
    const table = (kind: CatalogTable['kind'], name: string, database = 'MACHBASEDB', user = 'SYS'): CatalogTable => ({
        database,
        user,
        name,
        kind,
        databaseId: '1',
        id: '1',
        readable: true,
    });

    it('has metadata, quoted reserved names and its own indexes only', () => {
        expect(
            tableDdl(table('TAG', 'T1'), {
                columns: [
                    column('ORDER', 'VARCHAR(80)', 'tag name'),
                    column('TIME', 'DATETIME', 'base time'),
                    column('_RID', 'LONG'),
                    column('UNIT', 'VARCHAR(8)', 'meta', true),
                ],
                indexes: [index('_AUTO', '', 'TIME'), index('IX', '', 'ORDER')],
            }),
        ).toBe(
            'CREATE TAG TABLE MACHBASEDB.SYS.T1 (\n    "ORDER" VARCHAR(80) PRIMARY KEY,\n    TIME DATETIME BASETIME\n)\nMETADATA (\n    UNIT VARCHAR(8)\n);\n\nCREATE INDEX IX ON MACHBASEDB.SYS.T1 ("ORDER");',
        );
    });

    it('keeps the limits in the metadata', () => {
        const columns = [column('LSL', 'DOUBLE', 'meta (lsl)', true), column('USL', 'DOUBLE', 'meta (usl)', true)];
        expect(tableDdl(table('TAG', 'T1'), { columns, indexes: [] })).toContain('METADATA (\n    LSL DOUBLE LOWER LIMIT,\n    USL DOUBLE UPPER LIMIT\n);');
    });

    it("names each index's kind as CREATE INDEX takes it, and leaves the primary key to its column", () => {
        const ddl = tableDdl(table('TRANSACTION', 'T1'), {
            columns: [column('ID', 'INTEGER', 'PK'), column('V', 'VECTOR(8)')],
            indexes: [index('__PK_IDX_T1_1', 'BTREE', 'ID'), index('IV', 'HNSW', 'V'), index('IM', 'KEYWORD_LSM', 'MSG'), index('IL', 'LSM', 'LINE')],
        });
        expect(ddl.split('\n\n')).toEqual([
            'CREATE TRANSACTION TABLE MACHBASEDB.SYS.T1 (\n    ID INTEGER PRIMARY KEY,\n    V VECTOR(8)\n);',
            'CREATE INDEX IV ON MACHBASEDB.SYS.T1 (V) INDEX_TYPE HNSW;',
            'CREATE INDEX IM ON MACHBASEDB.SYS.T1 (MSG) INDEX_TYPE KEYWORD;',
            'CREATE INDEX IL ON MACHBASEDB.SYS.T1 (LINE) INDEX_TYPE LSM;',
        ]);
    });

    it('says whose table it is, and in which database', () => {
        const ddl = tableDdl(table('LOG', 'PUMP_LOG', 'FACTORY_B', 'my user'), { columns: [column('PUMP', 'VARCHAR(20)')], indexes: [index('IP', 'LSM', 'PUMP')] });
        expect(ddl).toMatch(/^CREATE LOG TABLE FACTORY_B\."my user"\.PUMP_LOG \(/);
        expect(ddl).toContain('CREATE INDEX IP ON FACTORY_B."my user".PUMP_LOG (PUMP)');
    });
});
