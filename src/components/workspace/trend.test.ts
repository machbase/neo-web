import {
    DAY,
    intervals,
    trendSql,
    parseBuckets,
    previous,
    timeMs,
    selectionWindow,
    inWindow,
    summarize,
    type TrendQuery,
} from './trend';
import { boardFor } from './analysisBoard';
import { boardSources } from './context';
import { makeBoard } from './workspace';
import type { Table } from './catalog';
import { validateName } from '@/utils/fileName';
const table = { full: 'SITE.SYS.LINE', kind: 'TAG', db: 'SITE', owner: 'SYS', name: 'LINE' } as Table;
const start = Date.UTC(2026, 11, 19, 10);
const q: TrendQuery = {
    table,
    start,
    end: start + 3600000,
    tags: ['Pump 01/Vibration', "Pump's temperature"],
    name: 'NAME',
    time: 'TIME',
    value: 'VALUE',
    aggregate: 'avg',
    interval: intervals[2],
};
const columns = ['SIGNAL_NAME', 'INTERVAL_START', 'MEASURE_VALUE', 'OBSERVATIONS', 'LOW_VALUE', 'HIGH_VALUE', 'SIGMA'];
const rows = [
    [q.tags[0], String(start) + '000000', 2, 2, 1, 3, 1],
    [q.tags[0], String(start + 60000) + '000000', 10, 1, 10, 10, 0],
    [q.tags[0], String(start + 120000) + '000000', null, 0, null, null, null],
    [q.tags[1], String(start + 120000) + '000000', 0, 1, 0, 0, 0],
];
test('generated SQL preserves the selected names, interval, ns and request limits', () => {
    const code = trendSql(q);
    expect(code).toContain("DATE_BIN('minute', 1, TIME)");
    expect(code).toContain('FROM SITE.SYS.LINE');
    expect(code).toContain("NAME IN ('Pump 01/Vibration', 'Pump''s temperature')");
    expect(code).toContain('TIME >= ' + start + '000000');
    expect(code).toContain('TIME < ' + q.end + '000000');
    expect(() => trendSql({ ...q, end: start })).toThrow('range');
    expect(() => trendSql({ ...q, tags: [] })).toThrow('signal');
    expect(() => trendSql({ ...q, end: start + DAY, interval: intervals[0] })).toThrow('interval');
    expect(timeMs('1797669636811999999')).toBe(1797669636811);
});
test('a selected interval pools unequal bucket counts and within-bucket variance, excluding NULL', () => {
    const points = parseBuckets(q, { columns, rows, types: [] });
    const summaries = summarize(points, q.tags);
    expect(summaries[0]).toMatchObject({ count: 3, min: 1, max: 10 });
    const mean = (1 + 3 + 10) / 3;
    expect(summaries[0].mean).toBeCloseTo(mean, 12);
    expect(summaries[0].sigma).toBeCloseTo(Math.sqrt([1, 3, 10].reduce((a, b) => a + (b - mean) ** 2, 0) / 3), 12);
    expect(summaries[1]).toMatchObject({ count: 1, min: 0, max: 0, mean: 0, sigma: 0 });
    expect(points[2].value).toBeNull();
    expect(inWindow(points, { start: q.start, end: q.start + 60000 }, q)).toHaveLength(1);
});
test('brushing snaps to actual engine bucket origin and clips both partial edges', () => {
    const hour = 3600000;
    const query = { ...q, start: hour * 2 + 456, end: hour * 14, interval: intervals[6] };
    const origin = -3 * hour;
    expect(selectionWindow(query, 8 * hour, 4 * hour, origin)).toEqual({ start: 3 * hour, end: 9 * hour });
    expect(selectionWindow(query, 2 * hour, 13 * hour, origin)).toEqual({ start: query.start, end: query.end });
    expect(selectionWindow(q, start + 1, start + 1)).toEqual({ start, end: start + 60000 });
    expect(previous({ start, end: q.end }, 7 * DAY)).toEqual({ start: start - 7 * DAY, end: q.end - 7 * DAY });
});
test('a raw query keeps distinct timestamps in the same ms, never invents zero values', () => {
    const raw = { ...q, aggregate: 'raw' as const };
    const points = parseBuckets(raw, {
        columns: columns.slice(0, 3),
        types: [],
        rows: [
            ['a', String(start) + '123456', null],
            ['a', String(start) + '654321', 0],
        ],
    });
    expect(points.map((p) => p.stamp)).toEqual([String(start) + '123456', String(start) + '654321']);
    expect(summarize(points, ['a'])[0].count).toBe(1);
    expect(trendSql(raw)).not.toContain('GROUP BY');
});
test('dashboard and Tag Analyzer use the same signals and fixed window', () => {
    const src = {
        table: table.full,
        start,
        end: q.end - 1,
        tag: q.tags[0],
        time: 'TIME',
        name: 'NAME',
        value: 'VALUE',
        aggregate: 'max',
    };
    const opts = { tags: q.tags, kind: 'tag', interval: intervals[2], shift: DAY };
    const d = boardFor(src, 'dsh', [], opts);
    expect(validateName(d.name, { kind: 'file', type: 'dsh' }).ok).toBe(true);
    if (!('dashboard' in d) || !d.dashboard) throw new Error('no dashboard');
    expect(d.dashboard.panels).toHaveLength(2);
    expect(d.dashboard.panels[0].blockList.map((b: { tag: string }) => b.tag)).toEqual(q.tags);
    expect(d.dashboard.panels[1].timeRange.start).toBe(start - DAY);
    expect(d.dashboard.panels[1].axisInterval).toEqual({ IntervalType: 'min', IntervalValue: '1' });
    expect(d.dashboard.timeRange.end).toBe(q.end);
    expect(d.dashboard.panels[0].blockList[0].exclusiveEndMs).toBe(q.end);
    expect(d.dashboard.panels[1].blockList[0].exclusiveEndMs).toBe(q.end - DAY);
    const taz = boardFor(src, 'taz', [], opts);
    if (!('panels' in taz) || !taz.panels) throw new Error('no analyzer');
    expect(taz.panels[0].query.tagSet.map((s) => s.sourceTagName)).toEqual(q.tags);
    expect(taz.panels[0].query.tagSet[0].sourceColumns.exclusiveEndMs).toBe(q.end);
    expect(taz.boardTimeRange?.end).toBe(new Date(q.end).toISOString());
    expect(boardSources(makeBoard(taz))[0]).toMatchObject({ start, end: q.end - 1 });
    expect(boardSources(makeBoard(d))[0]).toMatchObject({ start, end: q.end - 1 });
    expect(boardSources(makeBoard(d))[2]).toMatchObject({ start: start - DAY, end: q.end - DAY - 1 });
});
