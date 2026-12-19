import { useEffect, useRef, useState, useMemo } from 'react';
import { Distribution } from './Distribution';
import { sqlAdvice } from './sqlAdvice';
import { matchingRows, filterLabel, type ValueFilter } from './columnFilter';
import {
    LuChartSpline,
    LuChartNoAxesColumn,
    LuX,
    LuColumns2,
    LuDownload,
    LuFilter,
    LuListOrdered,
    LuPanelRight,
    LuPin,
    LuPlay,
    LuRefreshCw,
    LuTable2,
    LuWorkflow,
} from 'react-icons/lu';
import { downloadCsv } from './downloadCsv';
import { Handoff } from '../workspace/Handoff';
import { useWorkspace } from '../workspace/workspace';
import Chart from '../chart';
import Result from './result';
import {
    columnStats,
    filterRows,
    isSelect,
    hhmmss,
    labelElapsed,
    MAX_ROWS,
    parsePlan,
    rowCount,
    type Grid,
    type ResultRun,
} from './results';
import { envDirectiveWarning, sqlCsvDownloadUrl, SQL_EDITOR_PAGE_SIZE } from '@/utils/sqlFormatter';
import { DOWNLOADER_EXTENSION, sqlOriginDataDownloader } from '@/utils/sqlOriginDataDownloader';
import { Empty, Dialog, DataGrid } from '../workspace/ui';

interface Props {
    runs: ResultRun[];
    run?: ResultRun;
    choose: (id: string) => void;
    notice: string;
    busy: boolean;
    pin: (run: ResultRun) => void;
    refresh: (run: ResultRun, take?: number) => void;
    profile: (run: ResultRun) => void;
    live: boolean;
    setLive: (enabled: boolean) => void;
    initialView?: 'chart' | 'table';
}

type View = 'table' | 'chart' | 'both' | 'stats' | 'profile';
const views: { key: View; name: string; icon: typeof LuTable2 }[] = [
    { key: 'table', name: 'RESULT', icon: LuTable2 },
    { key: 'chart', name: 'CHART', icon: LuChartSpline },
    { key: 'both', name: 'Split', icon: LuPanelRight },
    { key: 'stats', name: 'Stats', icon: LuColumns2 },
];
const planRun = (r: ResultRun) => /^\s*explain\b/i.test(r.query.text);
const fmt = (v: number) => v.toLocaleString(undefined, { maximumSignificantDigits: 6 });

export function Stats({ data, apply }: { data: Grid; apply?: (f: ValueFilter) => void }) {
    return (
        <div className="nw-grid nw-stat-grid">
            <table>
                <thead>
                    <tr>
                        {['Column', 'Type', 'NULL', 'Minimum', 'Mean', 'Maximum', 'Distribution'].map((h) => (
                            <th key={h}>{h}</th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {data.columns.map((c, i) => {
                        const st = columnStats(data.rows, i, data.types?.[i]);
                        return (
                            <tr key={i}>
                                <td>{c}</td>
                                <td>{data.types?.[i]}</td>
                                <td>
                                    {st.missing} ({data.rows.length ? fmt((st.missing * 100) / data.rows.length) + '%' : '—'}
                                    )
                                </td>
                                {[st.min, st.mean, st.max].map((v, k) => (
                                    <td key={k}>{st.numeric ? fmt(v) : '—'}</td>
                                ))}
                                <td>
                                    {apply ? (
                                        <Distribution column={c} index={i} rows={data.rows} shape={st} apply={apply} />
                                    ) : st.numeric ? (
                                        <div className="nw-histogram">
                                            {st.buckets.map((n, b) => (
                                                <i
                                                    key={b}
                                                    title={
                                                        fmt(st.min + ((st.max - st.min) * b) / 12) +
                                                        ' – ' +
                                                        fmt(st.min + ((st.max - st.min) * (b + 1)) / 12) +
                                                        ' · ' +
                                                        rowCount(n)
                                                    }
                                                    style={{
                                                        height: Math.max(2, (n * 100) / Math.max(...st.buckets)) + '%',
                                                        opacity: n ? 1 : 0.12,
                                                    }}
                                                />
                                            ))}
                                        </div>
                                    ) : (
                                        '—'
                                    )}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

export function Profile({ run }: { run: Pick<ResultRun, 'data' | 'at' | 'elapsed'> }) {
    const { operators, timings, counters, lines } = parsePlan(run.data.rows);
    return (
        <div className="nw-plan">
            <div className="nw-stack">
                <div>
                    <h2>Execution plan</h2>
                    <p>
                        Measured separately at {hhmmss(run.at)} · {labelElapsed(run.elapsed)}
                    </p>
                </div>
                <div className="nw-operators">
                    {operators.map((line, i) => (
                        <div key={i} style={{ marginLeft: Math.min(80, (line.length - line.trimStart().length) * 5) }}>
                            <LuWorkflow />
                            {line.trim()}
                        </div>
                    ))}
                </div>
                <details>
                    <summary>Raw plan and counters</summary>
                    <pre>{lines.join('\n')}</pre>
                </details>
            </div>
            <div className="nw-stack">
                <div>
                    <h2>Engine timings</h2>
                    <p>Inclusive milliseconds by operation. Timings can overlap.</p>
                </div>
                {timings.length ? (
                    timings.map((t) => (
                        <div key={t.name} className="nw-timing">
                            <div className="nw-between">
                                <strong>{t.name}</strong>
                                <span>{t.total} ms</span>
                            </div>
                            <div>
                                <i style={{ width: (100 * t.total) / (timings[0].total || 1) + '%' }} />
                            </div>
                            <small>
                                {t.count.toLocaleString()} {t.count === 1 ? 'call' : 'calls'} · {t.avg} ms average
                            </small>
                        </div>
                    ))
                ) : (
                    <Empty>No timing counters in this plan. Use Profile on a SELECT result.</Empty>
                )}
                <DataGrid columns={['Nonzero counter', 'Value']} rows={counters.map((c) => [c.name, c.value])} />
            </div>
        </div>
    );
}

function SQLGuidance({ run }: { run: ResultRun }) {
    const { sql } = useWorkspace();
    const tip = sqlAdvice(run.query.text, run.error || '');
    if (!tip) return null;
    return (
        <div className="nc-help" data-testid="sql-guidance">
            <strong>SQL guidance</strong>
            <p>{tip.message}</p>
            {tip.example && <pre>{tip.example}</pre>}
            {tip.review && (
                <button className="nw-btn" onClick={() => sql(tip.review!, 'Server version.sql')}>
                    Open version query
                </button>
            )}
        </div>
    );
}
function Observation({
    run,
    compare,
    controls,
    view,
    setView,
}: {
    run: ResultRun;
    compare?: ResultRun;
    controls: Props;
    view: View;
    setView: (v: View) => void;
}) {
    const { page } = useWorkspace();
    const [filtering, filter] = useState(false);
    const [text, search] = useState('');
    const [col, column] = useState(-1);
    const [op, operator] = useState('contains');
    const [numbers, showNumbers] = useState(true);
    const [selected, select] = useState<number>();
    const [dialog, setDialog] = useState<'csv' | 'profile' | 'details' | 'live'>();
    const { columns, rows } = run.data;
    const [bars, displayBars] = useState(columns.length <= 32);
    const [selections, setSelections] = useState<ValueFilter[]>([]);
    const apply = (f: ValueFilter) => {
        setSelections((old) => [...old.filter((x) => x.index !== f.index), f]);
        select(undefined);
    };
    const clearAll = () => {
        search('');
        operator('contains');
        column(-1);
        setSelections([]);
        select(undefined);
    };
    const visible = useMemo(
        () => matchingRows(filtering ? filterRows(rows, text, col, op) : rows, selections),
        [rows, filtering, text, col, op, selections],
    );
    const grid = { ...run.data, rows: visible };
    const read = isSelect(run.query);
    const step = Math.min(run.take + SQL_EDITOR_PAGE_SIZE, MAX_ROWS);
    const more = !!run.partial && run.take < MAX_ROWS && !run.error && rows.length >= run.take;
    const warning = envDirectiveWarning([run.query]);
    const idx = Math.min(selected ?? 0, Math.max(0, visible.length - 1));
    const timeColumn = grid.types?.findIndex((t) => t.toLowerCase() === 'datetime');
    const timeValues =
        timeColumn >= 0
            ? visible
                  .map((row) => row[timeColumn])
                  .filter((v) => v != null)
                  .map(String)
                  .sort()
            : [];
    const tagIndex = columns.findIndex((c) => c.toUpperCase() === (run.source?.name || 'NAME').toUpperCase());
    const selectedTime = selected === undefined ? undefined : grid.instants?.get(visible[idx]);
    const times = visible.map((row) => grid.instants?.get(row)).filter((n): n is number => n !== undefined);
    const source = run.source
        ? {
              ...run.source,
              zone: run.zone,
              ...(selected !== undefined && tagIndex >= 0 && visible[idx]?.[tagIndex] != null
                  ? { tag: String(visible[idx][tagIndex]) }
                  : {}),
              ...(times.length && !run.source.start
                  ? { start: Math.min(...times) - 1000, end: Math.max(...times) + 1000 }
                  : {}),
          }
        : undefined;
    const exportAll = () => {
        const url = sqlCsvDownloadUrl({
            aUrl: window.location.origin + '/web/api/tql-exec',
            aSql: run.query.text,
            aTimeFormat: run.format,
            aTimeZone: run.zone,
            aToken: localStorage.getItem('accessToken'),
            env: run.query.env,
        });
        sqlOriginDataDownloader(url, DOWNLOADER_EXTENSION.CSV);
    };
    const result = (data: Grid, r: ResultRun) => (
        <div className="nw-output">
            {r.error ? (
                <div className="nw-sql-error" data-testid="sql-error">
                    <strong>
                        {r.status} · line {r.query.beginLine}
                    </strong>
                    <pre>{r.error}</pre>
                    <code>{r.query.text}</code>
                    <SQLGuidance run={r} />
                </div>
            ) : (
                <>
                    <Result
                        pDisplay=""
                        pSqlResponseData={data}
                        renderColumnSummary={
                            r === run && bars && !planRun(run) && visible.length
                                ? (index) => (
                                      <Distribution
                                          type={data.types?.[index]}
                                          column={columns[index]}
                                          index={index}
                                          rows={visible}
                                          apply={apply}
                                      />
                                  )
                                : undefined
                        }
                        selectedIndex={r === run && selected !== undefined && visible.length ? idx : undefined}
                        selectPoint={r === run ? select : undefined}
                        pShowRowNumber={numbers}
                        pExcludeRowNumberFromSelection
                        onMoreResult={() => {}}
                        pHelpTxt={r.query.text}
                    />
                    {data.rows.length === 0 && (
                        <Empty>{r.data.rows.length ? 'No matching rows in this result.' : 'Completed · 0 rows'}</Empty>
                    )}
                </>
            )}
        </div>
    );
    const close = () => setDialog(undefined);
    return (
        <>
            <div className="nw-result-tools">
                <div className="nw-view-picker">
                    {views.map(({ key, name, icon: Icon }) => (
                        <button
                            key={key}
                            aria-pressed={view === key}
                            disabled={!!run.error && key !== 'table'}
                            onClick={() => setView(key)}
                        >
                            <Icon />
                            {name}
                        </button>
                    ))}
                    {(read || planRun(run)) && !run.error && (
                        <button
                            disabled={controls.busy}
                            aria-pressed={view === 'profile'}
                            onClick={() => (planRun(run) ? setView('profile') : setDialog('profile'))}
                        >
                            <LuWorkflow />
                            Profile
                        </button>
                    )}
                </div>
                <div className="nw-line">
                    {read && <Handoff source={source} initialSQL={run.query.text} selectedTime={selectedTime} />}
                    <button
                        className="nw-icon"
                        aria-label="Pin result"
                        title="Pin result"
                        aria-pressed={!!run.pinned}
                        onClick={() => controls.pin(run)}
                    >
                        <LuPin />
                    </button>
                    {!run.error && !planRun(run) && (
                        <button
                            className="nw-icon"
                            title="Column distributions · click a value or drag over bars"
                            aria-label="Column distributions"
                            aria-pressed={bars}
                            onClick={() => displayBars((v) => !v)}
                        >
                            <LuChartNoAxesColumn />
                        </button>
                    )}
                    <button
                        className="nw-icon"
                        title="Filter loaded rows"
                        aria-label="Filter loaded rows"
                        aria-pressed={filtering}
                        disabled={!!run.error || view === 'profile'}
                        onClick={() => {
                            filter(!filtering);
                            select(undefined);
                        }}
                    >
                        <LuFilter />
                    </button>
                    <button
                        className="nw-icon"
                        title="Row numbers"
                        aria-label={numbers ? 'Hide row number' : 'Show row number'}
                        aria-pressed={numbers}
                        onClick={() => showNumbers(!numbers)}
                    >
                        <LuListOrdered />
                    </button>
                    <button
                        className="nw-icon"
                        title="Download CSV"
                        aria-label="Download CSV"
                        disabled={!!run.error}
                        onClick={() => setDialog('csv')}
                    >
                        <LuDownload />
                    </button>
                    {read && (
                        <>
                            <button
                                className="nw-icon"
                                aria-label="Refresh result"
                                title="Execute this statement again"
                                disabled={controls.busy}
                                onClick={() => controls.refresh(run)}
                            >
                                <LuRefreshCw />
                            </button>
                            <button
                                className="nw-btn"
                                aria-pressed={controls.live}
                                disabled={controls.busy && !controls.live}
                                onClick={() => (controls.live ? controls.setLive(false) : setDialog('live'))}
                            >
                                <LuPlay />
                                {controls.live ? 'Live · 5s' : 'Live'}
                            </button>
                        </>
                    )}
                </div>
            </div>
            {warning && <div className="nw-warn">{warning}</div>}
            {filtering && view !== 'profile' && (
                <div className="nw-filter nw-line">
                    <span>Loaded rows only</span>
                    <select aria-label="Filter column" value={col} onChange={(e) => column(+e.target.value)}>
                        <option value="-1">All columns</option>
                        {columns.map((c, i) => (
                            <option key={i} value={i}>
                                {c}
                            </option>
                        ))}
                    </select>
                    <select aria-label="Filter condition" value={op} onChange={(e) => operator(e.target.value)}>
                        <option value="contains">contains</option>
                        <option>=</option>
                        <option>&gt;</option>
                        <option>&lt;</option>
                        <option value="null">is NULL</option>
                    </select>
                    {op !== 'null' && (
                        <input
                            aria-label="Filter value"
                            type="search"
                            placeholder="Filter this result"
                            value={text}
                            onChange={(e) => search(e.target.value)}
                        />
                    )}
                    <button
                        className="nw-text"
                        onClick={() => {
                            clearAll();
                        }}
                    >
                        Clear filter
                    </button>
                </div>
            )}
            {selections.length > 0 && view !== 'profile' && (
                <div className="nc-chips" data-testid="distribution-filters">
                    <strong>
                        {visible.length.toLocaleString()} / {rowCount(rows.length)} loaded
                    </strong>
                    {selections.map((f) => (
                        <button
                            key={f.index}
                            aria-label={'Remove ' + columns[f.index] + ' filter'}
                            title={columns[f.index] + ' ' + filterLabel(f)}
                            onClick={() => {
                                setSelections((old) => old.filter((item) => item !== f));
                                select(undefined);
                            }}
                        >
                            <span>
                                {columns[f.index]} {filterLabel(f)}
                            </span>
                            <LuX />
                        </button>
                    ))}
                    <button className="nw-text" onClick={clearAll}>
                        Clear all filters
                    </button>
                </div>
            )}
            <div className={'nw-output-layout' + (compare ? ' is-compare' : '')}>
                <div className="nw-output-set">
                    {compare && (
                        <small>
                            {hhmmss(run.at)} · {rowCount(visible.length)} · {run.query.text}
                        </small>
                    )}
                    <div className={'nw-output-body' + (view === 'both' ? ' is-split' : '')}>
                        {(view === 'table' || view === 'both' || run.error) && result(grid, run)}
                        {!run.error && (view === 'chart' || view === 'both') && (
                            <Chart grid={grid} selected={idx} onSelect={select} />
                        )}
                        {!run.error && view === 'stats' && <Stats data={grid} apply={apply} />}
                        {!run.error && view === 'profile' && <Profile run={run} />}
                    </div>
                </div>
                {compare && (
                    <div className="nw-output-set">
                        <small>
                            {hhmmss(compare.at)} · {rowCount(compare.data.rows.length)} · {compare.query.text}
                        </small>
                        {result(compare.data, compare)}
                    </div>
                )}
            </div>
            <div className="nw-result-foot">
                {selected !== undefined && visible.length > 0 && (
                    <button className="nw-text" onClick={() => select(undefined)}>
                        Row {idx + 1} ×
                    </button>
                )}
                <button className="nw-text" onClick={() => setDialog('details')}>
                    #{run.id.slice(-7)} · {hhmmss(run.at)}
                </button>
                <span>
                    {run.status} ·{' '}
                    {view === 'profile'
                        ? rowCount(rows.length)
                        : filtering || selections.length
                          ? visible.length + ' of ' + rowCount(rows.length)
                          : rowCount(rows.length)}
                    {run.partial ? ' loaded · partial' : ''}
                </span>
                <span>{labelElapsed(run.elapsed)}</span>
                <span>{run.zone}</span>
                {timeValues.length > 0 && (
                    <span>
                        {timeValues[0]} – {timeValues.at(-1)}
                    </span>
                )}
                {more && (read || planRun(run)) && (
                    <button className="nw-text" disabled={controls.busy} onClick={() => controls.refresh(run, step)}>
                        Rerun for {step} rows
                    </button>
                )}
                {run.partial && !more && <span>Limit reached · narrow query</span>}
            </div>
            {dialog === 'details' && (
                <Dialog title="Execution details" onClose={close}>
                    <p>
                        {run.file} · {run.id} · {new Date(run.at).toLocaleString()} · {run.zone}
                    </p>
                    <pre>{run.query.text}</pre>
                    <small>
                        {run.bytes.toLocaleString()} estimated bytes · 12 results / 8 MiB per tab. Pin to retain a result
                        until the tab closes.
                    </small>
                </Dialog>
            )}
            {dialog === 'csv' && (
                <Dialog title="Download CSV" onClose={close}>
                    <p>Download the {rowCount(visible.length)} currently displayed, including any filters.</p>
                    <button
                        className="nw-btn primary"
                        onClick={() => {
                            downloadCsv(grid, 'result-' + run.id);
                            close();
                        }}
                    >
                        Download displayed rows
                    </button>
                    {read && (
                        <button
                            className="nw-btn"
                            onClick={() => {
                                exportAll();
                                close();
                            }}
                        >
                            Run SQL again and download all rows
                        </button>
                    )}
                </Dialog>
            )}
            {dialog === 'profile' && (
                <Dialog title="Query performance" onClose={close}>
                    {run.executionId && (
                        <button
                            className="nw-btn primary"
                            onClick={() => {
                                close();
                                page('history', { view: run.executionId });
                            }}
                        >
                            <LuWorkflow />
                            View recorded performance
                        </button>
                    )}
                    <p>
                        EXPLAIN FULL runs the original SELECT again, including rows outside this preview. Its timings are a
                        separate observation.
                    </p>
                    <pre>{run.query.text}</pre>
                    <button
                        className="nw-btn"
                        onClick={() => {
                            close();
                            controls.profile(run);
                        }}
                    >
                        Run EXPLAIN FULL
                    </button>
                </Dialog>
            )}
            {dialog === 'live' && (
                <Dialog title="Start live queries?" onClose={close}>
                    <p>
                        Run this SELECT every 5 seconds while this tab is visible. Each refresh creates a new result. Pin any
                        result you want to keep.
                    </p>
                    <pre>{run.query.text}</pre>
                    <button
                        className="nw-btn primary"
                        onClick={() => {
                            controls.setLive(true);
                            close();
                        }}
                    >
                        Start live
                    </button>
                </Dialog>
            )}
        </>
    );
}

export function ResultPane(props: Props) {
    const { runs, run, choose, notice, busy } = props;
    const [compare, setCompare] = useState('');
    const [tab, setTab] = useState<{ id: string; view: View }>();
    const chosen = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        chosen.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }, [run?.id]);
    const other = runs.find((r) => r.id === compare && r !== run);
    const view =
        run && tab?.id === run.seriesId
            ? tab.view
            : run && planRun(run) && /^\s*explain\s+full/i.test(run.query.text)
              ? 'profile'
              : props.initialView || 'table';
    return (
        <div className="nw-results">
            {run && (
                <div className="nw-run-tabs">
                    <div>
                        {runs.map((r) => (
                            <button
                                key={r.id}
                                ref={r === run ? chosen : null}
                                title={r.query.text}
                                onClick={() => choose(r.id)}
                                aria-pressed={r === run}
                                className={'nw-status-' + r.status}
                            >
                                {r.pinned && <LuPin />}Result {r.id.split('-').at(-1)}{' '}
                                <small>
                                    L{r.query.beginLine} · {r.count == null ? r.status : rowCount(r.count)}
                                </small>
                            </button>
                        ))}
                    </div>
                    {runs.length > 1 && (
                        <select
                            aria-label="Compare results"
                            value={other?.id || ''}
                            onChange={(e) => setCompare(e.target.value)}
                        >
                            <option value="">Compare with…</option>
                            {runs
                                .filter((r) => r !== run)
                                .map((r) => (
                                    <option key={r.id} value={r.id}>
                                        Result {r.id.split('-').at(-1)} · {hhmmss(r.at)}
                                    </option>
                                ))}
                        </select>
                    )}
                </div>
            )}
            {notice && (
                <div className={'nw-notice' + (busy ? ' is-running' : '')} role="status">
                    {notice}
                </div>
            )}
            {run ? (
                <Observation
                    key={run.seriesId}
                    run={run}
                    compare={other}
                    controls={props}
                    view={view}
                    setView={(v) => setTab({ id: run.seriesId, view: v })}
                />
            ) : (
                !notice && (
                    <div className="nw-await">
                        <LuTable2 />
                        <h2>No statement run yet</h2>
                        <p>Run a statement or select SQL and press Ctrl + Enter.</p>
                    </div>
                )
            )}
        </div>
    );
}
