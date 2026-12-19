import { captureSummary, parseSnapshot, snapshotDiff, snapshotWindow } from './snapshot';
import { DAY, intervals, type TrendQuery } from './trend';
import type { Table } from './catalog';

const q: TrendQuery = {
    table: { full: 'MACHBASEDB.SYS.FACTORY', kind: 'TAG' } as Table,
    name: 'NAME',
    time: 'TIME',
    value: 'VALUE',
    tags: ['P/Vibration'],
    start: 1797667860000,
    end: 1797668700000,
    aggregate: 'avg',
    interval: intervals[2],
};
const stats = [{ tag: 'P/Vibration', count: 28, mean: 4.21, min: 2.3, max: 7.14, sigma: 1.5 }];
const snapshot = captureSummary(
    q,
    q,
    DAY,
    stats,
    [{ ...stats[0], count: 0, mean: 0, min: Infinity, max: -Infinity, sigma: 0 }],
    'Asia/Seoul',
    1797680000000,
    'Osan / Pump 7',
);
it('captures an explicit allowlist of settings and summaries, including empty baseline buckets', () => {
    const data = JSON.stringify(snapshot);
    expect(parseSnapshot(data)).toEqual(snapshot);
    expect(snapshot.prior?.[0].max).toBe(0);
    expect(snapshotWindow(snapshot)).toContain('17:11:00');
    expect(snapshotWindow(snapshot, DAY)).toContain('18 Dec');
    expect(snapshot).not.toHaveProperty('sql');
    expect(snapshot).not.toHaveProperty('rows');
    expect(snapshot.table).toEqual(q.table.full);
});
it('detects changes to an existing publication and rejects invalid time axes and signals', () => {
    expect(
        snapshotDiff(snapshot, { ...snapshot, notes: 'Check pressure', stats: [{ ...stats[0], max: 8 }] }).map(
            (row) => row.field,
        ),
    ).toEqual(['Notes', 'Selected · P/Vibration · Maximum']);
    for (const invalid of [
        { shift: 700 },
        { end: q.start },
        { aggregate: 'unexpected' },
        { interval: 15 },
        { kind: 'LOG' },
        { prior: [] },
        { stats: [] },
        { zone: 'bad zone' },
        { prior: [{ ...stats[0], tag: 'other' }] },
    ]) {
        expect(parseSnapshot(JSON.stringify({ ...snapshot, ...invalid }))).toBeUndefined();
    }
});
