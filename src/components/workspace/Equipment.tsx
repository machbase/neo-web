import { sensorState, assetPath } from './sensors';
import { useEffect, useState } from 'react';
import { LuBox, LuChevronRight, LuRefreshCw, LuRadio, LuDatabase, LuSearch } from 'react-icons/lu';
import { getHierarchyTemplate, HIERARCHY_RESERVED_NAME } from '@/api/repository/tagHierarchy';
import { sqlContains, sqlIdentifier, sqlIdentifierPath, sqlString } from '@/utils/queryText';
import { columnSql, displayTime, parseColumns, tableSource, useGrid, useTables, type Table } from './catalog';
import { fixedWindow } from './catalog';
import { Handoff } from './Handoff';
import { useWorkspace, type WorkspacePage } from './workspace';
import { Empty, PageTitle } from './ui';
import { Metrics } from './Metrics';
import { TablePicker } from './TablePicker';
import ResultChart from '../chart';

const duration = (sec: number) =>
    sec < 0
        ? 'Ahead of clock'
        : sec < 60
          ? Math.round(sec) + ' s'
          : sec < 3600
            ? Math.floor(sec / 60) + ' min'
            : sec < 86400
              ? (sec / 3600).toFixed(1) + ' hr'
              : (sec / 86400).toFixed(1) + ' d';

export function Equipment({ info, active }: { info: WorkspacePage; active: boolean }) {
    const health = info.page === 'monitor';
    const [rev, reload] = useState(0);
    const { tables, select, key, error, busy } = useTables(active, rev, info.table);
    const choices = tables.filter((t) => t.kind === 'TAG');
    const selected = key ? choices.find((t) => t.full === key) : choices[0];
    const { page } = useWorkspace();
    return (
        <>
            <PageTitle
                title={health ? 'Collection health' : 'Equipment'}
                group={health ? 'Monitor' : 'Data'}
                description={
                    health
                        ? 'Compare server activity with the latest timestamp of each signal.'
                        : 'Follow a site, production line or asset to its measurements.'
                }
                actions={
                    <>
                        <button className="nw-btn" onClick={() => reload((i) => i + 1)}>
                            <LuRefreshCw />
                            Refresh
                        </button>
                        <button className="nw-btn" onClick={() => page('catalog', { table: selected?.full })}>
                            <LuDatabase />
                            Data explorer
                        </button>
                    </>
                }
            />
            <div className="nw-stack">
                {health && <Metrics active={active} />}
                <div className="nw-between">
                    <h2>Sensor activity</h2>
                    <TablePicker items={choices} value={selected?.full || ''} onChange={select} />
                </div>
                {error ? (
                    <Empty error>{error}</Empty>
                ) : selected ? (
                    <Signals
                        key={selected.full}
                        table={selected}
                        active={active}
                        rev={rev}
                        health={health}
                        initial={info.source?.table === selected.full ? info.source.tag : undefined}
                    />
                ) : busy ? (
                    <Empty>Reading catalog…</Empty>
                ) : (
                    <div className="nw-card">
                        <p>No TAG table selected. Import time series data to explore equipment.</p>
                        <button className="nw-text" onClick={() => page('import')}>
                            Import data
                        </button>
                    </div>
                )}
            </div>
        </>
    );
}

function Signals({
    active,
    table: t,
    rev,
    health,
    initial,
}: {
    active: boolean;
    table: Table;
    rev: number;
    health: boolean;
    initial?: string;
}) {
    const [revision, refresh] = useState(0);
    const [path, drill] = useState<string[]>([]);
    const [selected, choose] = useState(initial || '');
    const [search, find] = useState('');
    const [filter, apply] = useState('');
    const [expected, period] = useState(60);
    const [now, tick] = useState(Date.now);
    const [hierarchy, setHierarchy] = useState<{ column?: string; keys: string[] }>({ keys: [] });
    const [point, setPoint] = useState<number>();
    const { page } = useWorkspace();
    const meta = useGrid(active ? columnSql(t) : undefined, rev);
    const columns = parseColumns(meta.data);
    const src = tableSource(t, columns);
    const json = columns.filter((c) => c.type === 'JSON' && c.desc.startsWith('meta'));
    const jsonColumn = json.find((c) => c.name === hierarchy.column)?.name || json.find((c) => c.name === 'ASSET')?.name;
    const name = src.name;
    const firstJSON = json[0]?.name;
    useEffect(() => {
        if (!active || !name || !firstJSON) return;
        let disposed = false;
        getHierarchyTemplate({ tableName: t.full, nameColumn: name, jsonColumn: firstJSON })
            .then((h) => {
                if (!disposed && h.success) setHierarchy({ column: h.column, keys: h.keys });
            })
            .catch(() => {
                if (!disposed) setHierarchy({ keys: [] });
            });
        return () => {
            disposed = true;
        };
    }, [t.full, active, name, firstJSON, rev]);
    useEffect(() => {
        if (!active) return;
        const update = () => {
            if (!document.hidden) {
                tick(Date.now());
                refresh((n) => n + 1);
            }
        };
        update();
        const timer = setInterval(update, 30000);
        document.addEventListener('visibilitychange', update);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', update);
        };
    }, [active, rev]);
    useEffect(() => {
        const timer = setTimeout(() => apply(search), 260);
        return () => clearTimeout(timer);
    }, [search]);
    const field = 'M.' + sqlIdentifier(name);
    const sql = `SELECT ${field},S.ROW_COUNT,S.MIN_TIME,S.MAX_TIME,S.RECENT_ROW_TIME${jsonColumn ? ', M.' + sqlIdentifier(jsonColumn) : ''}
        FROM ${sqlIdentifierPath(t.db, t.owner, '_' + t.name + '_META')} M LEFT JOIN ${sqlIdentifierPath(t.db, t.owner, 'V$' + t.name + '_STAT')} S ON ${field}=S.NAME
        WHERE ${field} <> ${sqlString(HIERARCHY_RESERVED_NAME)} ${filter ? 'AND ' + field + ' LIKE ' + sqlContains(filter) : ''} ORDER BY ${field} LIMIT 501`;
    const { data, error } = useGrid(active && name && src.time ? sql : undefined, revision);
    const items =
        data?.rows.slice(0, 500).map(([id, n, min, max, recent, doc]) => {
            const count = Number(n),
                last = Number(max) / 1e6;
            return {
                name: String(id),
                count,
                last,
                recent,
                path: assetPath(String(id), doc, hierarchy.keys),
                state: sensorState(last, now, expected),
                mean: count > 1 ? (last - Number(min) / 1e6) / (count - 1) / 1000 : undefined,
            };
        }) || [];
    const visible = items.filter((item) => path.every((p, i) => item.path[i] === p));
    const children = new Map<string, number>();
    for (const item of visible) {
        const branch = item.path[path.length];
        if (branch) children.set(branch, (children.get(branch) || 0) + 1);
    }
    const current = visible.find((i) => i.name === selected) || visible[0];
    const trace = useGrid(
        active && current && src.time && src.value && name
            ? `SELECT ${sqlIdentifier(src.time)}, ${sqlIdentifier(src.value)} FROM ${sqlIdentifierPath(t.full)} WHERE ${sqlIdentifier(name)} = ${sqlString(current.name)} ORDER BY ${sqlIdentifier(src.time)} DESC LIMIT 64`
            : undefined,
        revision,
    );
    const readings = trace.data?.rows || [];
    const recent =
        readings.length > 1
            ? (Number(readings[0][0]) - Number(readings.at(-1)?.[0])) / 1e9 / (readings.length - 1)
            : undefined;
    const graph = trace.data
        ? {
              ...trace.data,
              rows: readings
                  .slice()
                  .reverse()
                  .map(([at, val]) => [displayTime(at), val]),
          }
        : undefined;
    if (meta.error || error) return <Empty error>{meta.error || error}</Empty>;
    if (meta.data && !src.time)
        return <Empty>This table uses a distance axis. Open Data explorer to view its records.</Empty>;
    if (!meta.data) return <Empty>Reading sensor metadata…</Empty>;
    const source = current && fixedWindow({ ...src, tag: current.name }, Math.ceil(current.last) || now);
    return (
        <>
            <div className="nw-between">
                <div className="nw-line">
                    <LuSearch />
                    <input
                        type="search"
                        value={search}
                        aria-label="Find sensors"
                        placeholder="Find a sensor"
                        onChange={(e) => {
                            find(e.target.value);
                            drill([]);
                        }}
                    />
                </div>
                <label className="nw-line nw-check">
                    Expected interval (s)
                    <input
                        type="number"
                        min={1}
                        max={86400}
                        value={expected}
                        onChange={(e) => period(Math.max(1, Math.min(86400, Number(e.target.value) || 1)))}
                    />
                </label>
            </div>
            <small>
                Delayed ≥ {expected * 2} s · stopped ≥ {expected * 5} s since last measurement · refreshes every 30 s. Append
                errors are measured server-wide.
            </small>
            {data && data.rows.length > 500 && (
                <p className="nw-warn">First 500 matches shown. Narrow the sensor search to see more.</p>
            )}
            {!health && (
                <div className="nw-assets">
                    <div className="nw-line">
                        <button className="nw-text" onClick={() => drill([])}>
                            All equipment
                        </button>
                        {path.map((p, i) => (
                            <button key={i} className="nw-text" onClick={() => drill(path.slice(0, i + 1))}>
                                <LuChevronRight />
                                {p}
                            </button>
                        ))}
                    </div>
                    <div className="nw-line">
                        {[...children].map(([part, count]) => (
                            <button className="nw-btn" key={part} onClick={() => drill([...path, part])}>
                                <LuBox />
                                {part} <small>{count}</small>
                            </button>
                        ))}
                    </div>
                    <small>
                        {hierarchy.keys.length
                            ? 'Hierarchy from ' + hierarchy.column + ' · ' + hierarchy.keys.join(' / ')
                            : 'Groups use ASSET metadata or the tag path. Flat names appear under Unassigned.'}
                    </small>
                </div>
            )}
            {!data ? (
                <Empty>Reading sensor activity…</Empty>
            ) : !current ? (
                <Empty>No sensors match.</Empty>
            ) : (
                <div className="nw-sensors">
                    <div className="nw-grid">
                        <table>
                            <thead>
                                <tr>
                                    <th>Sensor</th>
                                    <th>State</th>
                                    <th>Last seen</th>
                                    <th>Rows</th>
                                </tr>
                            </thead>
                            <tbody>
                                {visible.map((item) => (
                                    <tr key={item.name} className={item === current ? 'is-selected' : ''}>
                                        <td>
                                            <button
                                                onClick={() => {
                                                    choose(item.name);
                                                    setPoint(undefined);
                                                }}
                                                title={item.name}
                                            >
                                                {item.name}
                                            </button>
                                        </td>
                                        <td
                                            className={
                                                item.state === 'Current'
                                                    ? 'nw-good'
                                                    : item.state === 'Stopped'
                                                      ? 'nw-error'
                                                      : 'nw-warn'
                                            }
                                        >
                                            {item.state}
                                        </td>
                                        <td>{item.last > 0 ? duration((now - item.last) / 1000) : '—'}</td>
                                        <td>{item.count.toLocaleString()}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <div className="nw-card nw-stack">
                        <div>
                            <h2>
                                <LuRadio />
                                {current.name}
                            </h2>
                            <p>{current.path.join(' / ')}</p>
                        </div>
                        {trace.error ? (
                            <Empty error>{trace.error}</Empty>
                        ) : (
                            <>
                                <div className="nw-between">
                                    <div>
                                        <small>Latest reading</small>
                                        <h2>{String(readings[0]?.[1] ?? '—')}</h2>
                                    </div>
                                    <div>
                                        <small>Last measurement</small>
                                        <p>{displayTime(readings[0]?.[0])}</p>
                                    </div>
                                </div>
                                {graph && readings.length > 0 && (
                                    <div className="nw-trace">
                                        <ResultChart
                                            grid={graph}
                                            selected={Math.min(point ?? readings.length - 1, readings.length - 1)}
                                            onSelect={setPoint}
                                        />
                                    </div>
                                )}
                                <small>
                                    Latest {readings.length} · mean interval{' '}
                                    {recent == null ? '—' : recent.toFixed(2) + ' s'} · lifetime{' '}
                                    {current.mean == null ? '—' : current.mean.toFixed(2) + ' s'} · last inserted sample{' '}
                                    {displayTime(current.recent)}
                                </small>
                            </>
                        )}
                        {source && (
                            <div className="nw-line">
                                <Handoff
                                    key={current.name}
                                    source={source}
                                    selectedTime={
                                        point !== undefined && readings.length
                                            ? Math.floor(
                                                  Number(readings[Math.max(0, readings.length - 1 - point)]?.[0]) / 1e6,
                                              )
                                            : undefined
                                    }
                                    label="Analyze range"
                                />
                                <button
                                    className="nw-btn"
                                    onClick={() =>
                                        page('catalog', {
                                            table: t.full,
                                            source,
                                            view: 'Analyze',
                                            asset: current.path.join(' / '),
                                        })
                                    }
                                >
                                    Compare periods
                                </button>
                                <button className="nw-text" onClick={() => page('catalog', { table: t.full, source })}>
                                    View rows
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </>
    );
}
