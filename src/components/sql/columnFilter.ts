import { BIN_COUNT, binBoundary, columnStats, numberValue } from './results';

export type Shape = ReturnType<typeof columnStats>;
export type ValueFilter = { index: number } & (
    | { kind: 'range'; min: number; max: number; closed: boolean }
    | { kind: 'null' }
    | { kind: 'value'; text: string }
);

export function selectBins(index: number, stats: Shape, a: number, b = a): ValueFilter {
    const lo = Math.min(a, b),
        hi = Math.max(a, b) + 1;
    return {
        index,
        kind: 'range',
        min: binBoundary(stats.min, stats.max, lo),
        max: binBoundary(stats.min, stats.max, hi),
        closed: hi === BIN_COUNT || stats.min === stats.max,
    };
}

export function filterLabel(f: ValueFilter) {
    if (f.kind === 'null') return 'is NULL';
    if (f.kind === 'value') return '= ' + (f.text || '""');
    if (f.min === f.max && f.closed) return '= ' + f.min;
    const fmt = (x: number) => x.toLocaleString(undefined, { maximumSignificantDigits: 7 });
    return '[' + fmt(f.min) + ', ' + fmt(f.max) + (f.closed ? ']' : ')');
}
export function matchingRows(rows: unknown[][], filters: ValueFilter[]) {
    if (!filters.length) return rows;
    return rows.filter((row) =>
        filters.every((f) => {
            const value = row[f.index];
            if (f.kind === 'null') return value == null;
            if (f.kind === 'value') return value != null && String(value) === f.text;
            const n = numberValue(value);
            return n !== null && n >= f.min && (f.closed ? n <= f.max : n < f.max);
        }),
    );
}
export function frequentValues(rows: unknown[][], index: number) {
    const counts = new Map<string, number>();
    for (const row of rows) {
        if (row[index] == null) continue;
        const label = String(row[index]);
        counts.set(label, (counts.get(label) || 0) + 1);
    }
    return [...counts]
        .sort((a, b) => b[1] - a[1])
        .slice(0, BIN_COUNT)
        .map(([text, count]) => ({ text, count }));
}
