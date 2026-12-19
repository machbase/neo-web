import { useId, useRef, useState } from 'react';
import { columnStats, numberValue, type Grid } from '../sql/results';
import { Empty } from '../workspace/ui';
import './index.scss';

// The chart only consumes the displayed rows. There is no network or query
// dependency, even for a change of axis, theme or selected point.
export default function ResultChart({
    grid,
    selected,
    onSelect,
}: {
    grid: Grid;
    selected: number;
    onSelect: (i: number) => void;
}) {
    const { rows, columns } = grid;
    const [x, setX] = useState(() => Math.max(0, grid.types?.findIndex((t) => t === 'datetime') ?? 0));
    const [y, setY] = useState(() =>
        Math.max(
            0,
            columns.findIndex(
                (_, i) => i !== x && grid.types?.[i] !== 'datetime' && rows.some((r) => numberValue(r[i]) !== null),
            ),
        ),
    );
    const [style, setStyle] = useState('Line');
    const [hover, show] = useState<number>();
    const [span, setSpan] = useState(1);
    const svg = useRef<SVGSVGElement>(null);
    const gradient = useId().replace(/:/g, '');
    const values = rows.map((r) => numberValue(r[y]));
    const numeric = values.filter((n): n is number => n != null);
    const min = Math.min(...numeric, style === 'Bars' ? 0 : Infinity);
    const max = Math.max(...numeric, style === 'Bars' ? 0 : -Infinity);
    const margin = max === min ? Math.abs(min) * 0.1 || 1 : (max - min) * 0.08;
    const lo = min - margin,
        hi = max + margin;
    const denom = rows.length - 1;
    const coords = rows.map((r) => {
        if (x === grid.types.findIndex((t) => t === 'datetime') && grid.instants?.has(r)) return grid.instants.get(r)!;
        const v = r[x];
        if (v == null || grid.types?.[x] !== 'datetime') return NaN;
        return Number.isFinite(Number(v)) ? Number(v) : Date.parse(String(v));
    });
    const distance = coords[denom] - coords[0];
    const timeAxis =
        Number.isFinite(distance) &&
        distance !== 0 &&
        coords.every((v, i) => Number.isFinite(v) && (!i || (v - coords[i - 1]) * distance >= 0));
    const X = (i: number) => (denom ? 12 + 976 * (timeAxis ? (coords[i] - coords[0]) / distance : i / denom) : 500);
    const Y = (v: number) => 6 + (188 * (hi - v)) / (hi - lo);
    const fmt = (n: number) => n.toLocaleString(undefined, { maximumSignificantDigits: 5 });
    const focus = Math.min(denom, Math.max(0, hover ?? selected));
    const current = values[focus];
    const axis = (key: 'X' | 'Y', value: number, set: (v: number) => void) => (
        <label>
            {key} axis
            <select aria-label={key + ' axis'} value={value} onChange={(e) => set(Number(e.target.value))}>
                {columns.map((c, i) => (
                    <option key={i} value={i}>
                        {c}
                    </option>
                ))}
            </select>
        </label>
    );
    const path = values.map((v, i) => (v === null ? '' : (values[i - 1] == null ? 'M' : 'L') + X(i) + ' ' + Y(v))).join(' ');
    const nearest = (clientX: number) => {
        const r = svg.current!.getBoundingClientRect();
        const pos = ((clientX - r.left) / r.width) * 1000;
        if (!timeAxis) return Math.min(denom, Math.max(0, Math.round((denom * (pos - 12)) / 976)));
        let a = 0,
            b = denom;
        while (b - a > 1) {
            const m = Math.floor((a + b) / 2);
            if (X(m) < pos) a = m;
            else b = m;
        }
        return Math.abs(pos - X(a)) <= Math.abs(pos - X(b)) ? a : b;
    };
    const start = Math.max(selected - span, 0),
        end = Math.min(selected + span, denom);
    const stats = columnStats(rows.slice(start, end + 1), y);
    const label = (index: number) => String(rows[index]?.[x] ?? 'NULL');
    const ticks = timeAxis || denom < 2 ? [0, denom] : [0, Math.floor(denom / 2), denom];
    return (
        <div className="nw-chart">
            <div className="nw-chart-tools">
                {axis('X', x, setX)}
                {axis('Y', y, setY)}
                <select aria-label="Chart type" value={style} onChange={(e) => setStyle(e.target.value)}>
                    {['Line', 'Bars', 'Points'].map((t) => (
                        <option key={t}>{t}</option>
                    ))}
                </select>
                <strong title={label(focus)}>
                    {label(focus)} · {String(rows[focus]?.[y] ?? 'NULL')}
                </strong>
            </div>
            {!rows.length ? (
                <Empty>No rows in this result.</Empty>
            ) : !numeric.length ? (
                <Empty>Choose a numeric Y axis.</Empty>
            ) : (
                <>
                    <div className="nw-plot">
                        <div className="nw-y-labels">
                            {[hi, (hi + lo) / 2, lo].map((v, i) => (
                                <span key={i}>{fmt(v)}</span>
                            ))}
                        </div>
                        <svg
                            viewBox="0 0 1000 200"
                            preserveAspectRatio="none"
                            ref={svg}
                            tabIndex={0}
                            role="slider"
                            aria-label="Selected measurement"
                            aria-valuemin={1}
                            aria-valuemax={rows.length}
                            aria-valuenow={selected + 1}
                            aria-valuetext={label(selected) + ' · ' + rows[selected]?.[y]}
                            onKeyDown={(e) => {
                                if (['ArrowRight', 'ArrowLeft'].includes(e.key)) {
                                    e.preventDefault();
                                    onSelect(Math.min(denom, Math.max(0, selected + (e.key === 'ArrowLeft' ? -1 : 1))));
                                    show(undefined);
                                }
                            }}
                            onMouseMove={(e) => show(nearest(e.clientX))}
                            onMouseLeave={() => show(undefined)}
                            onClick={(e) => onSelect(nearest(e.clientX))}
                        >
                            <defs>
                                <linearGradient id={gradient} x2="0" y2="1">
                                    <stop stopColor="currentColor" stopOpacity=".24" />
                                    <stop offset="1" stopColor="currentColor" stopOpacity="0" />
                                </linearGradient>
                            </defs>
                            {[6, 53, 100, 147, 194].map((n) => (
                                <path
                                    key={n}
                                    d={'M0 ' + n + 'H1000'}
                                    stroke="var(--nw-rule)"
                                    strokeDasharray="4 5"
                                    vectorEffect="non-scaling-stroke"
                                />
                            ))}
                            {denom > 1 && (
                                <rect
                                    x={X(start) - 5}
                                    y={0}
                                    width={X(end) - X(start) + 10}
                                    height="200"
                                    fill="currentColor"
                                    opacity=".06"
                                />
                            )}
                            {style === 'Line' && denom > 0 && numeric.length === rows.length && (
                                <path d={path + 'L988 200H12Z'} fill={'url(#' + gradient + ')'} />
                            )}
                            {style === 'Line' && (
                                <path
                                    d={path}
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    vectorEffect="non-scaling-stroke"
                                />
                            )}
                            {values.map((v, i) =>
                                v == null ? null : style === 'Bars' ? (
                                    <path
                                        key={i}
                                        d={'M' + X(i) + ' ' + Y(0) + 'V' + Y(v)}
                                        stroke="currentColor"
                                        strokeWidth={Math.max(0.45, Math.min(19, 650 / rows.length))}
                                    />
                                ) : (
                                    (style === 'Points' ||
                                        rows.length < 65 ||
                                        i === focus ||
                                        (values[i - 1] == null && values[i + 1] == null)) && (
                                        <path
                                            key={i}
                                            d={'M' + X(i) + ' ' + Y(v) + 'h.01'}
                                            stroke="currentColor"
                                            strokeLinecap="round"
                                            strokeWidth={i === focus ? 10 : 4}
                                            vectorEffect="non-scaling-stroke"
                                        />
                                    )
                                ),
                            )}
                            <path
                                d={'M' + X(focus) + ' 0V200'}
                                stroke="var(--nw-muted)"
                                strokeDasharray="4 4"
                                vectorEffect="non-scaling-stroke"
                            />
                            {current != null && (
                                <path
                                    d={'M' + X(focus) + ' ' + Y(current) + 'h.01'}
                                    stroke="var(--nw-text)"
                                    strokeLinecap="round"
                                    strokeWidth="5"
                                    vectorEffect="non-scaling-stroke"
                                />
                            )}
                        </svg>
                        <div className="nw-x-labels">
                            {[...new Set(ticks)].map((i) => (
                                <span key={i} title={label(i)}>
                                    {label(i)}
                                </span>
                            ))}
                        </div>
                    </div>
                    <div className="nw-chart-foot">
                        <label>
                            Window{' '}
                            <select value={span} onChange={(e) => setSpan(Number(e.target.value))}>
                                {[1, 5, 10, 30].map((n) => (
                                    <option key={n} value={n}>
                                        ±{n} rows
                                    </option>
                                ))}
                            </select>
                        </label>
                        <span>
                            Rows {start + 1}–{end + 1}
                        </span>
                        {stats.count > 0 && (
                            <>
                                <span>Avg {fmt(stats.mean)}</span>
                                <span>Max {fmt(stats.max)}</span>
                            </>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
