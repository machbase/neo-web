import { useState, useEffect, useRef } from 'react';
import {
    LuChartSpline,
    LuCodeXml,
    LuDownload,
    LuLayoutDashboard,
    LuRotateCcw,
    LuSquareTerminal,
    LuScanLine,
} from 'react-icons/lu';
import moment from 'moment';
import { Toast } from '@/design-system/components';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { downloadCsv } from '../sql/downloadCsv';
import type { Grid } from '../sql/results';
import { boardFor } from './analysisBoard';
import { DataGrid, Dialog, Empty } from './ui';
import { useWorkspace, type Source } from './workspace';
import {
    aggregates,
    DAY,
    inWindow,
    selectionWindow,
    seriesNames,
    summarize,
    trendSql,
    previous,
    type TrendQuery,
    type WindowMs,
    type Bucket,
} from './trend';
import { TrendChart } from './TrendChart';
import type { Run } from './Analyze';

const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const local = (stamp: number) => moment(stamp).format('YYYY-MM-DDTHH:mm:ss.SSS');
const rangeName = (range: WindowMs) => {
    const format = range.end - range.start < 1000 ? 'MMM D, HH:mm:ss.SSS' : 'MMM D, HH:mm:ss';
    return moment(range.start).format(format) + ' – ' + moment(range.end).format(format);
};
function PickWindow({
    query,
    origin,
    selected,
    close,
    apply,
}: {
    query: TrendQuery;
    origin?: number;
    selected?: WindowMs;
    close: () => void;
    apply: (w: WindowMs) => void;
}) {
    const [start, from] = useState(local((selected || query).start));
    const [end, to] = useState(local((selected || query).end));
    const [message, fail] = useState('');
    const commit = () => {
        const a = Date.parse(start),
            b = Date.parse(end);
        if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b || a < query.start || b > query.end) {
            fail('Choose a start and end inside the displayed period.');
            return;
        }
        apply(selectionWindow(query, a, b, origin));
    };
    return (
        <Dialog title="Select range" onClose={close}>
            <p>
                {rangeName(query)} · {localZone}. Selection includes intersecting buckets.
            </p>
            <div className="nw-fields">
                <label>
                    From
                    <input type="datetime-local" step=".001" value={start} onChange={(e) => from(e.target.value)} />
                </label>
                <label>
                    To (exclusive)
                    <input type="datetime-local" step=".001" value={end} onChange={(e) => to(e.target.value)} />
                </label>
            </div>
            {message && <p className="nw-error">{message}</p>}
            <button className="nw-btn primary" onClick={commit}>
                Apply range
            </button>
        </Dialog>
    );
}

const display = (n: number) => n.toLocaleString(undefined, { maximumSignificantDigits: 6 });

function Summary({ rows, tags, previousRows }: { rows: Bucket[]; tags: string[]; previousRows?: Bucket[] }) {
    const stats = summarize(rows, tags);
    const prior = previousRows && summarize(previousRows, tags);
    return (
        <div className="nw-grid ne-summary" data-testid="analysis-summary">
            <table>
                <thead>
                    <tr>
                        <th>Signal</th>
                        {prior && <th>Period</th>}
                        <th>Samples</th>
                        <th>Average</th>
                        <th>Minimum</th>
                        <th>Maximum</th>
                        <th title="Population standard deviation">Std. dev.</th>
                        {prior && <th>Δ average</th>}
                    </tr>
                </thead>
                <tbody>
                    {stats.map((row, i) => {
                        const before = prior?.[i];
                        return [row, ...(before ? [before] : [])].map((item, j) => (
                            <tr key={i + '-' + j} className={j ? 'ne-previous' : ''}>
                                <td title={item.tag}>{item.tag}</td>
                                {prior && <td>{j ? 'Previous' : 'Selected'}</td>}
                                <td>{item.count.toLocaleString()}</td>
                                {[item.mean, item.min, item.max, item.sigma].map((num, col) => (
                                    <td key={col}>{item.count ? display(num) : '—'}</td>
                                ))}
                                {prior && (
                                    <td>
                                        {j === 0 && item.count && before?.count
                                            ? (item.mean > before.mean ? '+' : '') + display(item.mean - before.mean)
                                            : '—'}
                                    </td>
                                )}
                            </tr>
                        ));
                    })}
                </tbody>
            </table>
        </div>
    );
}

type DetailProps = {
    run: Run;
    selected?: WindowMs;
    select: (range?: WindowMs) => void;
    active: boolean;
    busy: boolean;
    meta: Grid;
    onCompare: (shift: number) => void;
};
export function TrendDetails({ run, selected, select, active, busy, meta, onCompare }: DetailProps) {
    const { current, reference, shift } = run;
    const q = current.query;
    const { open, sql } = useWorkspace();
    const [dialog, show] = useState<'sql' | 'range'>();
    const [dataPage, viewPage] = useState(0);
    useEffect(() => viewPage(0), [current]);
    const detail = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (selected && detail.current) {
            const summary = detail.current.querySelector('.ne-summary');
            const page = detail.current.closest('.nw-page');
            if (summary && page) {
                const missing = summary.getBoundingClientRect().bottom - page.getBoundingClientRect().bottom;
                const room = detail.current.getBoundingClientRect().top - page.getBoundingClientRect().top - 210;
                if (missing > 0 && room > 0) page.scrollBy({ top: Math.min(room, missing + 14), behavior: 'smooth' });
            }
        }
    }, [selected]);
    const close = () => show(undefined);
    const range = selected || q;
    const points = inWindow(current.points, range, q);
    const old = reference ? inWindow(reference.points, previous(range, shift), reference.query) : undefined;
    const signals = seriesNames(q);
    const filter = (w?: WindowMs) => {
        select(w);
        viewPage(0);
    };
    const source: Source = {
        table: q.table.full,
        time: q.time,
        value: q.value,
        name: q.name,
        tag: q.tags[0],
        start: range.start,
        end: range.end - 1,
        aggregate: q.aggregate,
        zone: localZone,
    };
    const compareLabel = shift === DAY ? 'Previous day' : 'Previous week';
    const selectedSql = selected ? trendSql({ ...q, ...selected }) : current.sql;
    const code = [
        selectedSql,
        ...(reference ? [selected ? trendSql({ ...reference.query, ...previous(range, shift) }) : reference.sql] : []),
    ].join('\n\n');
    const sendBoard = (kind: 'dsh' | 'taz') => {
        try {
            const board = boardFor(source, kind, meta.rows, {
                tags: q.tags,
                kind: q.table.kind.toLowerCase(),
                interval: q.aggregate === 'raw' ? undefined : q.interval,
                shift,
            });
            open(board);
        } catch (e) {
            Toast.error(e instanceof Error ? e.message : String(e));
        }
    };
    const columns = ['Period', 'Signal', 'Time · ' + localZone, aggregates[q.aggregate], 'Samples'];
    const records = [
        ...points.map((p) => ({ p, label: 'Selected' })),
        ...(old || []).map((p) => ({ p, label: compareLabel })),
    ];
    const pageSize = 50;
    const offset = dataPage * pageSize < records.length ? dataPage * pageSize : 0;
    const raw = records
        .slice(offset, offset + pageSize)
        .map(({ p, label }) => [label, p.tag, moment(p.at).format('YYYY-MM-DD HH:mm:ss.SSS'), p.value, p.count]);
    return (
        <>
            <div className="nw-card ne-trend">
                <div className="nw-between">
                    <div>
                        <h2>
                            {q.value} · {aggregates[q.aggregate]}
                            {q.aggregate !== 'raw' ? ' / ' + q.interval.label : ''}
                        </h2>
                        <small>
                            {rangeName(q)} · {localZone}
                        </small>
                    </div>
                    <div className="nw-line">
                        <label className="nw-check">
                            Compare
                            <select
                                aria-label="Compare period"
                                disabled={busy}
                                value={shift}
                                onChange={(e) => {
                                    viewPage(0);
                                    onCompare(Number(e.target.value));
                                }}
                            >
                                <option value="0">Off</option>
                                <option value={DAY}>Previous day</option>
                                <option value={DAY * 7}>Previous week</option>
                            </select>
                        </label>
                        <button className="nw-btn" onClick={() => show('sql')}>
                            <LuCodeXml />
                            View SQL
                        </button>
                    </div>
                </div>
                {current.points.length || reference?.points.length ? (
                    <TrendChart
                        current={current}
                        reference={reference}
                        selected={selected}
                        select={filter}
                        active={active}
                    />
                ) : (
                    <Empty>No readings in this period. Try a different range.</Empty>
                )}
                {reference && (
                    <div className="nw-between">
                        <small>
                            {compareLabel} · {rangeName(reference.query)} · shifted by {(shift / DAY) * 24} hours
                        </small>
                        {!reference.points.length && <small className="nw-warn">No comparison data in this period.</small>}
                    </div>
                )}
                <div className="ne-selection nw-between">
                    <div className="nw-line">
                        <button className="nw-text" onClick={() => show('range')}>
                            <LuScanLine />
                            {selected ? 'Edit range' : 'Select range'}
                        </button>
                        {selected ? (
                            <>
                                <strong>{rangeName(selected)}</strong>
                                <button className="nw-text" onClick={() => filter()}>
                                    <LuRotateCcw />
                                    Reset
                                </button>
                            </>
                        ) : (
                            <small>Drag across the chart to compare a shorter range.</small>
                        )}
                    </div>
                    <div className="nw-line">
                        {q.name && q.aggregate !== 'raw' && (
                            <button className="nw-btn" disabled={busy || !points.length} onClick={() => sendBoard('taz')}>
                                <LuChartSpline />
                                Tag Analyzer
                            </button>
                        )}
                        <button
                            className="nw-btn"
                            disabled={busy || !points.length}
                            onClick={() => sendBoard('dsh')}
                            title="Create an editable dashboard. Use Save in that tab to keep it."
                        >
                            <LuLayoutDashboard />
                            Create dashboard
                        </button>
                    </div>
                </div>
            </div>
            <div ref={detail} className="nw-stack ne-detail">
                <div className="nw-between">
                    <h2>{selected ? 'Selected range' : 'Period summary'}</h2>
                    <small>Underlying measurements · NULL values excluded · population standard deviation</small>
                </div>
                <Summary rows={points} previousRows={old} tags={signals} />
                <div className="nw-between">
                    <h2>
                        Data <small>{records.length.toLocaleString()} points</small>
                    </h2>
                    <button
                        className="nw-text"
                        disabled={!records.length}
                        onClick={() =>
                            downloadCsv(
                                {
                                    columns: ['Period', 'Signal', 'Time (ns)', aggregates[q.aggregate], 'Samples'],
                                    rows: records.map(({ p, label }) => [label, p.tag, p.stamp, p.value, p.count]),
                                },
                                q.table.name + '-analysis',
                            )
                        }
                    >
                        <LuDownload />
                        Download CSV
                    </button>
                </div>
                {records.length ? (
                    <DataGrid columns={columns} rows={raw} sort={false} />
                ) : (
                    <Empty>No data in this range.</Empty>
                )}
                {records.length > pageSize && (
                    <div className="nw-between">
                        <small>
                            {offset + 1}–{offset + raw.length} of {records.length}
                        </small>
                        <div className="nw-line">
                            <button
                                className="nw-btn"
                                disabled={offset === 0}
                                onClick={() => viewPage(offset / pageSize - 1)}
                            >
                                Previous
                            </button>
                            <button
                                className="nw-btn"
                                disabled={offset + pageSize >= records.length}
                                onClick={() => viewPage(offset / pageSize + 1)}
                            >
                                Next
                            </button>
                        </div>
                    </div>
                )}
            </div>
            {dialog === 'range' && (
                <PickWindow
                    query={q}
                    origin={current.points[0]?.at ?? reference?.points[0]?.at}
                    selected={selected}
                    close={close}
                    apply={(w) => {
                        filter(w);
                        close();
                    }}
                />
            )}
            {dialog === 'sql' && (
                <Dialog title={selected ? 'SQL for selected range' : 'Generated SQL'} onClose={close}>
                    <p>
                        Fixed start, exclusive end. {reference ? 'The second statement reads the comparison period. ' : ''}
                        Opening the editor will not run the query.
                    </p>
                    <pre data-testid="analysis-sql">{code}</pre>
                    <div className="nw-between">
                        <button className="nw-btn" onClick={() => ClipboardCopy(code)}>
                            Copy SQL
                        </button>
                        <button
                            className="nw-btn primary"
                            onClick={() => {
                                close();
                                sql(code, q.table.name + '-analysis.sql', {
                                    format: 'ns',
                                    source: signals.length === 1 && !reference ? source : undefined,
                                });
                            }}
                        >
                            <LuSquareTerminal />
                            Open in SQL editor
                        </button>
                    </div>
                </Dialog>
            )}
        </>
    );
}
