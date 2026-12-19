import { buildDateBinTimeExpression } from '@/utils/rollupQueryBuilder';
import { sqlIdentifier, sqlIdentifierPath, sqlString } from '@/utils/queryText';
import type { Table } from './catalog';
import type { Grid } from '../sql/results';

export const DAY = 86400000;
export const MAX_TREND_POINTS = 12000;
export const aggregates = { avg: 'Average', min: 'Minimum', max: 'Maximum', sum: 'Sum', count: 'Count', raw: 'Raw values' };
export type Aggregate = keyof typeof aggregates;
export const intervals = [
    { unit: 'sec', size: 1, ms: 1000, label: '1 second' },
    { unit: 'sec', size: 10, ms: 10000, label: '10 seconds' },
    { unit: 'min', size: 1, ms: 60000, label: '1 minute' },
    { unit: 'min', size: 5, ms: 300000, label: '5 minutes' },
    { unit: 'min', size: 15, ms: 900000, label: '15 minutes' },
    { unit: 'hour', size: 1, ms: 3600000, label: '1 hour' },
    { unit: 'hour', size: 6, ms: 21600000, label: '6 hours' },
] as const;
export type Interval = (typeof intervals)[number];

// All windows are half open, in epoch milliseconds. SQL keeps exact ns
// boundaries, including measurements in the final fractional millisecond.
export type WindowMs = { start: number; end: number };
export type Selection = {
    table: Table;
    time: string;
    name?: string;
    value: string;
    tags: string[];
    aggregate: Aggregate;
    interval: Interval;
};
export type TrendQuery = Selection & WindowMs;
export type Bucket = {
    tag: string;
    at: number;
    value: number | null;
    count: number;
    mean: number;
    min: number;
    max: number;
    sigma: number;
    stamp: string;
};
export type Measurement = { tag: string; count: number; mean: number; min: number; max: number; sigma: number };
export type Observation = { query: TrendQuery; sql: string; points: Bucket[] };

export function checkWindow(window: WindowMs) {
    if (
        !Number.isSafeInteger(window.start) ||
        !Number.isSafeInteger(window.end) ||
        window.start < 0 ||
        window.end > 9223372036854 ||
        window.end <= window.start
    )
        throw new Error('Choose a valid time range. The end must be after the start.');
}
export function previous(window: WindowMs, shift: number): WindowMs {
    const shifted = { start: window.start - shift, end: window.end - shift };
    checkWindow(shifted);
    return shifted;
}
export const timeMs = (stamp: unknown) => {
    if (!/^\d{1,19}$/.test(String(stamp))) throw new Error('Unexpected timestamp. Expected epoch nanoseconds.');
    return Number(BigInt(String(stamp)) / 1000000n);
};
const tagList = (tags: string[]) => tags.map(sqlString).join(', ');
export function latestSql(q: Selection) {
    if (q.name && q.tags.length) {
        const stat = sqlIdentifierPath(q.table.db, q.table.owner, 'V$' + q.table.name + '_STAT');
        return `SELECT MAX(MAX_TIME) FROM ${stat} WHERE NAME IN (${tagList(q.tags)})`;
    }
    return `SELECT MAX(${sqlIdentifier(q.time)}) FROM ${sqlIdentifierPath(q.table.full)}`;
}

export function trendSql(q: TrendQuery) {
    checkWindow(q);
    const { interval, aggregate, tags } = q;
    if (!q.time || !q.value || !Object.hasOwnProperty.call(aggregates, aggregate))
        throw new Error('Select the time and measurement fields.');
    if (q.name && !tags.length) throw new Error('Select at least one signal.');
    const time = sqlIdentifier(q.time);
    const field = sqlIdentifier(q.value);
    const name = q.name ? sqlIdentifier(q.name) : '';
    const table = sqlIdentifierPath(q.table.full);
    const raw = aggregate === 'raw';
    const groupTime = raw ? time : buildDateBinTimeExpression(time, interval.unit, interval.size);
    if (!raw && (Math.ceil((q.end - q.start) / interval.ms) + 1) * Math.max(1, tags.length) > MAX_TREND_POINTS)
        throw new Error('Choose a larger interval or a shorter period to stay within 12,000 points per period.');
    const series = name || sqlString(q.value);
    const selection = [series + ' AS SIGNAL_NAME', groupTime + ' AS INTERVAL_START'];
    if (raw) selection.push(field + ' AS MEASURE_VALUE');
    else {
        selection.push(`${aggregate.toUpperCase()}(${field}) AS MEASURE_VALUE`);
        // Sufficient statistics let a brush combine uneven buckets without
        // averaging their averages or refetching a moving data source.
        for (const [fn, alias] of [
            ['count', 'OBSERVATIONS'],
            ['avg', 'MEAN_VALUE'],
            ['min', 'LOW_VALUE'],
            ['max', 'HIGH_VALUE'],
            ['stddev_pop', 'SIGMA'],
        ]) {
            if (fn !== aggregate) selection.push(`${fn.toUpperCase()}(${field}) AS ${alias}`);
        }
    }
    const by = name ? name + ', ' : '';
    const where = [`${time} >= ${BigInt(q.start) * 1000000n}`, `${time} < ${BigInt(q.end) * 1000000n}`];
    if (name) where.push(`${name} IN (${tagList(tags)})`);
    return (
        'SELECT ' +
        selection.join(',\n       ') +
        '\nFROM ' +
        table +
        '\nWHERE ' +
        where.join('\n  AND ') +
        (raw ? '' : '\nGROUP BY ' + by + 'INTERVAL_START') +
        '\nORDER BY INTERVAL_START' +
        (name ? ', ' + name : '') +
        `\nLIMIT ${MAX_TREND_POINTS + 1};`
    );
}
export function parseBuckets(query: TrendQuery, data: Grid): Bucket[] {
    if (data.rows.length > MAX_TREND_POINTS)
        throw new Error('Over 12,000 points. Choose a shorter period or an aggregation.');
    const names = data.columns.map((c) => c.toUpperCase());
    const raw = query.aggregate === 'raw';
    const col = (fn: string, alias: string) => (fn === query.aggregate ? 2 : names.indexOf(alias));
    const count = col('count', 'OBSERVATIONS'),
        min = col('min', 'LOW_VALUE'),
        max = col('max', 'HIGH_VALUE'),
        mean = col('avg', 'MEAN_VALUE'),
        dev = col('stddev_pop', 'SIGMA');
    if (!raw && [count, min, max, mean, dev].some((i) => i < 0)) throw new Error('Missing aggregation statistics.');
    const number = (value: unknown) => {
        const n = Number(value);
        if (value == null || !Number.isFinite(n)) throw new Error('Unexpected numeric result.');
        return n;
    };
    return data.rows.map((row) => {
        const n = raw ? Number(row[2] != null) : number(row[count]);
        const value = n || query.aggregate === 'count' ? number(row[2]) : null;
        return {
            tag: String(row[0]),
            at: timeMs(row[1]),
            stamp: String(row[1]),
            value,
            count: n,
            mean: !n ? 0 : raw ? value! : number(row[mean]),
            min: !n ? 0 : raw ? value! : number(row[min]),
            max: !n ? 0 : raw ? value! : number(row[max]),
            sigma: raw || n < 2 ? 0 : number(row[dev]),
        };
    });
}
export function selectionWindow(q: TrendQuery, left: number, right: number, origin = 0): WindowMs {
    const step = q.aggregate === 'raw' ? 1 : q.interval.ms;
    // DATE_BIN is anchored by the engine. Its six-hour bins need not align with UTC midnight.
    const offset = origin % step;
    const a = Math.max(q.start, Math.min(left, right, q.end - 1));
    const b = Math.max(a, Math.min(Math.max(left, right), q.end));
    const start = Math.max(q.start, offset + Math.floor((a - offset) / step) * step);
    return {
        start,
        end: Math.min(q.end, Math.max(start + 1, offset + Math.ceil(((b === a ? b + 1 : b) - offset) / step) * step)),
    };
}
export function inWindow(points: Bucket[], range: WindowMs, query: TrendQuery) {
    return points.filter((p) => Math.max(p.at, query.start) >= range.start && p.at < range.end);
}
export const seriesNames = (q: Selection) => (q.name ? q.tags : [q.value]);
export function summarize(points: Bucket[], tags: string[]): Measurement[] {
    const summaries = new Map(tags.map((tag) => [tag, { tag, count: 0, mean: 0, min: Infinity, max: -Infinity, sigma: 0 }]));
    // Merge population M2 statistics (within and between groups).
    for (const b of points) {
        const out = summaries.get(b.tag);
        if (!out || !b.count) continue;
        const n = out.count + b.count,
            delta = b.mean - out.mean;
        out.sigma += b.count * b.sigma ** 2 + (delta ** 2 * out.count * b.count) / n;
        out.mean += (delta * b.count) / n;
        out.count = n;
        out.min = Math.min(out.min, b.min);
        out.max = Math.max(out.max, b.max);
    }
    return [...summaries.values()].map((s) => ({ ...s, sigma: s.count ? Math.sqrt(s.sigma / s.count) : 0 }));
}
