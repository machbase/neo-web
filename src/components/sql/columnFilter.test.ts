import { columnStats } from './results';
import { filterLabel, frequentValues, matchingRows, selectBins } from './columnFilter';
import { sqlAdvice, SERVER_VERSION_SQL } from './sqlAdvice';

it('uses the same edges for counts, clicks and reverse drags', () => {
    const rows = [-2.53, -2.52, -0.1, 0, 0.000001, 0.4, 1, 1.1, 5.2, 6, 7.9, null].map((v) => [v]);
    const stats = columnStats(rows, 0);
    const selected = stats.buckets.flatMap((count, i) => {
        const picked = matchingRows(rows, [selectBins(0, stats, i)]);
        expect(picked.length).toBe(count);
        return picked;
    });
    expect(selected).toEqual(rows.slice(0, -1));
    expect(matchingRows(rows, [selectBins(0, stats, 11, 0)])).toEqual(selected);
    expect(matchingRows(rows, [{ index: 0, kind: 'null' }])).toEqual([[null]]);
});
it('separates seven outliers, composes string conditions and preserves the source', () => {
    const rows = Array.from({ length: 200 }, (_, i) => [i < 193 ? 1 : 10, i % 2 ? '007' : '7']);
    const wide = selectBins(0, columnStats(rows, 0), 11);
    const selected = matchingRows(rows, [wide]);
    expect(selected).toHaveLength(7);
    expect(matchingRows(rows, [wide, { index: 1, kind: 'value', text: '007' }])).toHaveLength(4);
    expect(matchingRows(rows, [])).toBe(rows);
    expect(columnStats(rows, 1, 'string').numeric).toBe(false);
    expect(frequentValues(rows, 1)).toHaveLength(2);
    expect(filterLabel(wide)).toMatch(/10\]$/);
});
it('handles constant values, extreme numeric ranges, empty strings and ns strings', () => {
    const rows = [[0], [0], [null]];
    expect(matchingRows(rows, [selectBins(0, columnStats(rows, 0), 0)])).toHaveLength(2);
    expect(matchingRows([[null], [''], [0]], [{ index: 0, kind: 'value', text: '' }])).toEqual([['']]);
    const stamps = [['1797669636811999999'], ['1797669636812000000']];
    expect(columnStats(stamps, 0).numeric).toBe(false);
    const extreme = [[-1e308], [0], [1e308]];
    const stats = columnStats(extreme, 0);
    expect(Number.isFinite(stats.mean)).toBe(true);
    expect(matchingRows(extreme, [selectBins(0, stats, 11)])).toEqual([[1e308]]);
});
it('only offers a new read-only version query for a recognized version failure', () => {
    expect(sqlAdvice('SELECT VERSION FROM V$VERSION', 'MACHCLI-ERR-2056, Column name (VERSION) not found.')?.review).toBe(
        SERVER_VERSION_SQL + ';',
    );
    expect(sqlAdvice('INSERT INTO T VALUES(x) SELECT * FROM t', 'Syntax error')?.example).toContain('SELECT id + 1');
    expect(sqlAdvice('SELECT * FROM X', 'MACHCLI-ERR-2852')?.message).toContain('integer');
    expect(sqlAdvice('SELECT VERSION FROM OTHER_TABLE', 'Column name (VERSION) not found.')).toBeUndefined();
});
