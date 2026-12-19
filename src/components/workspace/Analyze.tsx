import { useEffect, useRef, useState } from 'react';
import moment from 'moment';
import { LuChartSpline, LuPlay, LuPlus, LuSquare, LuX } from 'react-icons/lu';
import { DB_NUMBER_TYPE } from '@/utils/constants';
import type { Grid } from '../sql/results';
import { type Column, type Table, readGrid, tableSource, useGrid } from './catalog';
import { signalSearchSql, SIGNAL_LIMIT } from './dataSearch';
import { Dialog, Empty } from './ui';
import {
    aggregates,
    DAY,
    intervals,
    latestSql,
    parseBuckets,
    previous,
    timeMs,
    trendSql,
    checkWindow,
    type Aggregate,
    type Observation,
    type Selection,
    type TrendQuery,
    type WindowMs,
} from './trend';
import { TrendDetails } from './TrendDetails';
import type { SavedAnalysis } from './snapshot';

const periods = [
    ['15 minutes', 900000],
    ['1 hour', 3600000],
    ['6 hours', 21600000],
    ['24 hours', DAY],
    ['7 days', DAY * 7],
] as const;
const local = (stamp: number) => moment(stamp).format('YYYY-MM-DDTHH:mm:ss.SSS');

const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
type Props = {
    saved?: SavedAnalysis;
    asset?: string;
    table: Table;
    meta: Grid;
    columns: Column[];
    active: boolean;
    initialColumn?: string;
    initialTags: string[];
};
export type Run = { captured: number; current: Observation; reference?: Observation; shift: number; signature: string };

function SignalPicker({
    source,
    columns,
    chosen,
    close,
    apply,
}: {
    source: Selection;
    columns: Column[];
    chosen: string[];
    close: () => void;
    apply: (tags: string[]) => void;
}) {
    const [tags, select] = useState(chosen);
    const [input, edit] = useState('');
    const [filter, search] = useState('');
    useEffect(() => {
        const timer = setTimeout(() => search(input.trim()), 220);
        return () => clearTimeout(timer);
    }, [input]);
    const metadata = columns.filter((c) => c.type === 'JSON' && c.desc.startsWith('meta')).map((c) => c.name);
    const { data, error } = useGrid(signalSearchSql(source.table, source.name!, metadata, filter, 101));
    const toggle = (name: string) =>
        select((list) => (list.includes(name) ? list.filter((t) => t !== name) : list.concat(name)));
    return (
        <Dialog title="Select signals" onClose={close}>
            <div className="nw-between">
                <small>{source.table.full}</small>
                <strong>
                    {tags.length} / {SIGNAL_LIMIT}
                </strong>
            </div>
            <input
                type="search"
                autoFocus
                aria-label="Filter signals"
                maxLength={120}
                placeholder="Search tag or equipment"
                value={input}
                onChange={(e) => edit(e.target.value)}
            />
            <div className="ne-signal-options">
                {error ? (
                    <Empty error>{error}</Empty>
                ) : !data ? (
                    <Empty>Finding signals…</Empty>
                ) : !data.rows.length ? (
                    <Empty>No signals found.</Empty>
                ) : (
                    data.rows.slice(0, 100).map((row) => {
                        const id = String(row[0]);
                        return (
                            <label key={id} className="nw-check">
                                <input
                                    type="checkbox"
                                    checked={tags.includes(id)}
                                    disabled={!tags.includes(id) && tags.length >= SIGNAL_LIMIT}
                                    onChange={() => toggle(id)}
                                />
                                {id}
                            </label>
                        );
                    })
                )}
            </div>
            {data && data.rows.length > 100 && (
                <small>First 100 tags shown. Refine your search to find another signal.</small>
            )}
            <div className="nw-between">
                <button className="nw-text" onClick={() => select([])}>
                    Clear selection
                </button>
                <button className="nw-btn primary" disabled={!tags.length} onClick={() => apply(tags)}>
                    Use {tags.length} {tags.length === 1 ? 'signal' : 'signals'}
                </button>
            </div>
        </Dialog>
    );
}
async function loadPeriod(query: TrendQuery, signal: AbortSignal): Promise<Observation> {
    const sql = trendSql(query);
    const data = await readGrid(sql, signal);
    return { query, sql, points: parseBuckets(query, data) };
}
export function Analyze({ table, meta, columns, active, initialColumn, initialTags, saved, asset }: Props) {
    const snapshot = saved?.snapshot;
    const fixed = snapshot && !saved?.latest ? snapshot : undefined;
    const defaults = tableSource(table, columns);
    const times = columns.filter((c) => c.type === 'DATETIME' && !c.desc.startsWith('meta')).map((c) => c.name);
    if (table.kind === 'LOG') times.push('_ARRIVAL_TIME');
    const values = columns
        .filter((c) => DB_NUMBER_TYPE.includes(c.type) && !c.desc.startsWith('base') && !c.desc.startsWith('meta'))
        .map((c) => c.name);
    const tagged = table.kind === 'TAG';
    const [tags, setTags] = useState(initialTags);
    const [value, setValue] = useState(
        snapshot?.value ||
            (initialColumn && values.includes(initialColumn)
                ? initialColumn
                : values.find((v) => v === defaults.value) || values[0]),
    );
    const [time, setTime] = useState(
        snapshot?.time ||
            (initialColumn && times.includes(initialColumn)
                ? initialColumn
                : times.find((t) => t === defaults.time) || times[0]),
    );
    const [aggregate, method] = useState<Aggregate>(snapshot?.aggregate || 'avg');
    const [step, bucket] = useState<number>(snapshot?.interval || 60000);
    const [duration, period] = useState(snapshot ? (fixed ? 0 : snapshot.end - snapshot.start) : 3600000);
    const [anchor, base] = useState(tagged && time === defaults.time ? 'latest' : 'now');
    const [from, begin] = useState(() => local(fixed?.start ?? Date.now() - 3600000));
    const [to, finish] = useState(() => local(fixed?.end ?? Date.now()));
    const [compare, baseline] = useState(snapshot?.shift || 0);
    const [busy, wait] = useState(false);
    const [error, fail] = useState('');
    const [run, show] = useState<Run>();
    const [dialog, modal] = useState<'signals'>();
    const [selected, select] = useState<WindowMs>();
    const pending = useRef<AbortController>();
    const latestAllowed = !tagged || time === defaults.time;
    const query: Selection = {
        table,
        time,
        name: tagged ? defaults.name : undefined,
        value,
        tags,
        aggregate,
        interval: intervals.find((i) => i.ms === step)!,
    };
    const signature = JSON.stringify([value, time, aggregate, step, duration, anchor, from, to]);
    const unavailable =
        snapshot &&
        (snapshot.table !== table.full ||
            snapshot.kind !== table.kind ||
            snapshot.name !== query.name ||
            !times.includes(snapshot.time) ||
            !values.includes(snapshot.value))
            ? 'The source schema has changed. Check the table and columns before running a new analysis.'
            : tagged && !columns.some((c) => c.desc === 'base time')
              ? 'This TAG table uses a numeric base. Use the Data Viewer for a distance axis.'
              : !times.length || !values.length
                ? 'A timestamp and a numeric column are required for time-series analysis.'
                : '';
    const incomplete = tagged && !tags.length;
    const close = () => modal(undefined);
    const dirty = !!run && (run.signature !== signature || JSON.stringify(tags) !== JSON.stringify(run.current.query.tags));
    // Only Run advances a rolling range. Adding signals or a baseline keeps
    // the exact displayed endpoints, even if newer data arrived meanwhile.
    const execute = async (action: 'run' | 'signals' | 'compare', newTags = tags, shift = compare) => {
        if (pending.current || unavailable || !time || !value || (tagged && !newTags.length)) return;
        const ctl = new AbortController();
        pending.current = ctl;
        const { signal } = ctl;
        wait(true);
        fail('');
        try {
            let current: Observation;
            if (action === 'compare' && run) current = run.current;
            else {
                const options = { ...query, tags: newTags };
                let range: WindowMs;
                if (action === 'signals' && run && run.signature === signature) {
                    range = { start: run.current.query.start, end: run.current.query.end };
                } else if (!duration) {
                    // Keep the exact saved epoch through a repeated local hour at DST fall-back.
                    range = {
                        start: fixed && from === local(fixed.start) ? fixed.start : Date.parse(from),
                        end: fixed && to === local(fixed.end) ? fixed.end : Date.parse(to),
                    };
                } else {
                    let end = Date.now() + 1;
                    if (anchor === 'latest' && latestAllowed) {
                        const stamp = (await readGrid(latestSql(options), signal)).rows[0]?.[0];
                        if (stamp == null || String(stamp) === '0')
                            throw new Error('No latest measurement found. Select a period ending now or specify dates.');
                        end = timeMs(stamp) + 1;
                    }
                    range = { start: end - duration, end };
                }
                checkWindow(range);
                current = await loadPeriod({ ...options, ...range }, signal);
            }
            if (signal.aborted) return;
            const reference = shift
                ? await loadPeriod({ ...current.query, ...previous(current.query, shift) }, signal)
                : undefined;
            if (signal.aborted) return;
            if (action === 'run' || !run || run.signature !== signature) select(undefined);
            show({
                current,
                reference,
                shift,
                signature,
                captured: action === 'compare' && run ? run.captured : Date.now(),
            });
            baseline(shift);
        } catch (e) {
            if (!signal.aborted) fail(e instanceof Error ? e.message : String(e));
        } finally {
            if (ctl === pending.current) {
                wait(false);
                pending.current = undefined;
            }
        }
    };
    const latestAction = useRef(execute);
    latestAction.current = execute;
    useEffect(() => {
        if (initialTags.length || snapshot) void latestAction.current('run');
        return () => {
            pending.current?.abort();
            pending.current = undefined;
        };
    }, [initialTags.length, snapshot]);
    if (unavailable) return <Empty>{unavailable}</Empty>;
    const updateSignals = (next: string[]) => {
        close();
        setTags(next);
        if (next.length && (!run || run.signature === signature)) void execute('signals', next);
        if (!next.length) {
            show(undefined);
            select(undefined);
            fail('');
        }
    };
    const changePeriod = (ms: number) => {
        period(ms);
        if (ms && ms / step > 1440) bucket(intervals.find((i) => ms / i.ms <= 1440)?.ms || 3600000);
        if (!ms && run) {
            begin(local(run.current.query.start));
            finish(local(run.current.query.end));
        }
    };
    return (
        <div className="ne-analyze nw-stack" data-testid="data-analysis">
            {saved && (
                <small className="nw-warn">
                    New query from {saved.name} · {saved.latest ? 'Latest window' : 'Saved time range'}. The saved summary is
                    unchanged.
                </small>
            )}
            <div className="nw-card ne-query">
                {tagged && (
                    <div className="ne-tags">
                        <span>Signals</span>
                        {tags.map((tag) => (
                            <button
                                key={tag}
                                className="ne-chip"
                                title={'Remove ' + tag}
                                disabled={busy}
                                onClick={() => updateSignals(tags.filter((s) => s !== tag))}
                            >
                                {tag}
                                <LuX />
                            </button>
                        ))}
                        <button className="nw-text" onClick={() => modal('signals')} disabled={busy}>
                            <LuPlus />
                            {tags.length ? 'Edit signals' : 'Select signals'}
                        </button>
                    </div>
                )}
                <div className="ne-controls">
                    <label>
                        Measurement
                        <select disabled={busy} value={value} onChange={(e) => setValue(e.target.value)}>
                            {values.map((v) => (
                                <option key={v}>{v}</option>
                            ))}
                        </select>
                    </label>
                    <label>
                        Time column
                        <select
                            value={time}
                            disabled={busy || times.length === 1}
                            onChange={(e) => {
                                setTime(e.target.value);
                                base('now');
                            }}
                        >
                            {times.map((t) => (
                                <option key={t}>{t}</option>
                            ))}
                        </select>
                    </label>
                    <label>
                        Period
                        <select value={duration} disabled={busy} onChange={(e) => changePeriod(Number(e.target.value))}>
                            {periods.map(([label, ms]) => (
                                <option value={ms} key={ms}>
                                    {label}
                                </option>
                            ))}
                            {duration > 0 && !periods.some(([, ms]) => ms === duration) && (
                                <option value={duration}>Saved duration</option>
                            )}
                            <option value={0}>Custom</option>
                        </select>
                    </label>
                    {!!duration && (
                        <label>
                            Ending at
                            <select value={anchor} disabled={busy} onChange={(e) => base(e.target.value)}>
                                <option value="latest" disabled={!latestAllowed}>
                                    Latest sample
                                </option>
                                <option value="now">Now</option>
                            </select>
                        </label>
                    )}
                    <label>
                        Aggregation
                        <select value={aggregate} disabled={busy} onChange={(e) => method(e.target.value as Aggregate)}>
                            {Object.entries(aggregates).map(([k, v]) => (
                                <option value={k} key={k}>
                                    {v}
                                </option>
                            ))}
                        </select>
                    </label>
                    {aggregate !== 'raw' && (
                        <label>
                            Interval
                            <select value={step} disabled={busy} onChange={(e) => bucket(Number(e.target.value))}>
                                {intervals.map((i) => (
                                    <option key={i.ms} value={i.ms}>
                                        {i.label}
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                    <button
                        className="nw-btn primary"
                        data-testid="analysis-run"
                        disabled={!busy && incomplete}
                        onClick={() => (busy ? pending.current?.abort() : execute('run'))}
                    >
                        {busy ? <LuSquare /> : <LuPlay />}
                        {busy ? 'Stop' : 'Run'}
                    </button>
                </div>
                {!duration && (
                    <div className="nw-line">
                        <label>
                            From
                            <input
                                type="datetime-local"
                                step=".001"
                                disabled={busy}
                                value={from}
                                onChange={(e) => begin(e.target.value)}
                            />
                        </label>
                        <label>
                            To (exclusive)
                            <input
                                type="datetime-local"
                                step=".001"
                                disabled={busy}
                                value={to}
                                onChange={(e) => finish(e.target.value)}
                            />
                        </label>
                        <small>{localZone}</small>
                    </div>
                )}
            </div>
            {dialog === 'signals' && (
                <SignalPicker source={query} columns={columns} chosen={tags} close={close} apply={updateSignals} />
            )}
            {error && (
                <p className="nw-error" role="alert">
                    {error}
                    {run ? ' The last successful result is still displayed.' : ''}
                </p>
            )}
            {dirty && (
                <p className="nw-warn" role="status">
                    Settings changed. Run to update the chart and table.
                </p>
            )}
            {!run && !error && (
                <div className="nw-card ne-ready">
                    <LuChartSpline />
                    <h2>{busy ? 'Reading data…' : incomplete ? 'Choose signals to compare' : 'Ready to analyze'}</h2>
                    {!busy && (
                        <p>Compare signals on a shared timeline, then drag over the chart to measure a smaller interval.</p>
                    )}
                    {!busy && incomplete && (
                        <button className="nw-btn primary" onClick={() => modal('signals')}>
                            Choose up to {SIGNAL_LIMIT} signals
                        </button>
                    )}
                </div>
            )}
            {run && (
                <TrendDetails
                    saved={saved}
                    asset={asset}
                    run={run}
                    selected={selected}
                    select={select}
                    active={active}
                    busy={busy || dirty}
                    meta={meta}
                    onCompare={(shift) => execute('compare', tags, shift)}
                />
            )}
        </div>
    );
}
