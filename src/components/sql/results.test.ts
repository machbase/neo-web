import {
    appendRun,
    capture,
    columnStats,
    filterRows,
    measurementMs,
    withInstants,
    sourceHint,
    parsePlan,
    targets,
    type ResultRun,
} from './results';
import type { LocationType } from '@/utils/TQL/SqlSplitHelper';

const select = (left: number, right = left) =>
    ({ selection: { startLineNumber: 1, endLineNumber: 1, startColumn: left, endColumn: right } }) as LocationType;
const queries = ['SELECT 1;', 'SELECT 2;'].map((text) => ({ text, beginLine: 1, endLine: 1, isComment: false, env: {} }));
test('two statements on one line can be targeted independently', () => {
    const script = queries.map((q) => q.text).join(' ');
    expect(targets(script, queries, select(1), false).map((m) => m.query)).toEqual([queries[0]]);
    expect(targets(script, queries, select(11, 19), false).map((m) => m.query)).toEqual([queries[1]]);
    expect(targets(script, queries, select(1), true).map((m) => m.query)).toEqual(queries);
    expect(targets('-- comment', [{ ...queries[0], isComment: true }], select(1), false)).toEqual([]);
});
test('the row limit and byte budget never evict a pinned result', () => {
    const grid = { columns: ['X'], types: ['string'], rows: [['a'], ['x'.repeat(100)]] };
    expect(capture(grid, 60)).toMatchObject({ clipped: true, data: { rows: [['a']] } });
    expect(() => capture(grid, 5)).toThrow('available space');
    let saved: ResultRun[] = [];
    for (let i = 0; i < 21; i++) saved = appendRun(saved, { id: String(i), pinned: i === 0, bytes: 200 } as ResultRun);
    expect(saved.length).toBe(12);
    expect(saved[0].id).toBe('0');
    expect(saved.at(-1)?.id).toBe('20');
});
test('filtering and summaries handle nulls, constant series and missing numeric values', () => {
    const rows = [[1], [null], [0], [2]];
    expect(columnStats(rows, 0)).toMatchObject({ missing: 1, count: 3, min: 0, max: 2, mean: 1 });
    expect(columnStats([[null], ['']], 0).numeric).toBe(false);
    expect(columnStats([[3], [3]], 0).buckets[0]).toBe(2);
    expect(filterRows(rows, '1', 0, '>')).toEqual([[2]]);
    expect(filterRows(rows, '', 0, 'null')).toEqual([[null]]);
    expect(rows).toHaveLength(4);
});
test('profile separates actual plan lines, counters and operation timings', () => {
    const data = parsePlan([
        [' PROJECT'],
        ['  SCAN (A)'],
        ['*********'],
        [' SCAN_NODE_FETCH : 44'],
        [' PREPARE 1 0.25 0.25'],
        [' CURSOR_FETCH_SCAN 44 1.00 0.02'],
    ]);
    expect(data.operators).toEqual([' PROJECT', '  SCAN (A)']);
    expect(data.counters[0].value).toBe(44);
    expect(data.timings[0]).toEqual({ name: 'CURSOR_FETCH_SCAN', count: 44, total: 1, avg: 0.02 });
});

test('a partial selection never runs a write outside the selected text', () => {
    const text = 'DELETE FROM LOG WHERE I < 10;';
    expect(() => targets(text, [{ ...queries[0], text }], select(1, 12), false)).toThrow('Nothing was executed');
});
test('dates passed to another tool retain their instant or require confirmation', () => {
    expect(measurementMs('1797663400795039199', 'ns', 'LOCAL')).toBe(1797663400795);
    expect(measurementMs('2026-12-19 06:30:00', '2006-01-02 15:04:05', 'UTC')).toBe(Date.UTC(2026, 11, 19, 6, 30));
    expect(measurementMs('06:00:00', '15:04:05', 'LOCAL')).toBeUndefined();
});

test('server instants remain distinct even when a local clock shows the same hour twice', () => {
    const d = withInstants(
        {
            columns: ['TIME'],
            types: ['datetime'],
            rows: [['2026-11-01 01:30:00.123456789-04:00'], ['2026-11-01 01:30:00.123456789-05:00']],
        },
        '2006-01-02 15:04:05',
        'LOCAL',
    );
    expect(d.rows[0]).toEqual(d.rows[1]);
    expect(d.instants!.get(d.rows[1])! - d.instants!.get(d.rows[0])!).toBe(3600000);
});
test('source hints only follow a direct read and use the statement database', () => {
    const q = {
        ...queries[0],
        env: { use: 'Lab' },
        text: "SELECT time, value AS vibration FROM sensors WHERE name = 'P.1' ORDER BY time DESC LIMIT 50;",
    };
    expect(sourceHint(q, 'MAIN', 'SYS')).toEqual({ table: 'LAB.SYS.SENSORS', tag: 'P.1' });
    expect(sourceHint({ ...q, text: 'SELECT * FROM a JOIN b ON a.i=b.i' }, 'MAIN', 'SYS')).toBeUndefined();
    expect(sourceHint({ ...q, env: { bridge: 'other' } }, 'MAIN', 'SYS')).toBeUndefined();
});
