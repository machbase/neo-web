import { useMemo, useRef, useState, type PointerEvent } from 'react';
import { columnStats, rowCount } from './results';
import { type ValueFilter, type Shape, selectBins, filterLabel, frequentValues } from './columnFilter';
import './distribution.scss';

type Props = {
    type?: string;
    column: string;
    index: number;
    rows: unknown[][];
    shape?: Shape;
    apply: (f: ValueFilter) => void;
};
export function Distribution({ type, column, index, rows, shape, apply }: Props) {
    const st = useMemo(() => shape ?? columnStats(rows, index, type), [shape, rows, index, type]);
    const anchor = useRef<{ pointer: number; bin: number }>();
    const [range, mark] = useState<[number, number]>();
    const values = useMemo(() => (st.numeric ? undefined : frequentValues(rows, index)), [st.numeric, rows, index]);
    const bins = values ? values.map((item) => item.count) : st.min === st.max ? [st.count] : st.buckets;
    const high = Math.max(...bins, 1);
    const span = (e: PointerEvent<HTMLDivElement>) => {
        const rect = e.currentTarget.getBoundingClientRect();
        return Math.min(bins.length - 1, Math.max(0, Math.floor(((e.clientX - rect.left) * bins.length) / rect.width)));
    };
    const start = (e: PointerEvent<HTMLDivElement>) => {
        if (!st.numeric || e.button !== 0 || !e.isPrimary) return;
        const bin = span(e);
        anchor.current = { pointer: e.pointerId, bin };
        mark([bin, bin]);
        e.currentTarget.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent<HTMLDivElement>) => {
        if (anchor.current?.pointer !== e.pointerId) return;
        const a = anchor.current.bin,
            b = span(e);
        mark([Math.min(a, b), Math.max(a, b)]);
    };
    const finish = (e: PointerEvent<HTMLDivElement>) => {
        if (anchor.current?.pointer !== e.pointerId) return;
        const a = anchor.current.bin,
            b = span(e);
        anchor.current = undefined;
        mark(undefined);
        if (bins.slice(Math.min(a, b), Math.max(a, b) + 1).some((n) => n > 0)) apply(selectBins(index, st, a, b));
    };
    if (!rows.length) return null;
    return (
        <div
            className="nc-dist"
            data-testid={'distribution-' + index}
            role="group"
            aria-label={column + ' distribution'}
            title={
                values ? 'Most frequent values · click to filter' : 'Click or drag across the bars to filter the loaded rows'
            }
        >
            {!!bins.length && (
                <div
                    className="nc-bars"
                    onPointerDown={start}
                    onPointerMove={move}
                    onPointerUp={finish}
                    onLostPointerCapture={() => {
                        anchor.current = undefined;
                        mark(undefined);
                    }}
                >
                    {bins.map((count, i) => {
                        const filter: ValueFilter = values
                            ? { index, kind: 'value', text: values[i].text }
                            : selectBins(index, st, i);
                        const label = column + ' ' + filterLabel(filter) + ' · ' + rowCount(count);
                        return (
                            <button
                                key={i}
                                title={label}
                                aria-label={label}
                                data-count={count}
                                aria-disabled={!count}
                                className={range && i >= range[0] && i <= range[1] ? 'is-selected' : ''}
                                onClick={(e) => {
                                    if (count && (values || e.detail === 0)) apply(filter);
                                }}
                            >
                                <i style={{ height: (count ? Math.max(10, (count / high) * 100) : 3) + '%' }} />
                            </button>
                        );
                    })}
                </div>
            )}
            {st.missing > 0 && (
                <button
                    className="nc-null"
                    title={column + ' · ' + rowCount(st.missing) + ' with NULL'}
                    aria-label={'Filter NULL in ' + column}
                    onClick={() => apply({ index, kind: 'null' })}
                >
                    NULL {st.missing}
                </button>
            )}
        </div>
    );
}
