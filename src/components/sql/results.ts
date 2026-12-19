import type { STATEMENT_TYPE } from '@/utils/sqlFormatter';
import type { LocationType } from '@/utils/TQL/SqlSplitHelper';
import type { Source } from '../workspace/workspace';

export type Grid = { columns: string[]; types: string[]; rows: unknown[][]; instants?: Map<unknown[], number> };
export type RunStatus = 'Running' | 'Completed' | 'Failed' | 'Cancelled';
export type RunLog = {
    id: string;
    executionId?: string;
    boardId: string;
    file: string;
    query: STATEMENT_TYPE;
    at: number;
    zone: string;
    format: string;
    status: RunStatus;
    elapsed?: string;
    count?: number;
    error?: string;
    source?: Source;
    partial?: boolean;
};
export type ResultRun = RunLog & { data: Grid; pinned?: boolean; bytes: number; take: number; seriesId: string };
export type Span = { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number };
export const MAX_ROWS = 5000;
export const MAX_RESULTS = 12;
export const MAX_BYTES = 8 * 1024 * 1024;
export const EMPTY: Grid = { columns: [], types: [], rows: [] };

export function hasSelection({ selection: s }: LocationType) {
    return s.endLineNumber !== s.startLineNumber || s.endColumn !== s.startColumn;
}

// The server splits SQL with directives, quoted semicolons and comments already resolved.
// Add source columns so two statements on one line do not run together by accident.
export function targets(text: string, statements: STATEMENT_TYPE[], loc: LocationType, all: boolean) {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const offsets = [0];
    for (const line of lines) offsets.push(offsets[offsets.length - 1] + line.length + 1);
    const source = lines.join('\n');
    const { selection: s } = loc;
    const start = offsets[s.startLineNumber - 1] + s.startColumn - 1;
    const end = offsets[s.endLineNumber - 1] + s.endColumn - 1;
    const pick = hasSelection(loc);
    let cursor = 0;
    const spans = statements
        .filter((q) => !q.isComment && q.text.trim())
        .map((query) => {
            const raw = query.text.replace(/\r\n?/g, '\n').trim();
            const lineStart = offsets[query.beginLine - 1] ?? 0;
            const lineEnd = (offsets[query.endLine] ?? source.length + 1) - 1;
            const index = source.indexOf(raw, Math.max(cursor, lineStart));
            const exact = index >= 0 && index + raw.length <= lineEnd;
            const from = exact ? index : lineStart;
            const to = exact ? index + raw.length : lineEnd;
            cursor = to;
            const range = {
                startLineNumber: query.beginLine,
                startColumn: from - lineStart + 1,
                endLineNumber: query.endLine,
                endColumn: to - (offsets[query.endLine - 1] ?? 0) + 1,
            };
            return { query, range, from, to };
        });
    if (all) return spans;
    if (pick) {
        const matched = spans.filter((x) => x.to > start && x.from < end);
        // Do not expand a selection to an unselected write or silently omit its WHERE clause.
        if (matched.some((x) => source.slice(x.from, start).trim() || source.slice(end, x.to).replace(/;\s*$/, '').trim())) {
            throw new Error('Select complete SQL statements. Nothing was executed.');
        }
        return matched;
    }
    const candidates = spans.filter((x) => x.query.beginLine <= s.startLineNumber && s.startLineNumber <= x.query.endLine);
    return [
        candidates.find((x) => x.from <= start && start < x.to) ??
            candidates.find((x) => x.from >= start) ??
            candidates.at(-1),
    ].filter((x): x is (typeof spans)[number] => !!x);
}

export function capture(data: Grid, available: number) {
    let bytes = JSON.stringify([data.columns, data.types]).length * 2;
    const rows: unknown[][] = [];
    for (const row of data.rows) {
        const next = bytes + JSON.stringify(row).length * 2;
        if (next > available || rows.length === MAX_ROWS) break;
        rows.push(row);
        bytes = next;
    }
    if (bytes > available || (data.rows.length && !rows.length))
        throw new Error('Result exceeds available space. Unpin an older result or narrow the query.');
    return { data: { columns: data.columns, types: data.types, rows }, bytes, clipped: rows.length < data.rows.length };
}
export function appendRun(previous: ResultRun[], next: ResultRun) {
    let size = next.bytes;
    const keep = previous.filter((r) => r.pinned);
    for (const r of keep) size += r.bytes;
    for (const r of previous.slice().reverse()) {
        if (!r.pinned && size + r.bytes <= MAX_BYTES && keep.length < MAX_RESULTS - 1) {
            keep.push(r);
            size += r.bytes;
        }
    }
    return [...previous.filter((r) => keep.includes(r)), next];
}
export const numberValue = (v: unknown) =>
    (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(Number(v)) ? Number(v) : null;
export const BIN_COUNT = 12;
export function binBoundary(min: number, max: number, i: number) {
    if (i <= 0) return min;
    if (i >= BIN_COUNT) return max;
    const width = max - min;
    const f = i / BIN_COUNT;
    return Number.isFinite(width) ? min + width * f : min * (1 - f) + max * f;
}

// Use the exact same edges to count bars and select their rows. Avoid
// classifying decimals with a second, slightly different division.
function binIndex(min: number, max: number, n: number) {
    if (min === max) return 0;
    let lo = 0,
        hi = BIN_COUNT - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (n < binBoundary(min, max, mid + 1)) hi = mid;
        else lo = mid + 1;
    }
    return lo;
}
export function columnStats(rows: unknown[][], index: number, type?: string) {
    // Numeric-looking identifiers such as tag "007" and nanosecond strings
    // must remain distinct even if they coerce to the same JavaScript number.
    const categorical = /^(?:string|varchar|text|datetime|json|binary)$/i.test(type || '');
    let missing = 0,
        count = 0,
        min = Infinity,
        max = -Infinity,
        mean = 0;
    const buckets = Array(BIN_COUNT).fill(0) as number[];
    for (const row of rows) {
        const v = row[index];
        if (v == null) {
            missing++;
            continue;
        }
        if (categorical) continue;
        const n = numberValue(v);
        if (n === null || (typeof v === 'string' && Number.isInteger(n) && !Number.isSafeInteger(n))) continue;
        count++;
        min = Math.min(min, n);
        max = Math.max(max, n);
        const delta = n - mean;
        mean = Number.isFinite(delta) ? mean + delta / count : mean * ((count - 1) / count) + n / count;
    }
    const numeric = count > 0 && count + missing === rows.length;
    if (numeric)
        for (const row of rows) {
            const n = numberValue(row[index]);
            if (n === null) continue;
            const step = binIndex(min, max, n);
            buckets[step]++;
        }
    return { missing, count, min, max, mean, numeric, buckets };
}
export function filterRows(rows: unknown[][], filter: string, col = -1, op = 'contains') {
    if (filter === '' && op !== 'null') return rows;
    const value = filter.toLowerCase();
    return rows.filter((row) =>
        (col === -1 ? row : [row[col]]).some((cell) => {
            if (op === 'null') return cell == null;
            if (cell == null) return false;
            if (op === '=') return String(cell).toLowerCase() === value;
            if (op === '>' || op === '<') {
                const n = numberValue(cell),
                    limit = numberValue(value);
                return n !== null && limit !== null && (op === '>' ? n > limit : n < limit);
            }
            return String(cell).toLowerCase().includes(value);
        }),
    );
}

export function parsePlan(rows: unknown[][]) {
    const lines = rows.flatMap((row) => String(row[0]).split('\n'));
    const operators: string[] = [],
        counters: { name: string; value: number }[] = [],
        timings: { name: string; count: number; total: number; avg: number }[] = [];
    let plan = true;
    for (const line of lines) {
        const str = line.trim();
        if (/^\*{3,}/.test(str)) {
            plan = false;
            continue;
        }
        if (!str) continue;
        if (plan) {
            operators.push(line);
            continue;
        }
        const cnt = /^([\w$]+)\s*:\s*(\d+)$/.exec(str);
        if (cnt && +cnt[2]) counters.push({ name: cnt[1], value: +cnt[2] });
        const timer = /^([\w$]+)\s+(\d+)\s+([\d.]+)\s+([\d.]+)$/.exec(str);
        if (timer && +timer[2]) timings.push({ name: timer[1], count: +timer[2], total: +timer[3], avg: +timer[4] });
    }
    return { operators, counters, timings: timings.sort((a, b) => b.total - a.total), lines };
}
export const isSelect = (query: STATEMENT_TYPE) => /^\s*select\b/i.test(query.text) && !query.env?.bridge;
export const hhmmss = (at: number) => new Date(at).toLocaleTimeString('en-GB', { hour12: false });
export const rowCount = (n: number) => n.toLocaleString() + (n === 1 ? ' row' : ' rows');
export const labelElapsed = (value: string = '') =>
    value.replace(/^([0-9.]+)([a-zµ]+)$/i, (_, v, u) => Number(v).toFixed(1) + ' ' + u);

// For a display without an offset the browser's local zone need not be the
// server's. Only transfer instants whose epoch or UTC interpretation is known.
export function measurementMs(value: unknown, format: string, zone: string) {
    if (value == null) return undefined;
    const text = String(value);
    const scale = ({ ns: 1000000n, us: 1000n, ms: 1n, s: 1n } as Record<string, bigint>)[format];
    if (scale && /^\d+$/.test(text)) {
        const time = Number(BigInt(text) / scale) * (format === 's' ? 1000 : 1);
        return Number.isSafeInteger(time) && time <= 8640000000000000 ? time : undefined;
    }
    if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(text)) return undefined;
    const utc = /^(?:Etc\/)?(?:UTC|GMT)$/i.test(zone);
    const epoch = Date.parse(text.replace(' ', 'T') + (utc && !/Z$|[+-]\d{2}:?\d{2}$/.test(text) ? 'Z' : ''));
    return (utc || /Z$|[+-]\d{2}:?\d{2}$/.test(text)) && Number.isFinite(epoch) ? epoch : undefined;
}

// Include the server's UTC offset in the original response. In particular, LOCAL
// can be a different time zone from the browser, or ambiguous at a DST change.
export const instantFormat = '2006-01-02 15:04:05.000000000Z07:00';
export function withInstants(grid: Grid, displayFormat: string, zone: string): Grid {
    const index = grid.types.findIndex((t) => t.toLowerCase() === 'datetime');
    if (index < 0) return grid;
    const instants = new Map<unknown[], number>();
    const formatted = wireFormat(displayFormat) !== displayFormat;
    const rows = grid.rows.map((row) => {
        const time = measurementMs(row[index], displayFormat, zone);
        const visible = formatted
            ? row.map((v, c) =>
                  grid.types[c]?.toLowerCase() === 'datetime' && typeof v === 'string'
                      ? v.slice(0, displayFormat.length)
                      : v,
              )
            : row;
        if (time !== undefined) instants.set(visible, time);
        return visible;
    });
    return { ...grid, rows, instants };
}
export const wireFormat = (format: string) => (/^2006-01-02 15:04:05(?:\.0+)?$/.test(format) ? instantFormat : format);

// Only prefill simple, single-table reads. The dialog still validates against
// the account's visible catalog and asks the user to confirm before opening.
export function sourceHint(query: STATEMENT_TYPE, db: string, owner: string): Source | undefined {
    if (query.env?.bridge || query.text.match(/\bfrom\b/gi)?.length !== 1) return undefined;
    const m =
        /^\s*select\s+[\w$.*,]+(?:\s+[\w$.*,]+)*\s+from\s+([\w$]+(?:\.[\w$]+){0,2})(?:\s+where\s+name\s*=\s*'([^'\\]+)')?(?:\s+order\s+by\s+[\w$]+(?:\s+(?:asc|desc))?)?(?:\s+limit\s+\d+)?\s*;?\s*$/i.exec(
            query.text,
        );
    if (!m) return undefined;
    const parts = m[1].split('.');
    if (parts.length === 1) parts.unshift(owner);
    if (parts.length === 2) parts.unshift(query.env?.use || db);
    return { table: parts.join('.').toUpperCase(), tag: m[2] };
}
