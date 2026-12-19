import {
    aggregates,
    DAY,
    intervals,
    checkWindow,
    type Aggregate,
    type Measurement,
    type TrendQuery,
    type WindowMs,
} from './trend';

export type Snapshot = WindowMs & {
    version: 1;
    table: string;
    kind: string;
    asset: string;
    name?: string;
    time: string;
    value: string;
    aggregate: Aggregate;
    interval: number;
    shift: number;
    zone: string;
    captured: number;
    notes: string;
    stats: Measurement[];
    prior?: Measurement[];
};
export type SavedAnalysis = {
    id: string;
    name: string;
    version: number;
    role: 'owner' | 'editor' | 'viewer';
    snapshot: Snapshot;
    latest?: boolean;
};
const normalized = (items: Measurement[]) => items.map((m) => (m.count ? m : { ...m, min: 0, max: 0 }));
export function captureSummary(
    query: TrendQuery,
    range: WindowMs,
    shift: number,
    stats: Measurement[],
    prior: Measurement[] | undefined,
    zone: string,
    captured: number,
    asset = '',
): Snapshot {
    return {
        version: 1,
        table: query.table.full,
        kind: query.table.kind,
        name: query.name,
        asset,
        time: query.time,
        value: query.value,
        aggregate: query.aggregate,
        interval: query.interval.ms,
        start: range.start,
        end: range.end,
        shift,
        zone,
        captured,
        notes: '',
        stats: normalized(stats),
        prior: prior && normalized(prior),
    };
}
// Treat workspace content as data. The only source for a new SQL statement
// is the currently readable catalog and the verified analysis controls.
export function parseSnapshot(content: string): Snapshot | undefined {
    try {
        const s = JSON.parse(content) as Snapshot;
        checkWindow(s);
        if (
            s.version !== 1 ||
            ![s.table, s.kind, s.time, s.value, s.zone].every((x) => typeof x === 'string' && x.length) ||
            typeof s.notes !== 'string' ||
            typeof s.asset !== 'string' ||
            !Number.isSafeInteger(s.captured) ||
            s.captured <= 0 ||
            !Object.prototype.hasOwnProperty.call(aggregates, s.aggregate) ||
            !intervals.some((i) => i.ms === s.interval) ||
            ![0, DAY, DAY * 7].includes(s.shift) ||
            s.shift > s.start ||
            Boolean(s.name) !== (s.kind === 'TAG')
        )
            return;
        new Intl.DateTimeFormat('en-US', { timeZone: s.zone });
        const ok = (m: Measurement) =>
            typeof m.tag === 'string' &&
            m.tag.length > 0 &&
            Number.isSafeInteger(m.count) &&
            m.count >= 0 &&
            [m.mean, m.min, m.max, m.sigma].every(Number.isFinite) &&
            m.sigma >= 0 &&
            m.min <= m.max;
        if (
            !Array.isArray(s.stats) ||
            !s.stats.length ||
            s.stats.length > 6 ||
            !s.stats.every(ok) ||
            new Set(s.stats.map((m) => m.tag)).size !== s.stats.length
        )
            return;
        if (!s.name && (s.stats.length !== 1 || s.stats[0].tag !== s.value)) return;
        if (
            s.shift
                ? !Array.isArray(s.prior) ||
                  s.prior.length !== s.stats.length ||
                  !s.prior.every((m, i) => ok(m) && m.tag === s.stats[i].tag)
                : !!s.prior
        )
            return;
        return s;
    } catch {
        return;
    }
}
export const intervalTitle = (s: Snapshot) =>
    aggregates[s.aggregate] + (s.aggregate === 'raw' ? '' : ' / ' + intervals.find((i) => i.ms === s.interval)?.label);
export const compareTitle = (s: Snapshot) =>
    s.shift === DAY ? 'Previous day' : s.shift ? 'Previous week' : 'No comparison';
export function snapshotWindow(s: Snapshot, shift = 0) {
    const formatter = new Intl.DateTimeFormat('en-GB', {
        timeZone: s.zone,
        year: 'numeric',
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        fractionalSecondDigits: 3,
        hourCycle: 'h23',
    });
    return formatter.format(s.start - shift) + ' – ' + formatter.format(s.end - shift);
}
export function snapshotDiff(a: Snapshot, b: Snapshot) {
    const fields: [string, (s: Snapshot) => string][] = [
        ['Source', (s) => s.table],
        ['Equipment', (s) => s.asset],
        ['Signals', (s) => s.stats.map((t) => t.tag).join(', ')],
        ['Columns', (s) => s.time + ' · ' + s.value],
        ['Period', (s) => snapshotWindow(s) + ' · ' + s.zone],
        ['Aggregation', intervalTitle],
        ['Compare', compareTitle],
        ['Notes', (s) => s.notes],
    ];
    const changed = fields
        .map(([field, get]) => ({ field, before: get(a), after: get(b) }))
        .filter((r) => r.before !== r.after);
    const signalChange = (prev: Measurement[] | undefined, now: Measurement[] | undefined, period: string) => {
        for (const row of now || []) {
            const old = prev?.find((v) => v.tag === row.tag);
            if (!old) continue;
            for (const [key, title] of [
                ['count', 'Samples'],
                ['mean', 'Average'],
                ['min', 'Minimum'],
                ['max', 'Maximum'],
                ['sigma', 'Std. dev.'],
            ] as const) {
                const before = key !== 'count' && !old.count ? '—' : String(old[key]);
                const after = key !== 'count' && !row.count ? '—' : String(row[key]);
                if (before !== after) changed.push({ field: period + ' · ' + row.tag + ' · ' + title, before, after });
            }
        }
    };
    signalChange(a.stats, b.stats, 'Selected');
    signalChange(a.prior, b.prior, 'Previous');
    return changed;
}
